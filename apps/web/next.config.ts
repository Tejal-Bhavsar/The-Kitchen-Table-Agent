import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // Workspace packages ship TypeScript source (D-031); Next compiles them.
  transpilePackages: ["@kta/core", "@kta/worker", "@kta/mcp-hubspot"],
  // PGlite loads WebAssembly at run time, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  // Trace from the repository root, and ship the config files and migrations
  // the routes read at run time (D-037).
  outputFileTracingRoot: path.join(import.meta.dirname, "..", ".."),
  // Every route, not only /api: the inbox builds the MCP server too, and without
  // hubspot-fields.yaml it failed silently (what-broke 2026-12-21).
  outputFileTracingIncludes: {
    "/**": ["../../config/**/*.yaml", "../../db/migrations/*.sql", "../../evals/tone/samples.yaml", "../../evals/red-team/cases.yaml"],
  },
  // Do not write AGENTS.md files into the repository on every dev start.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
