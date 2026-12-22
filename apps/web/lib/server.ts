import "server-only";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { parseCalculatorConfig, parseProductFacts, type CalculatorConfig, type ProductFacts } from "@kta/core";
import {
  buildHubSpotServer,
  connectMcpClient,
  createClaudeFactModel,
  createClaudeReplyModel,
  createClaudeClassifier,
  mcpMeetingDeps,
  createResendSender,
  createFunctions,
  createHubSpotFormContactWriter,
  loadToneSamples,
  type ToneSample,
  createMcpContactReader,
  createPostgresDb,
  migrate,
  notConnectedContactReader,
  safeFetcher,
  type ContactReader,
  type Db,
  type ConversationDeps,
  type Guardrails,
  type MeetingDeps,
  type SendDeps,
  type FormDeps,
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

/** Read at call time, so flipping a switch in Vercel takes effect on the next run (D-010). */
export const guardrails: Guardrails = {
  killSwitchOn: () => process.env.AGENT_KILL_SWITCH === "on",
  get dailyBudgetUsd() {
    return dailyBudgetUsd();
  },
};

/** Approval mode is on unless it is exactly "off" (D-010): a typo keeps a person in the loop. */
export const approvalMode = (): "on" | "off" => (process.env.APPROVAL_MODE === "off" ? "off" : "on");

let facts: ProductFacts | undefined;
export function productFacts(): ProductFacts {
  facts ??= parseProductFacts(readFileSync(path.join(repoRoot, "config", "product-facts.yaml"), "utf8"));
  return facts;
}

/** Sending is configured only with a Resend key; the demo sends only to DEMO_INBOX (D-048). */
export function sendDeps(): SendDeps | undefined {
  const key = process.env.RESEND_API_KEY;
  if (!key) return undefined;
  return {
    sender: createResendSender({ apiKey: key, from: process.env.EMAIL_FROM || "Kitchen Table Agent <onboarding@resend.dev>" }),
    demoInbox: process.env.DEMO_INBOX || undefined,
  };
}

/** Meeting calls through the MCP server, once both HubSpot and a meeting link are configured. */
export function meetingDeps(): MeetingDeps | undefined {
  return process.env.HUBSPOT_SERVICE_KEY && process.env.HUBSPOT_MEETING_SLUG ? mcpMeetingDeps(mcpClient) : undefined;
}

/** Everything the conversation step needs (D-051). */
export function conversationDeps(): ConversationDeps {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const send = sendDeps();
  const meetings = meetingDeps();
  return {
    db: lazyDb,
    classifier: apiKey ? createClaudeClassifier({ apiKey }) : null,
    replyModel: apiKey ? createClaudeReplyModel({ apiKey }) : null,
    productFacts: productFacts(),
    guardrails,
    approvalMode,
    ...(send ? { send } : {}),
    ...(meetings ? { meetings } : {}),
  };
}

export function workerFunctions() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const send = sendDeps();
  return createFunctions({
    db: lazyDb,
    contacts: contactReader,
    enrich: {
      fetcher: safeFetcher,
      model: apiKey ? createClaudeFactModel({ apiKey }) : null,
      guardrails,
      mcp: mcpClient,
      calculatorConfig: calculatorConfig(),
      reply: {
        model: apiKey ? createClaudeReplyModel({ apiKey }) : null,
        productFacts: productFacts(),
        approvalMode,
        ...(send ? { send } : {}),
        ...(meetingDeps() ? { meetings: meetingDeps()! } : {}),
      },
      alert: {
        ...(send ? { send } : {}),
        ...(process.env.PUBLIC_BASE_URL ? { baseUrl: process.env.PUBLIC_BASE_URL } : {}),
        ...(process.env.MEETING_TIMEZONE ? { timeZone: process.env.MEETING_TIMEZONE } : {}),
      },
    },
  });
}

let calcConfig: CalculatorConfig | undefined;
export function calculatorConfig(): CalculatorConfig {
  calcConfig ??= parseCalculatorConfig(readFileSync(path.join(repoRoot, "config", "calculator.yaml"), "utf8"));
  return calcConfig;
}

/** FORM_SECRET signs the calculator form's tokens (D-057). Short or missing: the form is closed. */
export function formSecret(): string | undefined {
  const s = process.env.FORM_SECRET;
  return s && s.length >= 24 ? s : undefined;
}

/** The calculator form writes its contact with the service key; it is the website form, not the agent (D-055). */
export function formDeps(): FormDeps {
  const key = process.env.HUBSPOT_SERVICE_KEY;
  const daily = Number(process.env.FORM_DAILY_LIMIT);
  return {
    db: lazyDb,
    secret: formSecret(),
    demoInbox: process.env.DEMO_INBOX || undefined,
    hubspot: key ? createHubSpotFormContactWriter({ token: key }) : undefined,
    calculatorConfig: calculatorConfig(),
    killSwitchOn: guardrails.killSwitchOn,
    ...(Number.isInteger(daily) && daily >= 0 ? { dailyTotal: daily } : {}),
  };
}

let tone: ToneSample[] | undefined;
/** The tone-judge calibration drafts (D-061): fake data, shown for labelling. */
export function toneSamples(): ToneSample[] {
  tone ??= loadToneSamples(path.join(repoRoot, "evals", "tone", "samples.yaml"));
  return tone;
}

/** Attack counts for the dashboard, read from the red-team suite itself (D-059). */
export function redTeamCounts(): { codeLayer: number; mcp: number } {
  const raw = parseYaml(readFileSync(path.join(repoRoot, "evals", "red-team", "cases.yaml"), "utf8")) as Record<string, unknown[]>;
  const n = (k: string) => (Array.isArray(raw[k]) ? raw[k].length : 0);
  return { codeLayer: n("draft") + n("reply_rules") + n("url"), mcp: n("mcp") };
}

export { dailyBudgetUsd };
