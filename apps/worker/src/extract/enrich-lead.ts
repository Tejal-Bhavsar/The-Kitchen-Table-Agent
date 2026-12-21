import { randomUUID } from "node:crypto";
import {
  CompanyFactsSchema,
  LeadSubmissionSchema,
  ScoreResultSchema,
  calculateProfit,
  calculatorMetrics,
  type CalculatorConfig,
  type CompanyFacts,
  type IntentMetrics,
  type LeadSubmission,
  type ScoreResult,
  type Signal,
} from "@kta/core";
import type { Client } from "@modelcontextprotocol/client";
import type { Db } from "../db.ts";
import { PROMPT_VERSION, buildFacts, buildUserMessage, type ExtractionResult } from "./extract-facts.ts";
import { costUsd, type FactModel, type ModelUsage } from "./fact-model.ts";
import type { PageFetcher } from "./safe-fetch.ts";
import { readWebsite, type WebsiteRead } from "./website.ts";

export interface Guardrails {
  /** AGENT_KILL_SWITCH=on: no model calls, no HubSpot writes (D-010). */
  killSwitchOn: () => boolean;
  /** DAILY_TOKEN_BUDGET_USD: model calls stop once today's spend reaches it (D-010). */
  dailyBudgetUsd: number;
}

export interface ExtractDeps {
  db: Db;
  fetcher: PageFetcher;
  /** null when ANTHROPIC_API_KEY is not set: facts then come from the form only. */
  model: FactModel | null;
  guardrails: Guardrails;
}

export interface LeadFacts {
  runId: string;
  facts: CompanyFacts;
  submission: LeadSubmission;
  /** True when an earlier extraction for this lead was reused (no new model call). */
  reused: boolean;
}

/** Spend so far today (UTC), from the audit log of every model call. */
export async function spentTodayUsd(db: Db): Promise<number> {
  const { rows } = await db.query<{ usd: string | null }>(
    "select coalesce(sum(cost_usd), 0)::text as usd from agent_actions where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'",
  );
  return Number(rows[0]?.usd ?? 0);
}

async function loadSubmission(db: Db, leadId: string): Promise<LeadSubmission> {
  const { rows } = await db.query<{ submission: unknown }>("select submission from leads where id = $1", [leadId]);
  if (!rows[0]) throw new Error(`Lead ${leadId} not found`);
  const raw = typeof rows[0].submission === "string" ? JSON.parse(rows[0].submission) : rows[0].submission;
  return LeadSubmissionSchema.parse(raw);
}

/** Read the website, ask the model, check its answer, store the facts. Once per lead. */
export async function extractFactsForLead(leadId: string, deps: ExtractDeps): Promise<LeadFacts> {
  const { db } = deps;
  const submission = await loadSubmission(db, leadId);

  // A repeated event must not pay for a second extraction (D-029).
  const prior = await db.query<{ run_id: string }>(
    "select payload->>'runId' as run_id from agent_actions where lead_id = $1 and kind = 'extract_facts' and status = 'done' order by created_at desc limit 1",
    [leadId],
  );
  if (prior.rows[0]?.run_id) {
    const facts = await loadFacts(db, leadId, prior.rows[0].run_id);
    if (facts) return { runId: prior.rows[0].run_id, facts, submission, reused: true };
  }

  const runId = randomUUID();
  const site: WebsiteRead = submission.companyWebsite
    ? await readWebsite(submission.companyWebsite, deps.fetcher)
    : { pages: [], problems: ["No website given on the form"] };

  let result: ExtractionResult;
  let usage: ModelUsage | null = null;
  let model = "none";
  let status: "done" | "blocked_by_guardrail" = "done";
  let note: string | undefined;

  const blockedBy = await guardrailBlock(deps);
  if (site.pages.length === 0) {
    result = buildFacts(submission, site, null);
  } else if (blockedBy) {
    status = "blocked_by_guardrail";
    note = blockedBy;
    result = buildFacts(submission, site, null, blockedBy);
  } else if (!deps.model) {
    note = "ANTHROPIC_API_KEY is not set";
    result = buildFacts(submission, site, null, "Website not analysed: no model configured");
  } else {
    const answer = await deps.model.extract(buildUserMessage(submission, site.pages));
    usage = answer.usage;
    model = answer.model;
    if (answer.kind === "declined") note = answer.reason;
    result = buildFacts(submission, site, answer.kind === "ok" ? answer.output : null, answer.kind === "declined" ? answer.reason : undefined);
  }

  await storeFacts(db, leadId, runId, result.facts, model);
  await db.query(
    `insert into agent_actions (lead_id, kind, status, payload, rationale, model, input_tokens, output_tokens, cost_usd, error)
     values ($1, 'extract_facts', $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      leadId,
      status,
      JSON.stringify({
        runId,
        promptVersion: PROMPT_VERSION,
        pagesRead: site.pages.map((p) => p.url),
        problems: site.problems,
        known: Object.entries(result.facts).filter(([, f]) => f.status === "known").map(([k]) => k),
        rejected: result.rejected,
      }),
      "Facts for scoring; rules compute the score (D-003)",
      model,
      usage ? usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : null,
      usage?.outputTokens ?? null,
      usage ? costUsd(usage) : null,
      note ?? null,
    ],
  );
  return { runId, facts: result.facts, submission, reused: false };
}

async function guardrailBlock(deps: ExtractDeps): Promise<string | undefined> {
  if (deps.guardrails.killSwitchOn()) return "AGENT_KILL_SWITCH is on";
  const spent = await spentTodayUsd(deps.db);
  if (spent >= deps.guardrails.dailyBudgetUsd) {
    return `Daily model budget reached ($${spent.toFixed(4)} of $${deps.guardrails.dailyBudgetUsd})`;
  }
  return undefined;
}

async function storeFacts(db: Db, leadId: string, runId: string, facts: CompanyFacts, model: string) {
  for (const [key, f] of Object.entries(facts)) {
    await db.query(
      `insert into facts (lead_id, run_id, fact_key, status, value, source, confidence, unknown_reason, model)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      f.status === "known"
        ? [leadId, runId, key, "known", JSON.stringify(f.value), JSON.stringify(f.source), f.confidence, null, model]
        : [leadId, runId, key, "unknown", null, null, null, f.reason, model],
    );
  }
}

