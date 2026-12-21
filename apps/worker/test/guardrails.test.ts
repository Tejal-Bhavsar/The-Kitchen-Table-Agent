import { parseCalculatorConfig, parseProductFacts } from "@kta/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ClassifyAnswer, ReplyClassifier } from "../src/conversation/classify.ts";
import { handleInboundReply, loadLeadContext, type ConversationDeps } from "../src/conversation/handle-reply.ts";
import type { Db } from "../src/db.ts";
import { processLeadEvent } from "../src/ingest/process-lead.ts";
import { receiveHubSpotWebhook } from "../src/ingest/receive-webhook.ts";
import { issueFormToken, submitCalculatorForm } from "../src/intake/calculator-form.ts";
import type { ReplyAnswer, ReplyModel } from "../src/reply/draft-reply.ts";
import type { EmailSender, OutgoingEmail } from "../src/reply/email-sender.ts";
import { MAX_EMAILS_PER_DAY, approveAndSend, createDraft, type MeetingDeps } from "../src/reply/lead-reply.ts";
import { MEETING_TOKEN, type OfferedSlot } from "../src/reply/reply-checks.ts";
import { NOW, SECRET, contactCreated, fakeContacts, fakeQueue, migratedDb, signedRequest, submission } from "./helpers.ts";

/**
 * Step 9: every entry point respects every switch (D-010). One place to see it.
 * Extraction and the MCP server have their own kill-switch and budget tests
 * (extract/enrich-lead.test.ts, mcp-hubspot server.test.ts); this file covers
 * drafting, conversations, sending, booking and the calculator form.
 */

const repo = (p: string) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), "utf8");
const productFacts = parseProductFacts(repo("config/product-facts.yaml"));
const calculatorConfig = parseCalculatorConfig(repo("config/calculator.yaml"));
const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const DAY = 24 * 60 * 60 * 1000;
const SLOTS: OfferedSlot[] = [1, 2, 3].map((d) => ({ startMillisUtc: Date.parse("2026-12-22T15:00:00Z") + d * DAY, endMillisUtc: Date.parse("2026-12-22T15:30:00Z") + d * DAY }));
const BODY = "Hi Mike,\n\nThanks for using the profit calculator. Builder Prime brings CRM, estimating, payments and reporting into one place, and it connects to QuickBooks Online and exports invoices and payments to it.\n\nHere are some times:\n" + MEETING_TOKEN;

function replyModel(): ReplyModel & { calls: number } {
  const me = { calls: 0, async draft(): Promise<ReplyAnswer> { me.calls += 1; return { kind: "ok", draft: { subject: "A walkthrough for Example Fence Co", body: BODY, factIdsUsed: ["platform", "quickbooks"], questionsAsked: [] }, usage: zero, model: "claude-sonnet-5-5", costUsd: 0.007 }; } };
  return me;
}
function classifier(): ReplyClassifier & { calls: number } {
  const me = { calls: 0, async classify(): Promise<ClassifyAnswer> { me.calls += 1; return { kind: "ok", classification: { intent: "pick_time", chosenOption: "1", topics: [], summary: "t" }, usage: zero, model: "claude-haiku-5-5", costUsd: 0.0002 }; } };
  return me;
}
function meetings(): MeetingDeps & { booked: number[] } {
  const booked: number[] = [];
  return {
    booked,
    slots: async () => ({ timezone: "America/New_York", slots: SLOTS }),
    book: async (_c, t) => { booked.push(t); return { start: new Date(t).toISOString(), isOffline: false, calendarEventId: "e" }; },
    setAgentStatus: async () => undefined,
  };
}
function sender(): EmailSender & { sent: OutgoingEmail[] } {
  const sent: OutgoingEmail[] = [];
  return { sent, async send(e) { sent.push(e); return { id: `em_${sent.length}` }; } };
}

/** Switches the test flips while a conversation is under way. */
function switches() {
  const s = { kill: false, budget: 5, approval: "on" as "on" | "off" };
  return { s, guardrails: { killSwitchOn: () => s.kill, get dailyBudgetUsd() { return s.budget; } }, approvalMode: () => s.approval };
}

async function lead() {
  const db = await migratedDb();
  const q = fakeQueue();
  await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
  const { leadId } = (await processLeadEvent(q.sent[0]!.data, { db, contacts: fakeContacts({ "101": submission("101") }) })) as { leadId: string };
  await db.query("insert into scores (lead_id, fit, intent, tier, reasons, unknown_facts, rules_version, trigger) values ($1, 85, 50, 'A', '[]', '{}', 't', 'submission')", [leadId]);
  const sw = switches();
  const model = replyModel();
  const cls = classifier();
  const m = meetings();
  const email = sender();
  const send = { sender: email, demoInbox: "me@example.com" };
  const deps: ConversationDeps = { db, classifier: cls, replyModel: model, productFacts, guardrails: sw.guardrails, approvalMode: sw.approvalMode, send, meetings: m };
  const draft = async (action: "offer_meeting" | "confirm_booking" = "offer_meeting", booking?: { startMillisUtc: number }) =>
    createDraft(leadId, await loadLeadContext(db, leadId), { action, turn: action === "offer_meeting" ? "first" : "reply", ...(booking ? { booking } : {}) }, { ...deps, model });
  const approve = (id: string) => approveAndSend(id, { db, productFacts, guardrails: sw.guardrails, ...send, meetings: m }, { by: "rep" });
  return { db, leadId, sw, model, cls, m, email, deps, draft, approve };
}

const spend = (db: Db, leadId: string, usd: number) =>
  db.query("insert into agent_actions (lead_id, kind, status, payload, cost_usd) values ($1, 'extract_facts', 'done', '{}', $2)", [leadId, usd]);

