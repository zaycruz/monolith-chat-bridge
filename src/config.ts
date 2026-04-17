/**
 * Config resolution for the chat-bridge.
 *
 * Precedence (highest first):
 *   1. CLI flags passed to bin.ts (--server-url, --auth-token, --agent-id, --workspace-id, --debug)
 *   2. Environment variables
 *   3. Hardcoded defaults (dev-only: localhost Fleet API)
 *
 * Hardcoded URLs are never the production target — the Fleet API ships at
 * https://api.fleetos.raavasolutions.com in prod. See contract/WORKSPACE_API.md.
 */

export interface BridgeConfig {
  serverUrl: string;
  authToken: string;
  agentId: string;
  workspaceId: string;
  debug: boolean;
}

export interface RawFlags {
  serverUrl?: string;
  authToken?: string;
  agentId?: string;
  workspaceId?: string;
  debug?: boolean;
  help?: boolean;
  version?: boolean;
}

export const DEFAULT_SERVER_URL = "http://localhost:8400";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export function resolveConfig(flags: RawFlags, env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  const serverUrl =
    flags.serverUrl ?? env.MONOLITH_WORKSPACE_URL ?? DEFAULT_SERVER_URL;

  const authToken = flags.authToken ?? env.MONOLITH_WORKSPACE_TOKEN ?? "";
  const agentId = flags.agentId ?? env.MONOLITH_AGENT_ID ?? "";
  const workspaceId = flags.workspaceId ?? env.MONOLITH_WORKSPACE_ID ?? "";
  const debug = flags.debug ?? env.MONOLITH_CHAT_BRIDGE_DEBUG === "1";

  // Validate shape of auth token — Slock convention: sk_machine_<64hex>.
  // We do not enforce it hard in case of local mock token, but we warn later.
  if (!authToken) {
    throw new ConfigError(
      "Missing --auth-token (or MONOLITH_WORKSPACE_TOKEN env var). " +
        "The Fleet API will mint machine-scoped sk_machine_<hex> tokens per container.",
    );
  }
  if (!agentId) {
    throw new ConfigError(
      "Missing --agent-id (or MONOLITH_AGENT_ID env var). " +
        "Every bridge instance must be scoped to a specific agent UUID.",
    );
  }
  if (!workspaceId) {
    throw new ConfigError(
      "Missing --workspace-id (or MONOLITH_WORKSPACE_ID env var). " +
        "The bridge needs to know which workspace tenant it belongs to.",
    );
  }

  try {
    // eslint-disable-next-line no-new
    new URL(serverUrl);
  } catch {
    throw new ConfigError(`Invalid --server-url: ${serverUrl}`);
  }

  return {
    serverUrl: stripTrailingSlash(serverUrl),
    authToken,
    agentId,
    workspaceId,
    debug,
  };
}

function stripTrailingSlash(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

export function parseArgs(argv: string[]): RawFlags {
  const flags: RawFlags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case "--server-url":
        flags.serverUrl = next;
        i++;
        break;
      case "--auth-token":
        flags.authToken = next;
        i++;
        break;
      case "--agent-id":
        flags.agentId = next;
        i++;
        break;
      case "--workspace-id":
        flags.workspaceId = next;
        i++;
        break;
      case "--debug":
        flags.debug = true;
        break;
      case "-h":
      case "--help":
        flags.help = true;
        break;
      case "-v":
      case "--version":
        flags.version = true;
        break;
      default:
        // Support --flag=value style too.
        if (arg && arg.startsWith("--") && arg.includes("=")) {
          const [k, ...rest] = arg.slice(2).split("=");
          const v = rest.join("=");
          if (k === "server-url") flags.serverUrl = v;
          else if (k === "auth-token") flags.authToken = v;
          else if (k === "agent-id") flags.agentId = v;
          else if (k === "workspace-id") flags.workspaceId = v;
        }
        break;
    }
  }
  return flags;
}

export const HELP_TEXT = `monolith-chat-bridge — local MCP server for Monolith agent workspace messaging

USAGE
  monolith-chat-bridge [OPTIONS]

OPTIONS
  --server-url <url>       Workspace API base URL (default: ${DEFAULT_SERVER_URL})
                           env: MONOLITH_WORKSPACE_URL
  --auth-token <token>     Machine-scoped bearer token (sk_machine_<hex>)
                           env: MONOLITH_WORKSPACE_TOKEN
  --agent-id <uuid>        This agent's UUID (scoped per workspace)
                           env: MONOLITH_AGENT_ID
  --workspace-id <id>      Workspace tenant this agent belongs to
                           env: MONOLITH_WORKSPACE_ID
  --debug                  Enable JSON structured logging to stderr
                           env: MONOLITH_CHAT_BRIDGE_DEBUG=1
  -h, --help               Show this help
  -v, --version            Print version and exit

TOOLS EXPOSED (via MCP over stdio)
  chat              send_message / read_channel / check_messages
  shell             execute shell commands with timeout + cwd
  file_change       read / write / patch / delete operations
  web_search        [v1 stub — returns 501 until provider is chosen]
  collab_tool_call  invoke a tool hosted by another agent in this workspace

DESIGN
  - One process per agent, co-located with the Hermes runtime (no separate daemon).
  - Outbound writes use REST (undici). Inbound realtime uses SSE with exponential
    reconnect (1s -> 30s) + REST polling fallback after 5 failures.
  - Idempotency: every send_message carries a client-minted UUID.

SEE ALSO
  README.md                        how to wire this into an agent runtime
  contract/WORKSPACE_API.md        backend contract the bridge expects
  contract/openapi.yaml            machine-readable spec
`;
