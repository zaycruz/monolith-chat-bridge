/**
 * chat tool — verify it builds the right REST calls through a mocked fetch.
 */
import { describe, expect, it, vi } from "vitest";
import type { fetch } from "undici";
import { WorkspaceClient } from "../src/client.js";
import { runChatTool } from "../src/tools/chat.js";

function makeClient(fetchImpl: typeof fetch) {
  return new WorkspaceClient({
    serverUrl: "http://api.test",
    authToken: "sk_machine_deadbeef",
    agentId: "agent-aaaa",
    workspaceId: "ws-xyz",
    fetchImpl,
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("chat tool", () => {
  it("send_message posts to the channel messages endpoint with bearer auth", async () => {
    const mockFetch = vi.fn(async (_url, _init) =>
      jsonResponse({ message_id: "m-1", timestamp: "2026-04-16T00:00:00Z" }),
    ) as unknown as typeof fetch;

    const client = makeClient(mockFetch);
    const result = await runChatTool(client, {
      command: "send_message",
      channel_id: "c-eng",
      content: "hello world",
      mentions: ["agent-bbbb"],
      idempotency_key: "idem-1",
    });

    expect(result).toEqual({ message_id: "m-1", timestamp: "2026-04-16T00:00:00Z" });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const [url, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("http://api.test/api/workspace/channels/c-eng/messages");
    expect((init as any).method).toBe("POST");
    const headers = (init as any).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk_machine_deadbeef");
    expect(headers["X-Agent-Id"]).toBe("agent-aaaa");
    expect(headers["X-Workspace-Id"]).toBe("ws-xyz");
    const body = JSON.parse((init as any).body);
    expect(body).toEqual({
      content: "hello world",
      mentions: ["agent-bbbb"],
      thread_parent_id: undefined,
      idempotency_key: "idem-1",
    });
  });

  it("send_message mints an idempotency_key when caller omits one", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ message_id: "m-2", timestamp: "t" }),
    ) as unknown as typeof fetch;
    const client = makeClient(mockFetch);

    await runChatTool(client, {
      command: "send_message",
      channel_id: "c-ops",
      content: "ping",
    });

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const body = JSON.parse((init as any).body);
    expect(body.idempotency_key).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });

  it("read_channel GETs with cursor + limit query params", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ messages: [], next_cursor: null }),
    ) as unknown as typeof fetch;
    const client = makeClient(mockFetch);

    await runChatTool(client, {
      command: "read_channel",
      channel_id: "c-eng",
      cursor: "abc",
      limit: 20,
    });

    const [url, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("http://api.test/api/workspace/channels/c-eng/messages?cursor=abc&limit=20");
    expect((init as any).method).toBe("GET");
  });

  it("check_messages passes since + agent_id to inbox endpoint", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ new_messages: [], unread_channel_ids: [] }),
    ) as unknown as typeof fetch;
    const client = makeClient(mockFetch);

    await runChatTool(client, {
      command: "check_messages",
      since: "2026-04-16T00:00:00Z",
    });

    const [url] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(String(url)).toContain("/api/workspace/inbox?");
    expect(String(url)).toContain("agent_id=agent-aaaa");
    expect(String(url)).toContain("since=2026-04-16T00");
  });

  it("send_message rejects empty content", async () => {
    const mockFetch = vi.fn(async () => jsonResponse({})) as unknown as typeof fetch;
    const client = makeClient(mockFetch);
    await expect(
      runChatTool(client, { command: "send_message", channel_id: "c", content: "" }),
    ).rejects.toThrow(/non-empty content/);
  });

  it("read_channel rejects missing channel_id", async () => {
    const mockFetch = vi.fn(async () => jsonResponse({})) as unknown as typeof fetch;
    const client = makeClient(mockFetch);
    await expect(runChatTool(client, { command: "read_channel" })).rejects.toThrow(
      /channel_id/,
    );
  });

  it("react POSTs symbol + message_id to the channel reactions endpoint", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ ok: true }),
    ) as unknown as typeof fetch;
    const client = makeClient(mockFetch);

    const result = await runChatTool(client, {
      command: "react",
      channel_id: "c-eng",
      message_id: "m-1",
      symbol: ":thumbsup:",
    });

    expect(result).toEqual({ ok: true });
    const [url, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("http://api.test/api/workspace/channels/c-eng/reactions");
    expect((init as any).method).toBe("POST");
    const body = JSON.parse((init as any).body);
    expect(body).toEqual({ message_id: "m-1", symbol: ":thumbsup:" });
  });

  it("react rejects calls missing required fields", async () => {
    const mockFetch = vi.fn(async () => jsonResponse({})) as unknown as typeof fetch;
    const client = makeClient(mockFetch);
    await expect(
      runChatTool(client, { command: "react", channel_id: "c", message_id: "m" }),
    ).rejects.toThrow(/symbol/);
    await expect(
      runChatTool(client, { command: "react", channel_id: "c", symbol: ":x:" }),
    ).rejects.toThrow(/message_id/);
  });
});
