/**
 * CLI entry. Parses flags, resolves config, wires client + SSE + MCP server,
 * and connects to the stdio transport so the agent runtime (Claude Code / Codex /
 * any MCP client) can invoke tools.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { WorkspaceClient } from "./client.js";
import { SseClient } from "./transport/sse.js";
import { buildServer } from "./server.js";
import { parseArgs, resolveConfig, HELP_TEXT, ConfigError } from "./config.js";
import { setDebug, makeLogger } from "./logger.js";

const VERSION = "0.1.0";

async function main(argv: string[]): Promise<void> {
  const flags = parseArgs(argv);

  if (flags.help) {
    process.stdout.write(HELP_TEXT);
    return;
  }
  if (flags.version) {
    process.stdout.write(`monolith-chat-bridge ${VERSION}\n`);
    return;
  }

  let config;
  try {
    config = resolveConfig(flags);
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`error: ${err.message}\n\n`);
      process.stderr.write(HELP_TEXT);
      process.exit(2);
    }
    throw err;
  }

  setDebug(config.debug);
  const log = makeLogger("bin");
  log.info("starting", {
    server_url: config.serverUrl,
    agent_id: config.agentId,
    workspace_id: config.workspaceId,
    version: VERSION,
  });

  const client = new WorkspaceClient({
    serverUrl: config.serverUrl,
    authToken: config.authToken,
    agentId: config.agentId,
    workspaceId: config.workspaceId,
  });

  const sse = new SseClient({
    serverUrl: config.serverUrl,
    authToken: config.authToken,
    agentId: config.agentId,
    workspaceId: config.workspaceId,
  });

  const server = buildServer({ client, sse });
  const transport = new StdioServerTransport();

  // Graceful shutdown — closes SSE, closes the MCP transport, then exits.
  const shutdown = async (signal: string) => {
    log.info("shutting down", { signal });
    try {
      sse.stop();
    } catch {
      // ignore
    }
    try {
      await server.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  // Start SSE before connecting MCP so that early inbound events aren't missed.
  sse.start();

  await server.connect(transport);
  log.info("mcp stdio transport connected");
}

main(process.argv.slice(2)).catch((err) => {
  process.stderr.write(
    `fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
  );
  process.exit(1);
});
