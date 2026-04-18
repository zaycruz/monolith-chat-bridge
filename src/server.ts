/**
 * MCP server wiring — registers the workspace-citizenship tools with an
 * McpServer instance and returns it ready to connect to a transport (stdio
 * in production).
 *
 * Tool surface (workspace primitives only — your agent runtime already
 * ships shell/file/web tools):
 *   chat | collab_tool_call
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { WorkspaceClient } from "./client.js";
import type { SseClient } from "./transport/sse.js";
import { makeLogger } from "./logger.js";

import { runChatTool } from "./tools/chat.js";
import { runCollabToolCall } from "./tools/collab_tool_call.js";

const log = makeLogger("server");

export interface BuildServerOptions {
  client: WorkspaceClient;
  sse?: SseClient;
  serverName?: string;
  serverVersion?: string;
}

/**
 * Construct the MCP server and register all tools. Does not connect a transport —
 * caller is responsible for `server.connect(new StdioServerTransport())` (or a
 * test transport in vitest).
 */
export function buildServer(opts: BuildServerOptions): McpServer {
  const server = new McpServer(
    {
      name: opts.serverName ?? "monolith-chat-bridge",
      version: opts.serverVersion ?? "0.2.0",
    },
    {
      capabilities: {
        tools: {},
        logging: {},
      },
    },
  );

  const { client } = opts;

  // ── chat ─────────────────────────────────────────────────────────────────
  server.registerTool(
    "chat",
    {
      description:
        "Monolith workspace chat. command=send_message posts to a channel. command=read_channel returns paginated history. command=check_messages polls the agent's inbox for new messages since a cursor. command=react adds a reaction. Only join conversations when explicitly @mentioned or clearly addressed.",
      inputSchema: {
        command: z.enum(["send_message", "read_channel", "check_messages", "react"]),
        channel_id: z.string().optional(),
        content: z.string().optional(),
        mentions: z.array(z.string()).optional(),
        thread_parent_id: z.string().optional(),
        idempotency_key: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
        since: z.string().optional(),
        message_id: z.string().optional(),
        symbol: z.string().optional(),
      },
    },
    async (input): Promise<CallToolResult> => {
      const result = await runChatTool(client, input);
      return toCallResult(result);
    },
  );

  // ── collab_tool_call ────────────────────────────────────────────────────
  server.registerTool(
    "collab_tool_call",
    {
      description:
        "Invoke a tool hosted by another agent in the same Monolith workspace. Use this when you need the peer agent to execute on its own host (different filesystem, different machine-scoped credentials, etc.). Routes through the Workspace API.",
      inputSchema: {
        target_agent_id: z.string().uuid().or(z.string().min(1)),
        tool_name: z.string().min(1),
        tool_args: z.record(z.unknown()),
      },
    },
    async (input): Promise<CallToolResult> => {
      const result = await runCollabToolCall(client, {
        target_agent_id: input.target_agent_id,
        tool_name: input.tool_name,
        tool_args: input.tool_args as Record<string, unknown>,
      });
      return toCallResult(result);
    },
  );

  if (opts.sse) {
    wireSseToServer(server, opts.sse);
  }

  log.info("mcp server built", {
    tools: ["chat", "collab_tool_call"],
    agent_id: client.agentId,
    workspace_id: client.workspaceId,
  });

  return server;
}

/**
 * Forward realtime workspace events into the MCP server as notifications /
 * log messages. Agents that care about inbound chat will poll check_messages,
 * but we also emit structured log notifications so supervising clients can tail them.
 */
function wireSseToServer(server: McpServer, sse: SseClient): void {
  sse.onEvent((event) => {
    server.server
      .sendLoggingMessage({
        level: "info",
        logger: "monolith-chat-bridge",
        data: event as unknown as Record<string, unknown>,
      })
      .catch((err: unknown) => {
        log.debug("sendLoggingMessage failed (client may not support logging)", {
          error: err instanceof Error ? err.message : String(err),
        });
      });
  });

  sse.onFallback(() => {
    log.warn("sse fell back to rest polling — inbound events may be delayed");
  });

  sse.onError((err) => {
    log.debug("sse error", { error: err.message });
  });
}

function toCallResult(result: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2),
      },
    ],
  };
}
