# Workspace API contract

The authoritative OpenAPI 3.1 spec and prose contract for the Monolith
Workspace API live in the API's own repo:

- **OpenAPI (machine-readable):** https://github.com/zaycruz/monolith-workspace-api/blob/main/contract/openapi.yaml
- **Prose contract:** https://github.com/zaycruz/monolith-workspace-api/blob/main/contract/WORKSPACE_API.md

`@monolith/chat-bridge` is a client of that spec. When the Workspace API
changes, that repo's contract is the source of truth; this package updates
its client code to match and bumps its own version.

## Why isn't the spec in this repo?

Previously (v0.1.0) both the spec and the bridge lived here while the
backend pod hadn't stood up yet. That made this package the de-facto
owner of the contract, which was wrong — contracts belong to the server
that implements them. As of v0.2.0 we relocated the authoritative copy
to `monolith-workspace-api/contract/` and left this pointer so readers
know where to look.

## Local validation

If you need a local copy of the spec to lint against (e.g. in CI),
fetch it from the workspace-api repo rather than re-hosting it here.
Duplication is the failure mode this split is trying to avoid.
