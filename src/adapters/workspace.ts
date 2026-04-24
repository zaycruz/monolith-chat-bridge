import { fetch, type RequestInit } from "undici";
import { makeLogger } from "../logger.js";
import type { ChannelAdapter, MessageHandler, WorkspaceMessage } from "../types.js";

const log = makeLogger("workspace-adapter");

export interface WorkspaceAdapterOptions {
  workspaceUrl?: string;
  machineToken?: string;
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SendWorkspaceMessageResult {
  message_id?: string;
  timestamp?: string;
  [key: string]: unknown;
}

interface ParsedSseFrame {
  event: string;
  data: string;
}

/**
 * WorkspaceAdapter
 *
 * Lightweight channel adapter for Hermes/OpenClaw container agents:
 * - Inbound: SSE stream from GET /api/workspace/stream?channel={channel_id}
 * - Outbound: POST /api/workspace/channels/{channel_id}/messages
 * - Auth: Authorization: Bearer {MONOLITH_MACHINE_TOKEN}
 */
export class WorkspaceAdapter implements ChannelAdapter<WorkspaceMessage> {
  private readonly workspaceUrl: string;
  private readonly machineToken: string;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly fetchImpl: typeof fetch;

  private running = false;
  private runId = 0;
  private loopPromise: Promise<void> | null = null;
  private currentBackoffMs: number;
  private abortController: AbortController | null = null;
  private channelId: string | null = null;
  private onMessage: MessageHandler<WorkspaceMessage> | null = null;

  constructor(options: WorkspaceAdapterOptions = {}) {
    const workspaceUrl =
      options.workspaceUrl ?? process.env.MONOLITH_WORKSPACE_URL ?? "";
    const machineToken =
      options.machineToken ??
      process.env.MONOLITH_MACHINE_TOKEN ??
      process.env.MONOLITH_WORKSPACE_TOKEN ??
      "";

    if (!workspaceUrl) {
      throw new Error(
        "WorkspaceAdapter requires MONOLITH_WORKSPACE_URL (or options.workspaceUrl)",
      );
    }
    if (!machineToken) {
      throw new Error(
        "WorkspaceAdapter requires MONOLITH_MACHINE_TOKEN (or options.machineToken)",
      );
    }

    this.workspaceUrl = stripTrailingSlash(workspaceUrl);
    this.machineToken = machineToken;
    this.initialBackoffMs = options.initialBackoffMs ?? 1_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 30_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.currentBackoffMs = this.initialBackoffMs;
  }

  start(channelId: string, onMessage: MessageHandler<WorkspaceMessage>): void {
    if (this.running) return;
    this.channelId = channelId;
    this.onMessage = onMessage;
    this.running = true;
    this.currentBackoffMs = this.initialBackoffMs;
    this.runId += 1;
    const currentRunId = this.runId;
    this.loopPromise = this.connectionLoop(currentRunId);
  }

  async stop(): Promise<void> {
    this.running = false;
    this.runId += 1;
    this.abortController?.abort();
    this.abortController = null;
    if (this.loopPromise) {
      try {
        await this.loopPromise;
      } catch {
      }
      this.loopPromise = null;
    }
  }

  async sendMessage(
    channelId: string,
    content: string,
  ): Promise<SendWorkspaceMessageResult> {
    const url = `${this.workspaceUrl}/api/workspace/channels/${encodeURIComponent(channelId)}/messages`;
    const req: RequestInit = {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.machineToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ content }),
    };

