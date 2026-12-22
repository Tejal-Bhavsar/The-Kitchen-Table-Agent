import { parseCalculatorConfig } from "@kta/core";
import { HubSpotClient, createHubSpotMcpServer } from "@kta/mcp-hubspot";
import { InngestTestEngine } from "@inngest/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { dbCallLog } from "../../src/call-log.ts";
import type { Db } from "../../src/db.ts";
import { extractFactsForLead, scoreAndWrite, signalsFromSubmission, spentTodayUsd } from "../../src/extract/enrich-lead.ts";
import type { ExtractionOutput } from "../../src/extract/extract-facts.ts";
import type { FactModel, ModelAnswer } from "../../src/extract/fact-model.ts";
import type { PageFetcher } from "../../src/extract/safe-fetch.ts";
import { connectMcpClient } from "../../src/ingest/mcp-contact-reader.ts";
import { processLeadEvent } from "../../src/ingest/process-lead.ts";
import { LEAD_RECEIVED, receiveHubSpotWebhook } from "../../src/ingest/receive-webhook.ts";
import { createFunctions } from "../../src/inngest/functions.ts";
import { fakeHubSpot, fields, mikeContact, scoringConfig } from "../../../../packages/mcp-hubspot/test/helpers.ts";
import { NOW, SECRET, contactCreated, fakeContacts, fakeQueue, migratedDb, signedRequest, submission } from "../helpers.ts";

const calculatorConfig = parseCalculatorConfig(readFileSync(fileURLToPath(new URL("../../../../config/calculator.yaml", import.meta.url)), "utf8"));

const HOME = `<html><body><h1>Example Fence Co</h1><p>Ohio's fence experts. Our six install crews serve Columbus, Ohio.</p>
  <p>Call (614) 555-0100</p><a href="/about">About us</a></body></html>`;
const ABOUT = `<html><body><p>We run every job from a spreadsheet today.</p></body></html>`;

function fakeSite(pages: Record<string, string> = { "https://example-fence.test/": HOME, "https://example-fence.test/about": ABOUT }): PageFetcher & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async fetchPage(url) {
      calls.push(url);
      const body = pages[url];
      if (body === undefined) return { url, status: 404, contentType: "text/html", body: "" };
      return { url, status: 200, contentType: "text/html", body };
    },
  };
}

const k = (value: string, quote: string, pageUrl = "https://example-fence.test/") => ({ status: "known" as const, value, quote, pageUrl, reason: "" });
const u = { status: "unknown", value: "", quote: "", pageUrl: "", reason: "not stated" } as const;
const mikeOutput: ExtractionOutput = {
  trade: k("fencing", "Ohio's fence experts"),
  isContractorBusiness: k("true", "Our six install crews serve Columbus"),
  crewCount: k("6", "Our six install crews"),
  locationCount: u,
  isFranchise: u,
  country: k("US", "Columbus, Ohio"),
  currentTool: { ...k("spreadsheet", "We run every job from a spreadsheet today.", "https://example-fence.test/about"), toolName: "" },
};

function fakeModel(output: ExtractionOutput | "declined" = mikeOutput): FactModel & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    async extract(msg): Promise<ModelAnswer> {
      calls.push(msg);
      const usage = { inputTokens: 1200, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0 };
      return output === "declined"
        ? { kind: "declined", reason: "Model declined (test)", usage, model: "claude-haiku-5-5" }
        : { kind: "ok", output, usage, model: "claude-haiku-5-5" };
    },
  };
}

async function leadIn(db: Db, over: Record<string, unknown> = {}) {
  const q = fakeQueue();
  await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
  const sub = submission("101", { companyWebsite: "https://example-fence.test", ...over });
  const r = await processLeadEvent(q.sent[0]!.data, { db, contacts: fakeContacts({ "101": sub }) });
  return { leadId: (r as { leadId: string }).leadId, data: q.sent[0]!.data, sub };
}

const guard = (over: Partial<{ kill: boolean; budget: number }> = {}) => ({ killSwitchOn: () => over.kill ?? false, dailyBudgetUsd: over.budget ?? 5 });

