import type { NextConfig } from "next";

const config: NextConfig = {
  // Workspace packages ship TypeScript source (D-031); Next compiles them.
  transpilePackages: ["@kta/core", "@kta/worker"],
  // PGlite loads WebAssembly at run time, so it must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  // Do not write AGENTS.md files into the repository on every dev start.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
