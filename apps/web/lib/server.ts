import "server-only";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseCalculatorConfig } from "@kta/core";
import {
  buildHubSpotServer,
  connectMcpClient,
  createClaudeFactModel,
  createFunctions,
  createMcpContactReader,
  createPostgresDb,
  migrate,
  notConnectedContactReader,
  safeFetcher,
  type ContactReader,
  type Db,
} from "@kta/worker";
import type { Client } from "@modelcontextprotocol/client";

/**
 * Server wiring for the web app: database, secrets and worker dependencies.
 *
 * - DATABASE_URL set: Neon Postgres. Migrations are applied from a laptop or
 *   CI with `pnpm --filter @kta/worker migrate`, never on a live request.
 * - Not set (development only): PGlite on disk in apps/web/.data, migrated on
 *   first use (D-027).
 * - HUBSPOT_SERVICE_KEY set: contacts are read through the HubSpot MCP server
 *   (D-008). Not set: queued events wait and retry, nothing is lost.
 */

/** Repository root. Config files and migrations are traced into the deployment (next.config.ts). */
const repoRoot = path.join(process.cwd(), "..", "..");

let dbPromise: Promise<Db> | undefined;

export function getDb(): Promise<Db> {
  // Forget a failed attempt, so one bad start does not break every later request.
  dbPromise ??= openDb().catch((err: unknown) => {
    dbPromise = undefined;
    throw err;
  });
  return dbPromise;
}

async function openDb(): Promise<Db> {
  if (process.env.DATABASE_URL) return createPostgresDb(process.env.DATABASE_URL);
  if (process.env.NODE_ENV === "production") {
    throw new Error("DATABASE_URL is required in production; the local database is for development only");
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const { pgcrypto } = await import("@electric-sql/pglite/contrib/pgcrypto");
  const dataDir = path.join(process.cwd(), ".data", "pglite");
  mkdirSync(dataDir, { recursive: true }); // PGlite does not create parent folders
  const db = new PGlite(dataDir, { extensions: { pgcrypto } });
  await migrate(db, path.join(repoRoot, "db", "migrations"));
  return db;
}

/** Connects on the first query, so nothing touches the database while the app is being built. */
export const lazyDb: Db = {
  async query(text, params) {
    return (await getDb()).query(text, params);
  },
};

/** The HubSpot client secret. Missing means every webhook is refused: fail closed. */
export function hubspotClientSecret(): string | undefined {
  const secret = process.env.HUBSPOT_CLIENT_SECRET;
  return secret && secret.length > 0 ? secret : undefined;
}

let mcpPromise: Promise<Client> | undefined;

/** One in-process MCP client for the worker: the only door into HubSpot (D-008). */
function mcpClient(): Promise<Client> {
  if (!process.env.HUBSPOT_SERVICE_KEY) return Promise.reject(new Error("HUBSPOT_SERVICE_KEY is not set"));
  mcpPromise ??= connectMcpClient(buildHubSpotServer({ db: lazyDb, repoRoot })).catch((err: unknown) => {
    mcpPromise = undefined;
    throw err;
  });
  return mcpPromise;
}

/** Reads contacts through the MCP server once HubSpot is connected. */
const contactReader: ContactReader = {
  async getLeadSubmission(id) {
    if (!process.env.HUBSPOT_SERVICE_KEY) return notConnectedContactReader.getLeadSubmission(id);
    return (await createMcpContactReader(await mcpClient())).getLeadSubmission(id);
  },
};

/** DAILY_TOKEN_BUDGET_USD, defaulting to $5 if missing or not a number (D-010). */
function dailyBudgetUsd(): number {
  const n = Number(process.env.DAILY_TOKEN_BUDGET_USD);
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

export function workerFunctions() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return createFunctions({
    db: lazyDb,
    contacts: contactReader,
    enrich: {
      fetcher: safeFetcher,
      model: apiKey ? createClaudeFactModel({ apiKey }) : null,
      // Read at call time, so flipping the switch in Vercel takes effect on the next run.
      guardrails: {
        killSwitchOn: () => process.env.AGENT_KILL_SWITCH === "on",
        get dailyBudgetUsd() {
          return dailyBudgetUsd();
        },
      },
      mcp: mcpClient,
      calculatorConfig: parseCalculatorConfig(readFileSync(path.join(repoRoot, "config", "calculator.yaml"), "utf8")),
    },
  });
}
