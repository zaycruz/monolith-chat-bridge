/**
 * MCP server wiring — registers the 5 workspace tools with an McpServer instance
 * and returns it ready to connect to a transport (stdio in production).
 *
 * Tool surface (matches Slock's @slock-ai/daemon baseline):
 *   chat | shell | file_change | web_search (stub) | collab_tool_call
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { WorkspaceClient } from "./client.js";
import type { SseClient } from "./transport/sse.js";
import { makeLogger } from "./logger.js";

import { runChatTool } from "./tools/chat.js";
import { runShellTool } from "./tools/shell.js";
import { runFileChangeTool } from "./tools/file_change.js";
import { runWebSearchTool } from "./tools/web_search.js";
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
      version: opts.serverVersion ?? "0.1.0",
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
        "Workspace chat. command=send_message posts to a channel. command=read_channel returns paginated history. command=check_messages polls the agent's inbox for new messages since a cursor. Only join conversations when explicitly @mentioned or clearly addressed.",
      inputSchema: {
        command: z.enum(["send_message", "read_channel", "check_messages"]),
        channel_id: z.string().optional(),
        content: z.string().optional(),
        mentions: z.array(z.string()).optional(),
        thread_parent_id: z.string().optional(),
        idempotency_key: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
        since: z.string().optional(),
      },
    },
    async (input): Promise<CallToolResult> => {
      const result = await runChatTool(client, input);
      return toCallResult(result);
    },
  );

  // ── shell ────────────────────────────────────────────────────────────────
  server.registerTool(
    "shell",
    {
      description:
        "Run a shell command on the agent's host. Returns stdout/stderr/exit_code/timed_out. Default timeout 30s, max 10min. cwd defaults to process cwd.",
      inputSchema: {
        command: z.string().min(1),
        cwd: z.string().optional(),
        timeout_ms: z.number().int().min(1).max(600_000).optional(),
      },
    },
    async (input): Promise<CallToolResult> => {
      const result = await runShellTool(input);
      return toCallResult(result);
    },
  );

  // ── file_change ──────────────────────────────────────────────────────────
  server.registerTool(
    "file_change",
    {
      description:
        "Read/write/patch/delete a file on the agent's filesystem. `patch` uses a simple <<<FIND/===/>>> delimited format — see schema for syntax. Relative paths resolve from process.cwd().",
      inputSchema: {
        operation: z.enum(["read", "write", "patch", "delete"]),
        path: z.string(),
        content: z.string().optional(),
        patch: z.string().optional(),
      },
    },
    async (input): Promise<CallToolResult> => {
      const result = await runFileChangeTool(input);
      return toCallResult(result);
    },
  );

  // ── web_search (v1 stub) ─────────────────────────────────────────────────
  server.registerTool(
    "web_search",
    {
      description:
        "Web search. v1 STUB — returns 501 until provider (Brave / Tavily / Exa / Serper) is picked. Schema is stable; only the backing impl is pending.",
      inputSchema: {
        query: z.string().min(1),
        limit: z.number().int().min(1).max(20).optional(),
      },
    },
    async (input): Promise<CallToolResult> => {
      const result = await runWebSearchTool(input);
      return toCallResult(result);
    },
  );

  // ── collab_tool_call ────────────────────────────────────────────────────
  server.registerTool(
    "collab_tool_call",
    {
      description:
        "Invoke a tool hosted by another agent's bridge in the same workspace. Use this when you need the peer agent to execute on its own host (different filesystem, different machine-scoped credentials, etc.). Routes through the Workspace API.",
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
    tools: ["chat", "shell", "file_change", "web_search", "collab_tool_call"],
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
