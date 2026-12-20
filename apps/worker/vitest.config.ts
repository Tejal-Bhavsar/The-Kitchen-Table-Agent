import { defineConfig } from "vitest/config";

// PGlite start-up is slow-ish; give database tests room on CI runners.
export default defineConfig({ test: { testTimeout: 20_000 } });
