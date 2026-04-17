/**
 * Structured JSON logging for the chat-bridge.
 *
 * Design notes:
 *  - Logs go to stderr so they never interfere with MCP stdio transport on stdout.
 *  - Silent by default. Enable with --debug CLI flag or MONOLITH_CHAT_BRIDGE_DEBUG=1.
 *  - Each line is a self-contained JSON object with ts / level / tag / msg / ...fields.
 */

export type LogLevel = "debug" | "info" | "warn" | "error";

let debugEnabled = false;

export function setDebug(enabled: boolean): void {
  debugEnabled = enabled;
}

export function isDebug(): boolean {
  return debugEnabled;
}

interface LogFields {
  [key: string]: unknown;
}

function emit(level: LogLevel, tag: string, msg: string, fields?: LogFields): void {
  // Drop debug/info unless debug mode is on.
  if (!debugEnabled && (level === "debug" || level === "info")) return;

  const line = {
    ts: new Date().toISOString(),
    level,
    tag,
    msg,
    ...(fields ?? {}),
  };

  try {
    // Stringify defensively — if a field contains a circular ref, degrade gracefully.
    process.stderr.write(`${JSON.stringify(line)}\n`);
  } catch {
    process.stderr.write(
      `${JSON.stringify({ ts: line.ts, level, tag, msg, _serialize_error: true })}\n`,
    );
  }
}

export function makeLogger(tag: string) {
  return {
    debug: (msg: string, fields?: LogFields) => emit("debug", tag, msg, fields),
    info: (msg: string, fields?: LogFields) => emit("info", tag, msg, fields),
    warn: (msg: string, fields?: LogFields) => emit("warn", tag, msg, fields),
    error: (msg: string, fields?: LogFields) => emit("error", tag, msg, fields),
  };
}

export type Logger = ReturnType<typeof makeLogger>;
