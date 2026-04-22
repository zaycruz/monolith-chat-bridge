/**
 * Public library surface for `@monolith/chat-bridge`.
 *
 * Most users will consume the CLI via the `monolith-chat-bridge` bin.
 * Advanced integrations (embedded test harnesses, alternate transports) can import
 * the WorkspaceClient, SseClient, buildServer, and config helpers directly.
 */

export { WorkspaceClient, WorkspaceApiError } from "./client.js";
export type {
  WorkspaceClientOptions,
  SendMessageArgs,
  SendMessageResult,
  ReadChannelArgs,
  ReadChannelResult,
  CheckMessagesArgs,
  CheckMessagesResult,
  CollabToolCallArgs,
  CollabToolCallResult,
  AgentIdentity,
  Message,
} from "./client.js";

export { SseClient } from "./transport/sse.js";
export type {
  SseClientOptions,
  EventHandler,
  FallbackHandler,
  ErrorHandler,
} from "./transport/sse.js";

export type {
  WorkspaceEvent,
  MessageCreatedEvent,
  ReactionAddedEvent,
  MemberAddedEvent,
  AgentTypingEvent,
  ToolCallInvokedEvent,
  ToolCallCompletedEvent,
} from "./transport/types.js";
export { isWorkspaceEvent } from "./transport/types.js";

export { buildServer } from "./server.js";
export type { BuildServerOptions } from "./server.js";

export {
  resolveConfig,
  parseArgs,
  ConfigError,
  DEFAULT_SERVER_URL,
  HELP_TEXT,
} from "./config.js";
export type { BridgeConfig, RawFlags } from "./config.js";

export { setDebug, isDebug, makeLogger } from "./logger.js";
export type { Logger, LogLevel } from "./logger.js";

export { WorkspaceAdapter } from "./adapters/workspace.js";
export type {
  WorkspaceAdapterOptions,
  SendWorkspaceMessageResult,
} from "./adapters/workspace.js";

export type {
  ChannelAdapter,
  MessageHandler,
  WorkspaceMessage,
} from "./types.js";

// Tool runners — exposed so they can be invoked outside the MCP server
// (e.g. when responding to an inbound collab_tool_call event).
export { runChatTool } from "./tools/chat.js";
export type { ChatToolInput } from "./tools/chat.js";
export { runCollabToolCall } from "./tools/collab_tool_call.js";
export type { CollabToolCallInput } from "./tools/collab_tool_call.js";
