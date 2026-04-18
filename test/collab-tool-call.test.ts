/**
 * collab_tool_call tool — verify it proxies through the Workspace API
 * agents/{id}/tool-call endpoint with the right payload and refuses self-targeting.
 */
import { describe, expect, it, vi } from "vitest";
import type { fetch } from "undici";
import { WorkspaceClient } from "../src/client.js";
import { runCollabToolCall } from "../src/tools/collab_tool_call.js";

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

describe("collab_tool_call tool", () => {
  it("POSTs to the target agent's tool-call endpoint with tool_name + tool_args", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ result: { stdout: "ok\n", exit_code: 0 } }),
    ) as unknown as typeof fetch;
    const client = makeClient(mockFetch);

    const result = await runCollabToolCall(client, {
      target_agent_id: "agent-bbbb",
      tool_name: "shell",
      tool_args: { command: "uname -a" },
    });

    expect(result).toEqual({ result: { stdout: "ok\n", exit_code: 0 } });
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const [url, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("http://api.test/api/workspace/agents/agent-bbbb/tool-call");
    expect((init as any).method).toBe("POST");
    const headers = (init as any).headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer sk_machine_deadbeef");
    const body = JSON.parse((init as any).body);
    expect(body).toEqual({
      tool_name: "shell",
      tool_args: { command: "uname -a" },
      caller_agent_id: "agent-aaaa",
    });
  });

  it("defaults tool_args to an empty object when omitted", async () => {
    const mockFetch = vi.fn(async () =>
      jsonResponse({ result: null }),
    ) as unknown as typeof fetch;
    const client = makeClient(mockFetch);

    await runCollabToolCall(client, {
      target_agent_id: "agent-bbbb",
      tool_name: "ping",
      tool_args: undefined as unknown as Record<string, unknown>,
    });

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const body = JSON.parse((init as any).body);
    expect(body.tool_args).toEqual({});
  });

  it("refuses self-invocation", async () => {
    const mockFetch = vi.fn(async () => jsonResponse({})) as unknown as typeof fetch;
    const client = makeClient(mockFetch);
    await expect(
      runCollabToolCall(client, {
        target_agent_id: "agent-aaaa", // same as client
        tool_name: "shell",
        tool_args: {},
      }),
    ).rejects.toThrow(/target_agent_id matches caller/);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects calls missing target_agent_id or tool_name", async () => {
    const mockFetch = vi.fn(async () => jsonResponse({})) as unknown as typeof fetch;
    const client = makeClient(mockFetch);

    await expect(
      runCollabToolCall(client, {
        target_agent_id: "",
        tool_name: "shell",
        tool_args: {},
      }),
    ).rejects.toThrow(/target_agent_id/);

    await expect(
      runCollabToolCall(client, {
        target_agent_id: "agent-bbbb",
        tool_name: "",
        tool_args: {},
      }),
    ).rejects.toThrow(/tool_name/);
  });
});
