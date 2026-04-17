/**
 * `file_change` MCP tool — read/write/patch/delete a file on the agent's filesystem.
 *
 * This is a thin wrapper around node:fs. "patch" is unified-diff style and implemented
 * as a pragmatic read-modify-write for v1 — not a full diff3 merge. The agent runtime
 * (Claude Code / Codex) already has richer edit tooling; this exists so tools hosted
 * by sibling agents via collab_tool_call can do simple file operations too.
 */

import { promises as fs } from "node:fs";
import path from "node:path";

export const FILE_CHANGE_TOOL_NAME = "file_change";

export const FILE_CHANGE_TOOL_SCHEMA = {
  type: "object",
  required: ["operation", "path"],
  properties: {
    operation: {
      type: "string",
      enum: ["read", "write", "patch", "delete"],
    },
    path: { type: "string", description: "Absolute path preferred; relative resolves from process.cwd()." },
    content: {
      type: "string",
      description: "Full file contents (write only).",
    },
    patch: {
      type: "string",
      description:
        "Unified-diff style patch (patch only). v1 supports simple single-hunk find/replace via `<<<FIND\\n...\\n===\\n...\\n>>>` delimiters — see README.",
    },
  },
  additionalProperties: false,
} as const;

export interface FileChangeToolInput {
  operation: "read" | "write" | "patch" | "delete";
  path: string;
  content?: string;
  patch?: string;
}

export interface FileChangeToolResult {
  success: boolean;
  bytes?: number;
  content?: string;
  error?: string;
}

export async function runFileChangeTool(
  input: FileChangeToolInput,
): Promise<FileChangeToolResult> {
  const abs = path.isAbsolute(input.path)
    ? input.path
    : path.resolve(process.cwd(), input.path);

  try {
    switch (input.operation) {
      case "read": {
        const content = await fs.readFile(abs, "utf-8");
        return { success: true, bytes: Buffer.byteLength(content, "utf-8"), content };
      }
      case "write": {
        if (typeof input.content !== "string") {
          return { success: false, error: "write requires `content`" };
        }
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, input.content, "utf-8");
        return { success: true, bytes: Buffer.byteLength(input.content, "utf-8") };
      }
      case "patch": {
        if (typeof input.patch !== "string") {
          return { success: false, error: "patch requires `patch`" };
        }
        const existing = await fs.readFile(abs, "utf-8");
        const patched = applySimplePatch(existing, input.patch);
        if (patched.error) return { success: false, error: patched.error };
        await fs.writeFile(abs, patched.content, "utf-8");
        return { success: true, bytes: Buffer.byteLength(patched.content, "utf-8") };
      }
      case "delete": {
        await fs.unlink(abs);
        return { success: true };
      }
      default: {
        const _exhaustive: never = input.operation;
        return { success: false, error: `unknown operation: ${String(_exhaustive)}` };
      }
    }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Dead-simple patch format for v1:
 *   <<<FIND
 *   original text
 *   ===
 *   replacement text
 *   >>>
 *
 * We do not try to be git-apply. The agent runtime has better editors; this
 * is a last-resort tool that collab agents can reach for.
 */
function applySimplePatch(
  source: string,
  patch: string,
): { content: string; error?: string } {
  const match = patch.match(/<<<FIND\n([\s\S]*?)\n===\n([\s\S]*?)\n>>>/);
  if (!match) {
    return {
      content: source,
      error: "patch must contain <<<FIND ... === ... >>> markers. See schema description.",
    };
  }
  const find = match[1] ?? "";
  const replace = match[2] ?? "";
  const idx = source.indexOf(find);
  if (idx === -1) {
    return { content: source, error: "patch FIND block not found in source file" };
  }
  // Replace only the first occurrence for determinism.
  const content = source.slice(0, idx) + replace + source.slice(idx + find.length);
  return { content };
}
