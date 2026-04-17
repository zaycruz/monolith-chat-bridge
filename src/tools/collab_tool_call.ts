/**
 * `collab_tool_call` MCP tool — agent A invokes a tool hosted by agent B.
 *
 * Flow:
 *   1. Agent A calls collab_tool_call({ target_agent_id: B, tool_name, tool_args })
 *   2. Bridge A proxies to POST /api/workspace/agents/{B}/tool-call on Workspace API
 *   3. Workspace API forwards the request to Bridge B over its inbound SSE channel
 *      (as a `tool_call.invoked` event), waits for the response, returns to A.
 *   4. Bridge B handles the invoked event, runs the named tool, POSTs result back.
 *
 * v1 scope: A's side of the call only. B's side of handling inbound
 * `tool_call.invoked` events is wired in server.ts's SSE handler.
 */

import type { WorkspaceClient } from "../client.js";

export const COLLAB_TOOL_CALL_NAME = "collab_tool_call";

export const COLLAB_TOOL_CALL_SCHEMA = {
  type: "object",
  required: ["target_agent_id", "tool_name", "tool_args"],
  properties: {
    target_agent_id: {
      type: "string",
      description: "UUID of the agent whose bridge should run the tool.",
    },
    tool_name: {
      type: "string",
      description:
        "Which tool on the target bridge to invoke (e.g. 'shell', 'file_change').",
    },
    tool_args: {
      type: "object",
      description: "Arguments object forwarded to the target tool as-is.",
      additionalProperties: true,
    },
  },
  additionalProperties: false,
} as const;

export interface CollabToolCallInput {
  target_agent_id: string;
  tool_name: string;
  tool_args: Record<string, unknown>;
}

export interface CollabToolCallResult {
  result?: unknown;
  error?: string;
}

export async function runCollabToolCall(
  client: WorkspaceClient,
  input: CollabToolCallInput,
): Promise<CollabToolCallResult> {
  if (!input.target_agent_id) throw new Error("collab_tool_call requires target_agent_id");
  if (!input.tool_name) throw new Error("collab_tool_call requires tool_name");
  if (input.target_agent_id === client.agentId) {
    throw new Error(
      "collab_tool_call refused: target_agent_id matches caller. Call the tool directly instead.",
    );
  }
  return client.collabToolCall({
    target_agent_id: input.target_agent_id,
    tool_name: input.tool_name,
    tool_args: input.tool_args ?? {},
  });
}
