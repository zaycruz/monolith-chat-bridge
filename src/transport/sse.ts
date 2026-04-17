/**
 * SSE client for the Workspace API.
 *
 * Behavior (matches Slock's daemon + our Fleet API conventions):
 *  - Opens GET /api/workspace/stream?agent_id=&workspace_id= with the bearer token.
 *  - Parses text/event-stream line-by-line (data: {...json...}\n\n).
 *  - Reconnects with exponential backoff: 1s -> 2s -> 4s -> ... capped at 30s.
 *  - After 5 consecutive failed reconnects, signals fallback-to-REST-polling to the caller.
 *  - Exposes start() / stop() / onEvent() / onFallback().
 *
 * This module uses undici's fetch (ReadableStream) — no WebSocket dependency.
 */

import { fetch, type RequestInit } from "undici";
import { makeLogger } from "../logger.js";
import { isWorkspaceEvent, type WorkspaceEvent } from "./types.js";

const log = makeLogger("sse");

export interface SseClientOptions {
  serverUrl: string;
  authToken: string;
  agentId: string;
  workspaceId: string;
  channels?: string[];
  initialBackoffMs?: number;
  maxBackoffMs?: number;
  fallbackAfterFailures?: number;
  /** Injectable for tests. Defaults to undici.fetch. */
  fetchImpl?: typeof fetch;
}

export type EventHandler = (event: WorkspaceEvent) => void;
export type FallbackHandler = () => void;
export type ErrorHandler = (err: Error) => void;

export class SseClient {
  private readonly opts: Required<Omit<SseClientOptions, "channels" | "fetchImpl">> & {
    channels: string[];
    fetchImpl: typeof fetch;
  };
  private eventHandlers: EventHandler[] = [];
  private fallbackHandlers: FallbackHandler[] = [];
  private errorHandlers: ErrorHandler[] = [];
  private abortController: AbortController | null = null;
  private consecutiveFailures = 0;
  private running = false;
  private fallbackTriggered = false;
  private currentBackoffMs: number;

  constructor(options: SseClientOptions) {
    this.opts = {
      serverUrl: options.serverUrl,
      authToken: options.authToken,
      agentId: options.agentId,
      workspaceId: options.workspaceId,
      channels: options.channels ?? [],
      initialBackoffMs: options.initialBackoffMs ?? 1000,
      maxBackoffMs: options.maxBackoffMs ?? 30_000,
      fallbackAfterFailures: options.fallbackAfterFailures ?? 5,
      fetchImpl: options.fetchImpl ?? fetch,
    };
    this.currentBackoffMs = this.opts.initialBackoffMs;
  }

  onEvent(h: EventHandler): void {
    this.eventHandlers.push(h);
  }

  onFallback(h: FallbackHandler): void {
    this.fallbackHandlers.push(h);
  }

  onError(h: ErrorHandler): void {
    this.errorHandlers.push(h);
  }

  /** Start the connection loop. Non-blocking — returns immediately. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.fallbackTriggered = false;
    this.consecutiveFailures = 0;
    this.currentBackoffMs = this.opts.initialBackoffMs;
    void this.loop();
  }

  /** Stop the connection loop and abort any in-flight request. */
  stop(): void {
    this.running = false;
    this.abortController?.abort();
    this.abortController = null;
  }

  /** Exposed for tests. */
  get hasFallenBack(): boolean {
    return this.fallbackTriggered;
  }

  /** Exposed for tests. */
  get failures(): number {
    return this.consecutiveFailures;
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        await this.openOnce();
        // openOnce resolves when the stream ends cleanly — still counts as
        // a reconnect cycle, but resets backoff since it wasn't a hard failure.
        if (!this.running) return;
        log.info("stream ended cleanly, reconnecting");
        this.currentBackoffMs = this.opts.initialBackoffMs;
      } catch (err) {
        this.consecutiveFailures++;
        const e = err instanceof Error ? err : new Error(String(err));
        log.warn("sse connection failed", {
          failure: this.consecutiveFailures,
          backoffMs: this.currentBackoffMs,
          error: e.message,
        });
        for (const h of this.errorHandlers) h(e);

        if (
          !this.fallbackTriggered &&
          this.consecutiveFailures >= this.opts.fallbackAfterFailures
        ) {
          this.fallbackTriggered = true;
          log.warn("fallback threshold reached, switching to REST polling", {
            failures: this.consecutiveFailures,
          });
          for (const h of this.fallbackHandlers) h();
        }
      }

      if (!this.running) return;
      await sleep(this.currentBackoffMs);
      this.currentBackoffMs = Math.min(
        this.currentBackoffMs * 2,
        this.opts.maxBackoffMs,
      );
    }
  }

  private async openOnce(): Promise<void> {
    const url = this.buildUrl();
    this.abortController = new AbortController();
    const req: RequestInit = {
      method: "GET",
      headers: {
        Authorization: `Bearer ${this.opts.authToken}`,
        Accept: "text/event-stream",
        "Cache-Control": "no-cache",
      },
      signal: this.abortController.signal,
    };

    const res = await this.opts.fetchImpl(url, req);
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`SSE connect ${res.status}: ${body.slice(0, 200)}`);
    }
    if (!res.body) {
      throw new Error("SSE response has no body");
    }

    log.info("stream connected", { url });
    // Successful open — reset failure counter & backoff on first data.
    this.consecutiveFailures = 0;
    this.currentBackoffMs = this.opts.initialBackoffMs;

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    while (this.running) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE frames separated by double-newline. Drain complete frames.
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        this.handleFrame(frame);
      }
    }
  }

  private handleFrame(frame: string): void {
    // Extract all `data: ...` lines in this frame, concatenate, parse as JSON.
    const dataLines: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;

    const payload = dataLines.join("\n");
    if (!payload || payload === "[DONE]") return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch (e) {
      log.warn("malformed sse payload", { payload: payload.slice(0, 120) });
      return;
    }

    if (!isWorkspaceEvent(parsed)) {
      log.debug("non-event sse payload (control frame?)", { payload: payload.slice(0, 120) });
      return;
    }

    for (const h of this.eventHandlers) {
      try {
        h(parsed);
      } catch (e) {
        log.error("event handler threw", {
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }

  private buildUrl(): string {
    const u = new URL(`${this.opts.serverUrl}/api/workspace/stream`);
    u.searchParams.set("agent_id", this.opts.agentId);
    u.searchParams.set("workspace_id", this.opts.workspaceId);
    if (this.opts.channels.length > 0) {
      u.searchParams.set("channels", this.opts.channels.join(","));
    }
    return u.toString();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
