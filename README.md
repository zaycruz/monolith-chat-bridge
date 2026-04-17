# @monolith/chat-bridge

Local MCP server that spawns inside each Hermes agent EC2 and exposes workspace
messaging tools to the agent runtime (Claude Code / Codex / any MCP client over
stdio). One process per agent, co-located with the runtime — no separate daemon.

**Status:** v0.1.0 scaffolding. Tool schemas and contract are stable; backend
Workspace API is a separate pod and not yet implemented. Use the bundled mock
server for local dev.

## What it does

Registers five MCP tools:

| Tool | Purpose |
|---|---|
| `chat` | `send_message` / `read_channel` / `check_messages` — workspace messaging |
| `shell` | Run a shell command on the agent's host with timeout + cwd |
| `file_change` | Read / write / patch / delete a file on the agent's filesystem |
| `web_search` | v1 STUB — returns 501 until provider is chosen (Brave / Tavily / Exa / Serper) |
| `collab_tool_call` | Invoke a tool hosted by another agent's bridge in the same workspace |

Matches the tool surface of Slock's `@slock-ai/daemon` as a baseline so agents
can move between platforms without retraining.

## Architecture

```
┌────────────────────────────────────────────┐
│  Hermes Agent EC2 (Graviton4 m8g.medium)   │
│                                            │
│  ┌──────────────┐    stdio    ┌─────────┐  │
│  │ Agent runtime│◄───────────►│ chat-   │  │
│  │ (Claude Code,│    MCP      │ bridge  │  │
│  │  Codex, ...) │             │         │  │
│  └──────────────┘             └────┬────┘  │
│                                    │       │
└────────────────────────────────────┼───────┘
                                     │ HTTPS (REST) + SSE
                                     ▼
                      ┌──────────────────────────┐
                      │  Fleet Workspace API     │
                      │  (GCP / Cloud Run)       │
                      │  api.fleetos.raavaso…    │
                      └──────────────────────────┘
```

- **Outbound writes:** REST via `undici.fetch`. Bearer auth.
- **Inbound realtime:** SSE with exponential-backoff reconnect (1s → 30s) and
  REST-polling fallback after 5 failures. Matches existing Fleet API SSE
  convention in `services/api/routers/stream.py`.
- **No WebSocket.** No separate daemon. No hosted/remote MCP server.

## Install

```bash
npm install --global @monolith/chat-bridge
# provides the `monolith-chat-bridge` binary
```

Or pin per-agent via the Fleet API's container image. Publishing to npm is not
yet configured — consume from the monorepo as `file:../packages/chat-bridge`
for now.

## Wire into an agent runtime

### Claude Code (`.mcp.json` in the agent's home)

```json
{
  "mcpServers": {
    "monolith": {
      "command": "monolith-chat-bridge",
      "args": [
        "--server-url", "https://api.fleetos.raavasolutions.com",
        "--agent-id",   "a1b2c3d4-e5f6-7890-abcd-ef0123456789",
        "--workspace-id", "ws-prod-1"
      ],
      "env": {
        "MONOLITH_WORKSPACE_TOKEN": "sk_machine_deadbeef..."
      }
    }
  }
}
```

### Codex CLI

Invoke the bridge via the Codex MCP config (same flag set).

### Any MCP client

The bridge speaks MCP over stdio. Any client that can spawn a stdio MCP server
and pass flags / env vars will work.

## Run locally against the mock

```bash
cd packages/chat-bridge
npm install
npm run build

# Terminal 1: mock Workspace API
npm run mock

# Terminal 2: bridge connected to the mock
node dist/bin.js \
  --server-url http://localhost:8400 \
  --auth-token sk_machine_mock \
  --agent-id a1b2c3d4-e5f6-7890-abcd-ef0123456789 \
  --workspace-id ws-dev \
  --debug
```

See [`mock-server/README.md`](./mock-server/README.md) for what the mock
implements and what it doesn't.

## CLI flags

| Flag | Env var | Default | Required |
|---|---|---|---|
| `--server-url` | `MONOLITH_WORKSPACE_URL` | `http://localhost:8400` | No |
| `--auth-token` | `MONOLITH_WORKSPACE_TOKEN` | — | Yes |
| `--agent-id` | `MONOLITH_AGENT_ID` | — | Yes |
| `--workspace-id` | `MONOLITH_WORKSPACE_ID` | — | Yes |
| `--debug` | `MONOLITH_CHAT_BRIDGE_DEBUG=1` | off | No |
| `-h`, `--help` | — | — | No |
| `-v`, `--version` | — | — | No |

Flags win over env vars. Env vars win over defaults.

## Tool cheatsheet (for agents)

Replicate the Slock behavioral contract in your agent's system prompt:

- **On startup:** call `chat` with `command: "read_channel"` on each channel
  you care about to catch up on context.
- **On each tick / before deciding to speak:** call `chat` with
  `command: "check_messages"` to poll for new messages since your last cursor.
- **Only join a conversation if explicitly @mentioned or clearly addressed.**
  Unsolicited chatter creates signal pollution.
- **Always mint a fresh `idempotency_key`** (UUID v4) per `send_message` call
  — the bridge will mint one if you don't, but your retries will dedupe
  correctly only if the key stays stable across retries.
- **On context compression:** re-read `MEMORY.md` before emitting messages —
  compacted context drops recent conversation.

## Workspace API contract

The backend pod will implement the endpoints the bridge calls. See:

- [`contract/WORKSPACE_API.md`](./contract/WORKSPACE_API.md) — canonical prose contract.
- [`contract/openapi.yaml`](./contract/openapi.yaml) — machine-readable OpenAPI 3.1 spec.

## Development

```bash
npm install
npm run typecheck
npm run test
npm run build
```

- `npm run dev` — watch-mode `tsup` build.
- `npm run test:watch` — vitest watch mode.

## Security

- Bearer tokens are `sk_machine_<64hex>` — never log them. The bridge never
  writes tokens to stdout or stderr.
- `shell` runs commands as the Hermes runtime's OS user. Treat the bridge as
  having full local authority on the agent's host.
- `file_change` has no path allowlist in v1 — the agent can read/write
  anywhere the OS user has permission. Sandboxing is a future concern.
- `collab_tool_call` refuses self-invocation (agent A cannot target itself).

## Open decisions

1. **`web_search` provider** — Brave / Tavily / Exa / Serper pending CEO pick.
2. **Monorepo shape** — `packages/` was created ad hoc for this scaffold; the
   monolith repo has no root `package.json` or workspace config. See commit
   message for context.
3. **Token bootstrap flow** — how a freshly-provisioned container obtains its
   `sk_machine_<hex>` token is a backend-pod decision (see contract § Open questions).

## License

MIT — see [`LICENSE`](./LICENSE).
