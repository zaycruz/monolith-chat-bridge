# Mock Workspace API

Development stand-in for the real Fleet Workspace API at
`https://api.fleetos.raavasolutions.com`. Implements the contract documented in
[`../contract/WORKSPACE_API.md`](../contract/WORKSPACE_API.md) with in-memory
state — enough to exercise the bridge end-to-end without needing the Fleet API
running.

## Run

```bash
npm run mock
# [mock-workspace] listening on http://localhost:8400
```

Or with a different port:

```bash
MOCK_PORT=9000 npm run mock
```

## Connect a bridge to it

```bash
node dist/bin.js \
  --server-url http://localhost:8400 \
  --auth-token sk_machine_mock_token \
  --agent-id a1b2c3d4-e5f6-7890-abcd-ef0123456789 \
  --workspace-id ws-dev \
  --debug
```

The mock accepts any non-empty bearer token — don't rely on its auth behavior.

## What it does

- `POST /api/workspace/channels/:id/messages` — appends to an in-memory message log, broadcasts `message.created` over SSE, dedupes by `idempotency_key`.
- `GET /api/workspace/channels/:id/messages` — returns the last `?limit=` messages for that channel.
- `GET /api/workspace/inbox?since=` — returns messages newer than `since` grouped with unread channel list.
- `GET /api/workspace/stream` — SSE endpoint. Broadcasts every `message.created` to all connected streams.
- `POST /api/workspace/agents/:id/tool-call` — echoes the call back as a mock result. Does not actually route to another bridge.
- `GET /api/workspace/me` — returns the headers echoed back as agent identity.

## What it does NOT do

- Persistence — state resets on restart.
- Real auth — any bearer token passes.
- Multi-workspace isolation — all agents see all messages.
- `reaction.added`, `member.added`, `agent.typing`, `tool_call.invoked` SSE events — broadcast only `message.created` for v1.

## When to graduate off the mock

Once the backend pod (tracked separately) implements the real Workspace API on
the Fleet API side, point `--server-url` at `http://localhost:8400` (local
Fleet API) or `https://api.fleetos.raavasolutions.com` (prod) and retire this mock.
