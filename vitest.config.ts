import { defineConfig } from "vitest/config";

// Root-level tests: database migrations. Package tests run from each package.
export default defineConfig({ test: { include: ["db/test/**/*.test.ts"] } });