async function loadFacts(db: Db, leadId: string, runId: string): Promise<CompanyFacts | null> {
  const { rows } = await db.query<{ fact_key: string; status: string; value: unknown; source: unknown; confidence: string | number | null; unknown_reason: string | null }>(
    "select fact_key, status, value, source, confidence, unknown_reason from facts where lead_id = $1 and run_id = $2",
    [leadId, runId],
  );
  // Postgres drivers return jsonb already decoded: a stored "US" comes back as the string US.
  const raw: Record<string, unknown> = {};
  for (const r of rows) {
    raw[r.fact_key] =
      r.status === "known"
        ? { status: "known", value: r.value, source: r.source, confidence: Number(r.confidence) }
        : { status: "unknown", reason: r.unknown_reason };
  }
  const parsed = CompanyFactsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Buying signals the form itself gives us (D-004). */
export function signalsFromSubmission(s: LeadSubmission): Signal[] {
  const signals: Signal[] = [];
  if (s.calculator) signals.push({ type: "calculator_completed", occurredAt: s.submittedAt, source: { kind: "calculator", ref: "submission" } });
  if (s.source === "demo_form") signals.push({ type: "demo_requested", occurredAt: s.submittedAt, source: { kind: "form", ref: "source" } });
  else if (s.wantsWalkthrough) signals.push({ type: "demo_requested", occurredAt: s.submittedAt, source: { kind: "form", ref: "wantsWalkthrough" } });
  return signals;
}

export function metricsFromSubmission(s: LeadSubmission, calculatorConfig: CalculatorConfig): IntentMetrics {
  return s.calculator ? calculatorMetrics(calculateProfit(s.calculator, calculatorConfig)) : {};
}

/**
 * Score through the MCP server, which runs the rules and writes HubSpot (D-035),
 * then keep a copy of the score in Postgres (D-006).
 */
export async function scoreAndWrite(
  leadId: string,
  lead: LeadFacts,
  deps: { db: Db; mcp: Client; calculatorConfig: CalculatorConfig },
): Promise<ScoreResult> {
  const res = await deps.mcp.callTool({
    name: "score_and_write_lead",
    arguments: {
      contactId: lead.submission.hubspotContactId,
      facts: lead.facts,
      signals: signalsFromSubmission(lead.submission),
      metrics: metricsFromSubmission(lead.submission, deps.calculatorConfig),
    },
  });
  if (res.isError) {
    const text = (res.content as Array<{ text?: string }>)[0]?.text ?? "Scoring failed";
    throw new Error(text);
  }
  const score = ScoreResultSchema.parse((res.structuredContent as { score?: unknown })?.score);
  await deps.db.query(
    `insert into scores (lead_id, fit, intent, tier, reasons, unknown_facts, rules_version, trigger)
     values ($1, $2, $3, $4, $5, $6, $7, 'submission')`,
    [leadId, score.fit, score.intent, score.tier, JSON.stringify(score.reasons), score.unknownFacts, score.rulesVersion],
  );
  return score;
}