describe("extractFactsForLead", () => {
  it("reads the site, keeps checked facts with sources, stores them and logs the cost", async () => {
    const db = await migratedDb();
    const { leadId } = await leadIn(db);
    const site = fakeSite();
    const model = fakeModel();
    const res = await extractFactsForLead(leadId, { db, fetcher: site, model, guardrails: guard() });

    expect(site.calls).toEqual(["https://example-fence.test/", "https://example-fence.test/about"]);
    expect(res.facts.crewCount).toMatchObject({ status: "known", value: 6, source: { kind: "website", quote: "Our six install crews" } });
    expect(res.facts.currentTool).toMatchObject({ status: "known", value: { category: "spreadsheet" }, source: { ref: "https://example-fence.test/about" } });
    expect(model.calls[0]).toContain('<website_page url="https://example-fence.test/">');

    const stored = await db.query<{ n: number }>("select count(*)::int n from facts where lead_id = $1", [leadId]);
    expect(stored.rows[0]!.n).toBe(9);
    const action = (await db.query<{ status: string; model: string; input_tokens: number; output_tokens: number; cost_usd: string }>(
      "select status, model, input_tokens, output_tokens, cost_usd::text from agent_actions where lead_id = $1", [leadId])).rows[0]!;
    // 1,200 in at $0.10/M + 400 out at $0.50/M = $0.00032
    expect(action).toEqual({ status: "done", model: "claude-haiku-5-5", input_tokens: 1200, output_tokens: 400, cost_usd: "0.000320" });
    expect(await spentTodayUsd(db)).toBeCloseTo(0.00032, 6);
  });

  it("does not pay twice: a second run for the same lead reuses the stored facts", async () => {
    const db = await migratedDb();
    const { leadId } = await leadIn(db);
    const model = fakeModel();
    const first = await extractFactsForLead(leadId, { db, fetcher: fakeSite(), model, guardrails: guard() });
    const again = await extractFactsForLead(leadId, { db, fetcher: fakeSite(), model, guardrails: guard() });
    expect(model.calls).toHaveLength(1);
    expect(again).toMatchObject({ reused: true, runId: first.runId });
    expect(again.facts).toEqual(first.facts);
  });

  it("makes no model call while the kill switch is on, and records why", async () => {
    const db = await migratedDb();
    const { leadId } = await leadIn(db);
    const model = fakeModel();
    const res = await extractFactsForLead(leadId, { db, fetcher: fakeSite(), model, guardrails: guard({ kill: true }) });
    expect(model.calls).toHaveLength(0);
    expect(res.facts.crewCount).toEqual({ status: "unknown", reason: "AGENT_KILL_SWITCH is on" });
    const a = (await db.query<{ status: string; error: string }>("select status, error from agent_actions")).rows[0]!;
    expect(a).toEqual({ status: "blocked_by_guardrail", error: "AGENT_KILL_SWITCH is on" });
  });

  it("stops calling the model once today's budget is spent", async () => {
    const db = await migratedDb();
    const { leadId } = await leadIn(db);
    await db.query("insert into agent_actions (lead_id, kind, status, payload, cost_usd) values ($1, 'extract_facts', 'done', '{}', 5)", [leadId]);
    const model = fakeModel();
    const res = await extractFactsForLead(leadId, { db, fetcher: fakeSite(), model, guardrails: guard({ budget: 5 }) });
    expect(model.calls).toHaveLength(0);
    expect(String((res.facts.crewCount as { reason: string }).reason)).toMatch(/Daily model budget reached/);
  });

  it("skips the model when there is no website, and still returns the form's facts", async () => {
    const db = await migratedDb();
    const { leadId } = await leadIn(db, { companyWebsite: undefined });
    const model = fakeModel();
    const res = await extractFactsForLead(leadId, { db, fetcher: fakeSite(), model, guardrails: guard() });
    expect(model.calls).toHaveLength(0);
    expect(res.facts.trade).toEqual({ status: "unknown", reason: "No website given on the form" });
  });

  it("treats a declined answer as unknown facts, not a failure", async () => {
    const db = await migratedDb();
    const { leadId } = await leadIn(db);
    const res = await extractFactsForLead(leadId, { db, fetcher: fakeSite(), model: fakeModel("declined"), guardrails: guard() });
    expect(res.facts.trade).toEqual({ status: "unknown", reason: "Model declined (test)" });
  });

  it("works without an API key: form facts only, nothing invented", async () => {
    const db = await migratedDb();
    const { leadId } = await leadIn(db);
    const res = await extractFactsForLead(leadId, { db, fetcher: fakeSite(), model: null, guardrails: guard() });
    expect(Object.values(res.facts).every((f) => f.status === "unknown")).toBe(true);
  });
});

describe("signals from the form", () => {
  it("turns a demo request and a calculator into buying signals with sources", () => {
    const s = submission("1", { source: "demo_form", calculator: { trade: "fencing", avgJobValueUsd: 8000, materialCostPct: 40, laborCostPct: 25, leadsPerMonth: 40, costPerLeadUsd: 60, closeRatePct: 20, responseHabit: "next_day" } });
    expect(signalsFromSubmission(s as never).map((x) => x.type)).toEqual(["calculator_completed", "demo_requested"]);
  });

  it("counts a ticked walkthrough box on the calculator as a demo request, once", () => {
    const calc = submission("1", { source: "profit_calculator", wantsWalkthrough: true });
    expect(signalsFromSubmission(calc as never).filter((x) => x.type === "demo_requested").map((x) => x.source.ref)).toEqual(["wantsWalkthrough"]);
    const both = submission("1", { source: "demo_form", wantsWalkthrough: true });
    expect(signalsFromSubmission(both as never).filter((x) => x.type === "demo_requested")).toHaveLength(1);
    expect(signalsFromSubmission(submission("1", { source: "profit_calculator" }) as never).map((x) => x.type)).toEqual([]);
  });
});