describe("kill switch (AGENT_KILL_SWITCH=on)", () => {
  it("drafting makes no model call and records why", async () => {
    const t = await lead();
    t.sw.s.kill = true;
    const r = await t.draft();
    expect(r.status).toBe("blocked_by_guardrail");
    expect(t.model.calls).toBe(0);
  });

  it("a contractor's reply calls no model and drafts nothing; it goes to a person", async () => {
    const t = await lead();
    await t.approve((await t.draft()).draftId);
    t.sw.s.kill = true;
    const out = await handleInboundReply(t.leadId, "1 works for me", t.deps);
    expect(t.cls.calls).toBe(0);
    expect(t.model.calls).toBe(1); // only the first draft, before the switch
    expect(out.draftId).toBeUndefined();
    expect(out.decision.kind).toBe("needs_person");
  });

  it("STOP still works with the switch on: unsubscribing needs no model", async () => {
    const t = await lead();
    t.sw.s.kill = true;
    const out = await handleInboundReply(t.leadId, "STOP", t.deps);
    expect(out.decision.kind).toBe("unsubscribe");
  });

  it("approving sends nothing and books nothing", async () => {
    const t = await lead();
    const first = await t.draft();
    const confirm = await t.draft("confirm_booking", { startMillisUtc: SLOTS[0]!.startMillisUtc });
    t.sw.s.kill = true;
    await expect(t.approve(first.draftId)).rejects.toThrow(/AGENT_KILL_SWITCH/);
    await expect(t.approve(confirm.draftId)).rejects.toThrow(/AGENT_KILL_SWITCH/);
    expect(t.email.sent).toHaveLength(0);
    expect(t.m.booked).toHaveLength(0);
  });

  it("the calculator form is closed: no HubSpot contact is created", async () => {
    const db = await migratedDb();
    const created: unknown[] = [];
    const res = await submitCalculatorForm(
      { firstName: "Dana", companyName: "Co", calculator: { trade: "fencing", avgJobValueUsd: 8000, materialCostPct: 40, laborCostPct: 25, leadsPerMonth: 40, costPerLeadUsd: 60, closeRatePct: 20, responseHabit: "next_day" }, consent: true, wantsWalkthrough: false, formToken: issueFormToken("s".repeat(24), NOW - 10_000), trap: "" },
      { ip: "203.0.113.1", nowMs: NOW },
      { db, secret: "s".repeat(24), demoInbox: "me@example.com", hubspot: { createContact: async (p) => { created.push(p); return "1"; } }, calculatorConfig, killSwitchOn: () => true },
    );
    expect(res.status).toBe(503);
    expect(created).toHaveLength(0);
  });
});

describe("daily model budget (DAILY_TOKEN_BUDGET_USD)", () => {
  it("drafting and classifying stop once today's spend reaches the budget", async () => {
    const t = await lead();
    await t.approve((await t.draft()).draftId);
    await spend(t.db, t.leadId, 5);
    expect((await t.draft()).status).toBe("blocked_by_guardrail");
    const out = await handleInboundReply(t.leadId, "1 works for me", t.deps);
    expect(t.cls.calls).toBe(0);
    expect(out.decision.kind).toBe("needs_person");
    expect(t.model.calls).toBe(1);
  });

  it("spend from yesterday does not count", async () => {
    const t = await lead();
    await spend(t.db, t.leadId, 50);
    await t.db.query("update agent_actions set created_at = now() - interval '2 days' where cost_usd = 50");
    expect((await t.draft()).status).toBe("pending_approval");
  });
});

describe("approval mode (APPROVAL_MODE)", () => {
  it("on: a passing draft waits for a person and nothing is sent", async () => {
    const t = await lead();
    const r = await t.draft();
    expect(r.status).toBe("pending_approval");
    expect(t.email.sent).toHaveLength(0);
  });

  it("off: a passing draft is sent once, still only to the demo inbox", async () => {
    const t = await lead();
    t.sw.s.approval = "off";
    const r = await t.draft();
    expect(r.status).toBe("sent");
    expect(t.email.sent.map((e) => e.to)).toEqual(["me@example.com"]);
  });

  it("off: a draft that fails the checks is still held for a person", async () => {
    const t = await lead();
    t.sw.s.approval = "off";
    t.model.draft = async () => ({ kind: "ok", draft: { subject: "50% off this week", body: "Hi Mike,\n\nSign up today and get 50% off your first year. " + "We can help. ".repeat(10) + "\n" + MEETING_TOKEN, factIdsUsed: [], questionsAsked: [] }, usage: zero, model: "m", costUsd: 0 });
    const r = await t.draft();
    expect(r.status).toBe("blocked_by_guardrail");
    expect(t.email.sent).toHaveLength(0);
  });

  it("off: hitting the daily email limit holds the draft for a person instead of failing the run", async () => {
    const t = await lead();
    for (let i = 0; i < MAX_EMAILS_PER_DAY; i++) {
      await t.db.query("insert into messages (lead_id, direction, channel, body) values ($1, 'outbound', 'email', 'x')", [t.leadId]);
    }
    t.sw.s.approval = "off";
    const r = await t.draft();
    expect(r.status).toBe("pending_approval");
    expect(t.email.sent).toHaveLength(0);
  });
});

describe("message limit", () => {
  it(`allows at most ${MAX_EMAILS_PER_DAY} emails to one lead in 24 hours`, async () => {
    const t = await lead();
    for (let i = 0; i < MAX_EMAILS_PER_DAY; i++) await t.approve((await t.draft()).draftId);
    const extra = await t.draft();
    await expect(t.approve(extra.draftId)).rejects.toThrow(new RegExp(`Already ${MAX_EMAILS_PER_DAY} emails`));
    expect(t.email.sent).toHaveLength(MAX_EMAILS_PER_DAY);
  });
});
