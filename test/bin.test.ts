/**
 * CLI flag parsing + --help smoke test.
 *
 * We don't spawn the actual built bin here (that's covered by the node dist/bin.js --help
 * smoke check in the verify step). We test parseArgs/resolveConfig directly.
 */
import { describe, expect, it } from "vitest";
import { parseArgs, resolveConfig, ConfigError, HELP_TEXT } from "../src/config.js";

describe("parseArgs", () => {
  it("parses space-separated flags", () => {
    const flags = parseArgs([
      "--server-url",
      "https://api.fleetos.raavasolutions.com",
      "--auth-token",
      "sk_machine_abc",
      "--agent-id",
      "agent-uuid",
      "--workspace-id",
      "ws-1",
      "--debug",
    ]);
    expect(flags).toEqual({
      serverUrl: "https://api.fleetos.raavasolutions.com",
      authToken: "sk_machine_abc",
      agentId: "agent-uuid",
      workspaceId: "ws-1",
      debug: true,
    });
  });

  it("parses --flag=value style", () => {
    const flags = parseArgs([
      "--server-url=http://localhost:8400",
      "--agent-id=abc",
    ]);
    expect(flags.serverUrl).toBe("http://localhost:8400");
    expect(flags.agentId).toBe("abc");
  });

  it("detects --help and --version", () => {
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-h"]).help).toBe(true);
    expect(parseArgs(["--version"]).version).toBe(true);
    expect(parseArgs(["-v"]).version).toBe(true);
  });
});

describe("resolveConfig", () => {
  it("merges flags > env > defaults", () => {
    const cfg = resolveConfig(
      { authToken: "sk_machine_flag" },
      {
        MONOLITH_WORKSPACE_URL: "http://env.test",
        MONOLITH_AGENT_ID: "agent-env",
        MONOLITH_WORKSPACE_ID: "ws-env",
      } as NodeJS.ProcessEnv,
    );
    expect(cfg.serverUrl).toBe("http://env.test");
    expect(cfg.authToken).toBe("sk_machine_flag");
    expect(cfg.agentId).toBe("agent-env");
    expect(cfg.workspaceId).toBe("ws-env");
  });

  it("strips trailing slash from server URL", () => {
    const cfg = resolveConfig(
      {
        serverUrl: "http://api.test/",
        authToken: "t",
        agentId: "a",
        workspaceId: "w",
      },
      {} as NodeJS.ProcessEnv,
    );
    expect(cfg.serverUrl).toBe("http://api.test");
  });

  it("falls back to localhost default when no flag/env provided", () => {
    const cfg = resolveConfig(
      { authToken: "t", agentId: "a", workspaceId: "w" },
      {} as NodeJS.ProcessEnv,
    );
    expect(cfg.serverUrl).toBe("http://localhost:8400");
  });

  it("throws ConfigError on missing auth token", () => {
    expect(() =>
      resolveConfig({ agentId: "a", workspaceId: "w" }, {} as NodeJS.ProcessEnv),
    ).toThrow(ConfigError);
  });

  it("throws ConfigError on missing agent id", () => {
    expect(() =>
      resolveConfig({ authToken: "t", workspaceId: "w" }, {} as NodeJS.ProcessEnv),
    ).toThrow(ConfigError);
  });

  it("throws ConfigError on missing workspace id", () => {
    expect(() =>
      resolveConfig({ authToken: "t", agentId: "a" }, {} as NodeJS.ProcessEnv),
    ).toThrow(ConfigError);
  });

  it("throws ConfigError on invalid URL", () => {
    expect(() =>
      resolveConfig(
        { serverUrl: "not a url", authToken: "t", agentId: "a", workspaceId: "w" },
        {} as NodeJS.ProcessEnv,
      ),
    ).toThrow(ConfigError);
  });
});

describe("HELP_TEXT", () => {
  it("mentions both workspace tools", () => {
    expect(HELP_TEXT).toContain("chat");
    expect(HELP_TEXT).toContain("collab_tool_call");
  });

  it("does not advertise the trimmed runtime-provided tools as bridge tools", () => {
    // As of 0.2.0 we dropped shell / file_change / web_search — the agent runtime
    // already provides those. The HELP_TEXT tool list should only name the two
    // bridge-owned tools.
    const toolSection = HELP_TEXT.split("TOOLS EXPOSED")[1] ?? "";
    const toolListBlock = toolSection.split("DESIGN")[0] ?? toolSection;
    expect(toolListBlock).not.toMatch(/^\s+shell\s/m);
    expect(toolListBlock).not.toMatch(/^\s+file_change\s/m);
    expect(toolListBlock).not.toMatch(/^\s+web_search\s/m);
  });

  it("mentions each CLI flag", () => {
    expect(HELP_TEXT).toContain("--server-url");
    expect(HELP_TEXT).toContain("--auth-token");
    expect(HELP_TEXT).toContain("--agent-id");
    expect(HELP_TEXT).toContain("--workspace-id");
    expect(HELP_TEXT).toContain("--debug");
  });
});