describe("the whole lead workflow (webhook → lead → facts → score → HubSpot)", () => {
  it("scores Mike from his website and form, writes HubSpot, stores the score", async () => {
    const db = await migratedDb();
    const q = fakeQueue();
    await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });

    const hs = fakeHubSpot({ "101": { ...mikeContact(), website: "example-fence.test", kta_lead_source: "demo_form",
      kta_calculator_json: JSON.stringify({ trade: "fencing", avgJobValueUsd: 8000, materialCostPct: 40, laborCostPct: 25, leadsPerMonth: 40, costPerLeadUsd: 60, closeRatePct: 20, responseHabit: "next_day" }) } });
    const server = createHubSpotMcpServer({ hubspot: new HubSpotClient({ token: "pat-na1-test", fields: fields(), fetch: hs.fetch }), scoringConfig: scoringConfig(), log: dbCallLog(db), killSwitchOn: () => false });
    const mcp = await connectMcpClient(server);
    const { createMcpContactReader } = await import("../../src/ingest/mcp-contact-reader.ts");
    const fn = createFunctions({
      db,
      contacts: await createMcpContactReader(mcp),
      enrich: { fetcher: fakeSite(), model: fakeModel(), guardrails: guard(), mcp: async () => mcp, calculatorConfig },
    })[0]!;
    const { result, error } = await new InngestTestEngine({ function: fn, events: [{ name: LEAD_RECEIVED, data: q.sent[0]!.data as unknown as Record<string, unknown> }] }).execute();
    expect(error).toBeUndefined();
    // Fit: fencing 30 + 6 crews 25 + spreadsheet 15 + 40 leads 10 + $8,000 jobs 5 = 85.
    // Intent: calculator 10 + $9,600 calculated loss 10 + demo request 30 = 50.
    expect(result).toMatchObject({ outcome: "created", tier: "A", fit: 85, intent: 50 });

    const written = (hs.calls.find((c) => c.method === "PATCH")!.body as { properties: Record<string, string> }).properties;
    expect(written).toMatchObject({ kta_fit: "85", kta_intent: "50", kta_tier: "A" });
    const scores = await db.query<{ tier: string; trigger: string }>("select tier, trigger from scores");
    expect(scores.rows).toEqual([{ tier: "A", trigger: "submission" }]);
  });

  it("a Tier A lead alerts a rep once, right after scoring (D-068)", async () => {
    const db = await migratedDb();
    const q = fakeQueue();
    await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
    const hs = fakeHubSpot({ "101": { ...mikeContact(), website: "example-fence.test", kta_lead_source: "demo_form",
      kta_calculator_json: JSON.stringify({ trade: "fencing", avgJobValueUsd: 8000, materialCostPct: 40, laborCostPct: 25, leadsPerMonth: 40, costPerLeadUsd: 60, closeRatePct: 20, responseHabit: "next_day" }) } });
    const server = createHubSpotMcpServer({ hubspot: new HubSpotClient({ token: "pat-na1-test", fields: fields(), fetch: hs.fetch }), scoringConfig: scoringConfig(), log: dbCallLog(db), killSwitchOn: () => false });
    const mcp = await connectMcpClient(server);
    const { createMcpContactReader } = await import("../../src/ingest/mcp-contact-reader.ts");
    const sent: Array<{ to: string; subject: string }> = [];
    const sender = { async send(e: { to: string; subject: string }) { sent.push(e); return { id: "em_1" }; } };
    const fn = createFunctions({
      db,
      contacts: await createMcpContactReader(mcp),
      enrich: { fetcher: fakeSite(), model: fakeModel(), guardrails: guard(), mcp: async () => mcp, calculatorConfig, alert: { send: { sender, demoInbox: "me@example.com" } } },
    })[0]!;
    const run = () => new InngestTestEngine({ function: fn, events: [{ name: LEAD_RECEIVED, data: q.sent[0]!.data as unknown as Record<string, unknown> }] }).execute();
    const { result, error } = await run();
    expect(error).toBeUndefined();
    expect(result).toMatchObject({ tier: "A", alertStatus: "sent" });
    await run();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "me@example.com", subject: expect.stringContaining("Tier A lead") });
  });
});

void scoreAndWrite;
