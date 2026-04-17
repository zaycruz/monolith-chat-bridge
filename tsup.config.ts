import { defineConfig } from "tsup";

// Library entry (src/index.ts) — no shebang.
const libraryConfig = {
  entry: ["src/index.ts"],
  format: ["esm"] as const,
  target: "node20",
  platform: "node" as const,
  outDir: "dist",
  splitting: false,
  sourcemap: true,
  dts: true,
  shims: false,
};

// CLI entry (src/bin.ts) — shebang prepended so the file is directly
// executable via the "monolith-chat-bridge" npm bin alias.
const binConfig = {
  entry: ["src/bin.ts"],
  format: ["esm"] as const,
  target: "node20",
  platform: "node" as const,
  outDir: "dist",
  splitting: false,
  sourcemap: true,
  dts: false,
  shims: false,
  banner: { js: "#!/usr/bin/env node" },
};

export default defineConfig([
  { ...libraryConfig, clean: true },
  binConfig,
]);
