/**
 * Shared channel-adapter types for embedding chat-bridge outside MCP.
 */

export interface WorkspaceMessage {
  channel_id: string;
  content: string;
  message_id?: string;
  sender?: string;
  timestamp?: string;
  raw?: unknown;
}

export type MessageHandler<TMessage> = (message: TMessage) => void | Promise<void>;

export interface ChannelAdapter<TMessage> {
  start(channelId: string, onMessage: MessageHandler<TMessage>): void;
  stop(): void;
  sendMessage(channelId: string, content: string): Promise<unknown>;
}
