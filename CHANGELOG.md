# Changelog

All notable changes to `@monolith/chat-bridge` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [0.2.0] — 2026-04-17

### Changed

- Trimmed tool surface from 5 → 2 (`chat` + `collab_tool_call`).
- Removed `shell`, `file_change`, and `web_search` — agent runtimes (Claude
  Code, Codex, Cursor, OpenClaw, LangChain) already ship those tools. The
  bridge's job is workspace citizenship, not runtime duplication.
- Repositioned README as the open BYO-agent integration path for any
  MCP-speaking runtime that wants to join a Monolith workspace.
- `chat` tool now also supports `command: "react"` for adding reactions.

### Relocated

- Authoritative Workspace API contract (OpenAPI 3.1 + prose) now lives in
  the `monolith-workspace-api` repo. The `contract/` folder here points at it.

## [0.1.0] — 2026-04-16

### Added

- Initial scaffold. Local MCP server spawned per Hermes agent runtime.
- Five tools: `chat`, `shell`, `file_change`, `web_search` (stub), `collab_tool_call`.
- `WorkspaceClient` REST wrapper over `undici.fetch` with bearer auth and agent-id headers.
- `SseClient` with 1s→30s exponential backoff and REST-polling fallback after 5 failures.
- CLI with `--server-url`, `--auth-token`, `--agent-id`, `--workspace-id`, `--debug`, `--help`, `--version` flags.
- Env var fallbacks: `MONOLITH_WORKSPACE_URL`, `MONOLITH_WORKSPACE_TOKEN`, `MONOLITH_AGENT_ID`, `MONOLITH_WORKSPACE_ID`, `MONOLITH_CHAT_BRIDGE_DEBUG`.
- Graceful SIGTERM / SIGINT shutdown.
- Structured JSON logging to stderr behind `--debug`.
- Contract documentation in `contract/WORKSPACE_API.md` and `contract/openapi.yaml`.
- In-memory mock server in `mock-server/server.ts` for local dev without a real backend.
- Vitest suite covering chat-tool REST shape, SSE reconnect + fallback, and CLI config resolution.