    const res = await this.fetchImpl(url, req);
    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `WorkspaceAdapter sendMessage failed (${res.status}): ${text.slice(0, 200)}`,
      );
    }

    if (!text) return {};
    try {
      return JSON.parse(text) as SendWorkspaceMessageResult;
    } catch {
      return {};
    }
  }

  private async connectionLoop(runId: number): Promise<void> {
    while (this.running && runId === this.runId) {
      try {
        await this.openOnce(runId);
        if (!this.running || runId !== this.runId) return;
        this.currentBackoffMs = this.initialBackoffMs;
      } catch (err) {
        if (!this.running || runId !== this.runId) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (err instanceof FatalConnectionError) {
          log.error("workspace stream fatal error, stopping", { error: msg });
          this.running = false;
          return;
        }
        log.warn("workspace stream disconnected", {
          error: msg,
          reconnect_in_ms: this.currentBackoffMs,
        });
      }

      if (!this.running || runId !== this.runId) return;
      await sleep(this.currentBackoffMs);
      this.currentBackoffMs = Math.min(this.currentBackoffMs * 2, this.maxBackoffMs);
    }
  }

  private async openOnce(runId: number): Promise<void> {
    if (!this.channelId) {
      throw new Error("WorkspaceAdapter.start(channelId, handler) must be called first");
    }
    if (runId !== this.runId) return;

    const url = new URL(`${this.workspaceUrl}/api/workspace/stream`);
    url.searchParams.set("channel", this.channelId);

    this.abortController = new AbortController();
    const req: RequestInit = {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.machineToken}`,
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
      },
      signal: this.abortController.signal,
    };

    const res = await this.fetchImpl(url.toString(), req);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new FatalConnectionError(`Auth failure (${res.status})`);
      }
      throw new Error(`SSE connect ${res.status}`);
    }
    if (!res.body) {
      throw new Error("SSE response body missing");
    }

    this.currentBackoffMs = this.initialBackoffMs;

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    try {
      while (this.running && runId === this.runId) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");

        let frameBoundary = buffer.indexOf("\n\n");
        while (frameBoundary >= 0) {
          const frame = buffer.slice(0, frameBoundary);
          buffer = buffer.slice(frameBoundary + 2);
          await this.handleFrame(frame);
          frameBoundary = buffer.indexOf("\n\n");
        }
      }
    } finally {
      try {
        await reader.cancel();
      } catch {
      }
      if (this.abortController?.signal.aborted === false) {
        this.abortController.abort();
      }
      this.abortController = null;
    }
  }

  private async handleFrame(frame: string): Promise<void> {
    const parsed = parseSseFrame(frame);
    if (!parsed) return;

    const eventName = parsed.event || "message";
    if (eventName === "ping" || eventName === "heartbeat") {
      log.debug("heartbeat", { event: eventName });
      return;
    }

    const normalized = normalizeWorkspaceMessage(parsed.data, this.channelId ?? undefined);
    if (!normalized) return;

    if (!this.onMessage) return;
    try {
      await Promise.resolve(this.onMessage(normalized));
    } catch (err) {
      log.error("workspace message handler failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

function parseSseFrame(frame: string): ParsedSseFrame | null {
  if (!frame) return null;

  let event = "";
  const dataLines: string[] = [];

  for (const rawLine of frame.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      event = line.slice("event:".length).trim();
      continue;
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  }

  if (dataLines.length === 0) return null;
  return {
    event,
    data: dataLines.join("\n"),
  };
}

function normalizeWorkspaceMessage(
  data: string,
  fallbackChannelId?: string,
): WorkspaceMessage | null {
  if (!data || data === "[DONE]") return null;

  try {
    const parsed = JSON.parse(data) as Record<string, unknown>;

    if (parsed.type === "ping" || parsed.type === "heartbeat") {
      return null;
    }

    if (typeof parsed.content !== "string") {
      return null;
    }

    const channel_id =
      typeof parsed.channel_id === "string"
        ? parsed.channel_id
        : fallbackChannelId ?? "";
    if (!channel_id) return null;

    return {
      channel_id,
      content: parsed.content,
      message_id:
        typeof parsed.message_id === "string" ? parsed.message_id : undefined,
      sender: typeof parsed.sender === "string" ? parsed.sender : undefined,
      timestamp:
        typeof parsed.timestamp === "string" ? parsed.timestamp : undefined,
      raw: parsed,
    };
  } catch {
    return {
      channel_id: fallbackChannelId ?? "unknown",
      content: data,
      raw: data,
    };
  }
}

function stripTrailingSlash(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class FatalConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FatalConnectionError";
  }
}
