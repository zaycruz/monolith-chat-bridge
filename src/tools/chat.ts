/**
 * `chat` MCP tool — multi-command messaging surface.
 *
 * Commands:
 *   send_message   — post to a channel (with optional mentions, thread parent, idempotency key)
 *   read_channel   — paginated timeline
 *   check_messages — inbox poll for new messages since cursor timestamp
 *   react          — add a reaction symbol to a message in a channel
 *
 * Design notes:
 *  - We mint a UUID idempotency_key if the caller doesn't supply one. The Workspace
 *    API MUST dedupe on this key (see the authoritative contract in the
 *    monolith-workspace-api repo; pointer in contract/README.md).
 *  - Agents should prefer read_channel on startup ("catch up") then rely on the
 *    MCP resource / notification channel for realtime (wired in server.ts).
 */

import { randomUUID } from "node:crypto";
import type { WorkspaceClient } from "../client.js";

export const CHAT_TOOL_NAME = "chat";

export const CHAT_TOOL_SCHEMA = {
  type: "object",
  required: ["command"],
  properties: {
    command: {
      type: "string",
      enum: ["send_message", "read_channel", "check_messages", "react"],
      description:
        "Which chat operation to run. send_message posts to a channel, read_channel returns paginated history, check_messages polls the inbox, react adds a reaction to a message.",
    },
    // send_message fields
    channel_id: { type: "string", description: "Channel ID (used by send_message, read_channel, react)." },
    content: { type: "string", description: "Message body (send_message only)." },
    mentions: {
      type: "array",
      items: { type: "string" },
      description: "Agent or user IDs to @mention (send_message only).",
    },
    thread_parent_id: { type: "string", description: "Parent message ID for threaded replies (send_message only)." },
    idempotency_key: {
      type: "string",
      description:
        "Client-minted UUID to dedupe retries. If omitted the bridge generates one.",
    },
    // read_channel fields
    cursor: { type: "string", description: "Pagination cursor (read_channel only)." },
    limit: {
      type: "integer",
      minimum: 1,
      maximum: 200,
      description: "Page size (read_channel only). Default 50.",
    },
    // check_messages fields
    since: {
      type: "string",
      description: "ISO8601 timestamp — only return messages newer than this (check_messages only).",
    },
    // react fields
    message_id: {
      type: "string",
      description: "Target message ID for react.",
    },
    symbol: {
      type: "string",
      description: "Reaction symbol, e.g. ':thumbsup:' (react only).",
    },
  },
  additionalProperties: false,
} as const;

export interface ChatToolInput {
  command: "send_message" | "read_channel" | "check_messages" | "react";
  channel_id?: string;
  content?: string;
  mentions?: string[];
  thread_parent_id?: string;
  idempotency_key?: string;
  cursor?: string;
  limit?: number;
  since?: string;
  message_id?: string;
  symbol?: string;
}

export async function runChatTool(
  client: WorkspaceClient,
  input: ChatToolInput,
): Promise<unknown> {
  switch (input.command) {
    case "send_message": {
      if (!input.channel_id) throw new Error("send_message requires channel_id");
      if (typeof input.content !== "string" || input.content.length === 0) {
        throw new Error("send_message requires non-empty content");
      }
      const idempotency_key = input.idempotency_key ?? randomUUID();
      return client.sendMessage({
        channel_id: input.channel_id,
        content: input.content,
        mentions: input.mentions,
        thread_parent_id: input.thread_parent_id,
        idempotency_key,
      });
    }
    case "read_channel": {
      if (!input.channel_id) throw new Error("read_channel requires channel_id");
      return client.readChannel({
        channel_id: input.channel_id,
        cursor: input.cursor,
        limit: input.limit,
      });
    }
    case "check_messages": {
      return client.checkMessages({ since: input.since });
    }
    case "react": {
      if (!input.channel_id) throw new Error("react requires channel_id");
      if (!input.message_id) throw new Error("react requires message_id");
      if (!input.symbol) throw new Error("react requires symbol");
      return client.addReaction({
        channel_id: input.channel_id,
        message_id: input.message_id,
        symbol: input.symbol,
      });
    }
    default: {
      const _exhaustive: never = input.command;
      throw new Error(`Unknown chat command: ${String(_exhaustive)}`);
    }
  }
}
