/**
 * SSE event types emitted by the Monolith Workspace API to a connected bridge.
 *
 * These mirror what the backend emits on GET /api/workspace/stream — see the
 * authoritative OpenAPI spec in the monolith-workspace-api repo (pointer in
 * this package's contract/README.md).
 */

export interface MessageCreatedEvent {
  type: "message.created";
  channel_id: string;
  message_id: string;
  sender: string;
  content: string;
  timestamp: string; // ISO8601
  mentions: string[];
  thread_parent_id?: string;
}

export interface ReactionAddedEvent {
  type: "reaction.added";
  channel_id: string;
  message_id: string;
  symbol: string;
  sender: string;
}

export interface MemberAddedEvent {
  type: "member.added";
  channel_id: string;
  member_type: "user" | "agent";
  member_id: string;
}

export interface AgentTypingEvent {
  type: "agent.typing";
  channel_id: string;
  agent_id: string;
}

export interface ToolCallInvokedEvent {
  type: "tool_call.invoked";
  target_agent_id: string;
  tool_name: string;
  args: Record<string, unknown>;
  call_id: string;
  caller_agent_id: string;
}

export interface ToolCallCompletedEvent {
  type: "tool_call.completed";
  call_id: string;
  result?: unknown;
  error?: string;
}

export type WorkspaceEvent =
  | MessageCreatedEvent
  | ReactionAddedEvent
  | MemberAddedEvent
  | AgentTypingEvent
  | ToolCallInvokedEvent
  | ToolCallCompletedEvent;

export function isWorkspaceEvent(value: unknown): value is WorkspaceEvent {
  if (typeof value !== "object" || value === null) return false;
  const t = (value as { type?: unknown }).type;
  return (
    t === "message.created" ||
    t === "reaction.added" ||
    t === "member.added" ||
    t === "agent.typing" ||
    t === "tool_call.invoked" ||
    t === "tool_call.completed"
  );
}
