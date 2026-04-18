/**
 * WorkspaceClient — thin REST wrapper around the Fleet Workspace API.
 *
 * Every method attaches the machine-scoped Bearer token, JSON-encodes bodies,
 * and normalizes errors. Inbound realtime lives in transport/sse.ts.
 *
 * The HTTP surface here maps 1:1 onto the Workspace API OpenAPI spec, which
 * lives in the monolith-workspace-api repo (see contract/README.md for the
 * authoritative pointer). If the contract changes, update the client here and
 * bump this package's minor version.
 */

import { fetch, type RequestInit } from "undici";
import { makeLogger } from "./logger.js";

const log = makeLogger("client");

export interface WorkspaceClientOptions {
  serverUrl: string;
  authToken: string;
  agentId: string;
  workspaceId: string;
  /** Injectable for tests. Defaults to undici.fetch. */
  fetchImpl?: typeof fetch;
}

export interface SendMessageArgs {
  channel_id: string;
  content: string;
  mentions?: string[];
  thread_parent_id?: string;
  idempotency_key: string;
}

export interface SendMessageResult {
  message_id: string;
  timestamp: string;
}

export interface Message {
  message_id: string;
  channel_id: string;
  sender: string;
  content: string;
  timestamp: string;
  mentions: string[];
  thread_parent_id?: string;
}

export interface ReadChannelArgs {
  channel_id: string;
  cursor?: string;
  limit?: number;
}

export interface ReadChannelResult {
  messages: Message[];
  next_cursor?: string;
}

export interface CheckMessagesArgs {
  since?: string;
}

export interface CheckMessagesResult {
  new_messages: Array<{
    channel_id: string;
    sender: string;
    content: string;
    timestamp: string;
    message_id: string;
  }>;
  unread_channel_ids: string[];
}

export interface AddReactionArgs {
  channel_id: string;
  message_id: string;
  symbol: string;
}

export interface CollabToolCallArgs {
  target_agent_id: string;
  tool_name: string;
  tool_args: Record<string, unknown>;
}

export interface CollabToolCallResult {
  result?: unknown;
  error?: string;
}

export interface AgentIdentity {
  agent_id: string;
  workspace_id: string;
  display_name: string;
  kind: "agent" | "user";
}

export class WorkspaceApiError extends Error {
  readonly status: number;
  readonly body: string;
  constructor(status: number, body: string, message: string) {
    super(message);
    this.name = "WorkspaceApiError";
    this.status = status;
    this.body = body;
  }
}

export class WorkspaceClient {
  private readonly serverUrl: string;
  private readonly authToken: string;
  readonly agentId: string;
  readonly workspaceId: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: WorkspaceClientOptions) {
    this.serverUrl = opts.serverUrl;
    this.authToken = opts.authToken;
    this.agentId = opts.agentId;
    this.workspaceId = opts.workspaceId;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async sendMessage(args: SendMessageArgs): Promise<SendMessageResult> {
    return this.request<SendMessageResult>(
      "POST",
      `/api/workspace/channels/${encodeURIComponent(args.channel_id)}/messages`,
      {
        content: args.content,
        mentions: args.mentions ?? [],
        thread_parent_id: args.thread_parent_id,
        idempotency_key: args.idempotency_key,
      },
    );
  }

  async readChannel(args: ReadChannelArgs): Promise<ReadChannelResult> {
    const qs = new URLSearchParams();
    if (args.cursor) qs.set("cursor", args.cursor);
    if (args.limit !== undefined) qs.set("limit", String(args.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request<ReadChannelResult>(
      "GET",
      `/api/workspace/channels/${encodeURIComponent(args.channel_id)}/messages${suffix}`,
    );
  }

  async checkMessages(args: CheckMessagesArgs): Promise<CheckMessagesResult> {
    const qs = new URLSearchParams({ agent_id: this.agentId });
    if (args.since) qs.set("since", args.since);
    return this.request<CheckMessagesResult>(
      "GET",
      `/api/workspace/inbox?${qs.toString()}`,
    );
  }

  async addReaction(args: AddReactionArgs): Promise<{ ok: true }> {
    return this.request<{ ok: true }>(
      "POST",
      `/api/workspace/channels/${encodeURIComponent(args.channel_id)}/reactions`,
      { message_id: args.message_id, symbol: args.symbol },
    );
  }

  async collabToolCall(args: CollabToolCallArgs): Promise<CollabToolCallResult> {
    return this.request<CollabToolCallResult>(
      "POST",
      `/api/workspace/agents/${encodeURIComponent(args.target_agent_id)}/tool-call`,
      {
        tool_name: args.tool_name,
        tool_args: args.tool_args,
        caller_agent_id: this.agentId,
      },
    );
  }

  async me(): Promise<AgentIdentity> {
    return this.request<AgentIdentity>("GET", `/api/workspace/me`);
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const url = `${this.serverUrl}${path}`;
    const init: RequestInit = {
      method,
      headers: {
        Authorization: `Bearer ${this.authToken}`,
        "X-Agent-Id": this.agentId,
        "X-Workspace-Id": this.workspaceId,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };

    log.debug("request", { method, url });
    const res = await this.fetchImpl(url, init);
    const text = await res.text();
    if (!res.ok) {
      log.warn("api error", { method, url, status: res.status, body: text.slice(0, 200) });
      throw new WorkspaceApiError(
        res.status,
        text,
        `Workspace API ${method} ${path} failed with ${res.status}`,
      );
    }
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch (e) {
      throw new WorkspaceApiError(
        res.status,
        text,
        `Workspace API ${method} ${path} returned non-JSON: ${text.slice(0, 120)}`,
      );
    }
  }
}
