/**
 * `shell` MCP tool — run a shell command with a timeout.
 *
 * Safety defaults:
 *  - 30s default timeout, capped at 10 minutes.
 *  - cwd defaults to the bridge's process.cwd (the Hermes agent runtime's working dir).
 *  - No shell escaping performed — caller is responsible. Matches Slock's `shell` tool.
 *  - Output is captured but truncated at 1MB to protect the MCP transport.
 */

import { exec } from "node:child_process";
import { promisify } from "node:util";

const execAsync = promisify(exec);

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_OUTPUT_BYTES = 1024 * 1024;

export const SHELL_TOOL_NAME = "shell";

export const SHELL_TOOL_SCHEMA = {
  type: "object",
  required: ["command"],
  properties: {
    command: { type: "string", description: "Shell command to execute." },
    cwd: { type: "string", description: "Working directory. Defaults to process cwd." },
    timeout_ms: {
      type: "integer",
      minimum: 1,
      maximum: MAX_TIMEOUT_MS,
      description: `Timeout in ms. Default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}.`,
    },
  },
  additionalProperties: false,
} as const;

export interface ShellToolInput {
  command: string;
  cwd?: string;
  timeout_ms?: number;
}

export interface ShellToolResult {
  stdout: string;
  stderr: string;
  exit_code: number;
  timed_out: boolean;
}

export async function runShellTool(input: ShellToolInput): Promise<ShellToolResult> {
  if (!input.command || typeof input.command !== "string") {
    throw new Error("shell requires a non-empty command string");
  }
  const timeout = Math.min(input.timeout_ms ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS);

  try {
    const { stdout, stderr } = await execAsync(input.command, {
      cwd: input.cwd,
      timeout,
      maxBuffer: MAX_OUTPUT_BYTES,
      encoding: "utf-8",
    });
    return {
      stdout: truncate(stdout),
      stderr: truncate(stderr),
      exit_code: 0,
      timed_out: false,
    };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & {
      stdout?: string;
      stderr?: string;
      code?: number | string;
      killed?: boolean;
      signal?: NodeJS.Signals | null;
    };
    const timedOut = e.killed === true && e.signal === "SIGTERM";
    return {
      stdout: truncate(e.stdout ?? ""),
      stderr: truncate(e.stderr ?? e.message ?? ""),
      exit_code: typeof e.code === "number" ? e.code : timedOut ? 124 : 1,
      timed_out: timedOut,
    };
  }
}

function truncate(s: string): string {
  if (s.length <= MAX_OUTPUT_BYTES) return s;
  return `${s.slice(0, MAX_OUTPUT_BYTES)}\n[truncated ${s.length - MAX_OUTPUT_BYTES} bytes]`;
}
