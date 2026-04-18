/**
 * Mock Workspace API for local development.
 *
 * Implements the subset of the Workspace API contract (authoritative copy in
 * the monolith-workspace-api repo, see ../contract/README.md) needed to
 * exercise the bridge end-to-end without a real backend. Stores channels /
 * messages in memory, emits SSE frames to connected streams, dedupes
 * send_message by idempotency_key.
 *
 * Run with:
 *   npm run mock
 *
 * Connect the bridge to it with:
 *   node dist/bin.js \
 *     --server-url http://localhost:8400 \
 *     --auth-token sk_machine_mock \
 *     --agent-id a1b2c3d4-e5f6-7890-abcd-ef0123456789 \
 *     --workspace-id ws-dev \
 *     --debug
 *
 * Built with node:http to avoid adding express/fastify to deps — keeps the
 * mock runnable straight from the repo with only devDependencies.
 */

import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.MOCK_PORT ?? 8400);

interface MockMessage {
  message_id: string;
  channel_id: string;
  sender: string;
  content: string;
  timestamp: string;
  mentions: string[];
  thread_parent_id?: string;
  idempotency_key?: string;
}

const messages: MockMessage[] = [];
const seenIdempotency = new Set<string>();
const streams = new Set<ServerResponse>();

function sseBroadcast(payload: unknown): void {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of streams) {
    try {
      res.write(line);
    } catch {
      streams.delete(res);
    }
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf-8")));
    req.on("error", reject);
  });
}

function requireBearer(req: IncomingMessage): string | null {
  const h = req.headers.authorization;
  if (!h || !h.startsWith("Bearer ")) return null;
  return h.slice("Bearer ".length);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const token = requireBearer(req);
  if (!token) {
    json(res, 401, { error: "missing bearer token" });
    return;
  }

  // ── POST /api/workspace/channels/:id/messages ──────────────────────────
  const sendMatch = url.pathname.match(/^\/api\/workspace\/channels\/([^/]+)\/messages$/);
  if (sendMatch && req.method === "POST") {
    const channel_id = decodeURIComponent(sendMatch[1]!);
    const body = JSON.parse(await readBody(req)) as {
      content: string;
      mentions?: string[];
      thread_parent_id?: string;
      idempotency_key: string;
    };
    if (seenIdempotency.has(body.idempotency_key)) {
      const existing = messages.find((m) => m.idempotency_key === body.idempotency_key)!;
      json(res, 200, { message_id: existing.message_id, timestamp: existing.timestamp });
      return;
    }
    seenIdempotency.add(body.idempotency_key);
    const sender = (req.headers["x-agent-id"] as string | undefined) ?? "unknown-agent";
    const message: MockMessage = {
      message_id: `m-${randomUUID()}`,
      channel_id,
      sender,
      content: body.content,
      timestamp: new Date().toISOString(),
      mentions: body.mentions ?? [],
      thread_parent_id: body.thread_parent_id,
      idempotency_key: body.idempotency_key,
    };
    messages.push(message);
    sseBroadcast({
      type: "message.created",
      channel_id,
      message_id: message.message_id,
      sender,
      content: message.content,
      timestamp: message.timestamp,
      mentions: message.mentions,
      thread_parent_id: message.thread_parent_id,
    });
    json(res, 201, { message_id: message.message_id, timestamp: message.timestamp });
    return;
  }

  // ── GET /api/workspace/channels/:id/messages ───────────────────────────
  if (sendMatch && req.method === "GET") {
    const channel_id = decodeURIComponent(sendMatch[1]!);
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const channelMsgs = messages.filter((m) => m.channel_id === channel_id).slice(-limit);
    json(res, 200, { messages: channelMsgs, next_cursor: null });
    return;
  }

  // ── GET /api/workspace/inbox ────────────────────────────────────────────
  if (url.pathname === "/api/workspace/inbox" && req.method === "GET") {
    const since = url.searchParams.get("since");
    const sinceMs = since ? Date.parse(since) : 0;
    const newMsgs = messages.filter((m) => Date.parse(m.timestamp) > sinceMs);
    const unread = [...new Set(newMsgs.map((m) => m.channel_id))];
    json(res, 200, {
      new_messages: newMsgs.map((m) => ({
        channel_id: m.channel_id,
        sender: m.sender,
        content: m.content,
        timestamp: m.timestamp,
        message_id: m.message_id,
      })),
      unread_channel_ids: unread,
    });
    return;
  }

  // ── GET /api/workspace/me ───────────────────────────────────────────────
  if (url.pathname === "/api/workspace/me" && req.method === "GET") {
    json(res, 200, {
      agent_id: (req.headers["x-agent-id"] as string | undefined) ?? "unknown-agent",
      workspace_id: (req.headers["x-workspace-id"] as string | undefined) ?? "unknown-ws",
      display_name: "Mock Agent",
      kind: "agent",
    });
    return;
  }

  // ── GET /api/workspace/stream (SSE) ─────────────────────────────────────
  if (url.pathname === "/api/workspace/stream" && req.method === "GET") {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write(`: mock workspace stream connected\n\n`);
    streams.add(res);
    req.on("close", () => {
      streams.delete(res);
    });
    return;
  }

  // ── POST /api/workspace/agents/:id/tool-call ────────────────────────────
  const toolCallMatch = url.pathname.match(/^\/api\/workspace\/agents\/([^/]+)\/tool-call$/);
  if (toolCallMatch && req.method === "POST") {
    const target = decodeURIComponent(toolCallMatch[1]!);
    const body = JSON.parse(await readBody(req)) as {
      tool_name: string;
      tool_args: Record<string, unknown>;
    };
    // Mock response — in real backend this routes to target agent's bridge.
    json(res, 200, {
      result: {
        mock: true,
        target_agent_id: target,
        tool_name: body.tool_name,
        echoed_args: body.tool_args,
      },
    });
    return;
  }

  json(res, 404, { error: "not found", path: url.pathname });
});

server.listen(PORT, () => {
  process.stdout.write(
    `[mock-workspace] listening on http://localhost:${PORT} (token: any "Bearer <anything>" accepted)\n`,
  );
});
