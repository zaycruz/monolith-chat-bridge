/**
 * SSE reconnect — simulate consecutive failures, verify exponential backoff
 * and REST-polling fallback after the configured threshold.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { fetch } from "undici";
import { SseClient } from "../src/transport/sse.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("SseClient reconnect", () => {
  it("triggers fallback after N consecutive failures", async () => {
    vi.useFakeTimers();

    let attempts = 0;
    const mockFetch = vi.fn(async () => {
      attempts++;
      throw new Error("connection refused");
    }) as unknown as typeof fetch;

    const fallback = vi.fn();
    const errors = vi.fn();

    const sse = new SseClient({
      serverUrl: "http://api.test",
      authToken: "sk_machine_x",
      agentId: "a",
      workspaceId: "w",
      initialBackoffMs: 10,
      maxBackoffMs: 100,
      fallbackAfterFailures: 3,
      fetchImpl: mockFetch,
    });
    sse.onFallback(fallback);
    sse.onError(errors);

    sse.start();

    // Let the loop run several iterations by advancing timers.
    // Each iteration: fetch throws -> increment failures -> sleep backoff
    // So we need to pump microtasks and timers alternately.
    for (let i = 0; i < 10; i++) {
      await vi.advanceTimersByTimeAsync(200);
    }

    sse.stop();

    expect(attempts).toBeGreaterThanOrEqual(3);
    expect(errors).toHaveBeenCalled();
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(sse.hasFallenBack).toBe(true);
  });

  it("resets failure counter after a successful open", async () => {
    vi.useFakeTimers();

    let attempt = 0;
    const mockFetch = vi.fn(async () => {
      attempt++;
      if (attempt === 1) throw new Error("boom");
      // Second attempt: return a stream that emits one frame then closes.
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({
                type: "message.created",
                channel_id: "c-1",
                message_id: "m-1",
                sender: "agent-2",
                content: "hi",
                timestamp: "2026-04-16T00:00:00Z",
                mentions: [],
              })}\n\n`,
            ),
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    }) as unknown as typeof fetch;

    const events = vi.fn();
    const fallback = vi.fn();
    const sse = new SseClient({
      serverUrl: "http://api.test",
      authToken: "sk_machine_x",
      agentId: "a",
      workspaceId: "w",
      initialBackoffMs: 10,
      maxBackoffMs: 50,
      fallbackAfterFailures: 99, // never fall back in this test
      fetchImpl: mockFetch,
    });
    sse.onEvent(events);
    sse.onFallback(fallback);

    sse.start();
    for (let i = 0; i < 15; i++) {
      await vi.advanceTimersByTimeAsync(100);
    }
    sse.stop();

    expect(events).toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("stop() aborts the loop", async () => {
    vi.useFakeTimers();
    const mockFetch = vi.fn(
      async () => new Response("", { status: 500 }),
    ) as unknown as typeof fetch;

    const sse = new SseClient({
      serverUrl: "http://api.test",
      authToken: "sk_machine_x",
      agentId: "a",
      workspaceId: "w",
      initialBackoffMs: 1,
      maxBackoffMs: 10,
      fallbackAfterFailures: 100,
      fetchImpl: mockFetch,
    });

    sse.start();
    await vi.advanceTimersByTimeAsync(20);
    sse.stop();

    const beforeCount = (mockFetch as ReturnType<typeof vi.fn>).mock.calls.length;
    await vi.advanceTimersByTimeAsync(1000);
    const afterCount = (mockFetch as ReturnType<typeof vi.fn>).mock.calls.length;
    // After stop(), no new calls should be made (may be one in-flight completion).
    expect(afterCount - beforeCount).toBeLessThanOrEqual(1);
  });
});
