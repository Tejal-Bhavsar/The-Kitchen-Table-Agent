import { parseProductFacts } from "@kta/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ClassifyAnswer, Classification, ReplyClassifier } from "../../src/conversation/classify.ts";
import { handleInboundReply, type ConversationDeps } from "../../src/conversation/handle-reply.ts";
import type { Db } from "../../src/db.ts";
import type { ReplyAnswer, ReplyModel } from "../../src/reply/draft-reply.ts";
import type { EmailSender, OutgoingEmail } from "../../src/reply/email-sender.ts";
import { approveAndSend, createDraft, type MeetingDeps } from "../../src/reply/lead-reply.ts";
import { MEETING_TOKEN, type OfferedSlot } from "../../src/reply/reply-checks.ts";
import { loadLeadContext } from "../../src/conversation/handle-reply.ts";
import { processLeadEvent } from "../../src/ingest/process-lead.ts";
import { receiveHubSpotWebhook } from "../../src/ingest/receive-webhook.ts";
import { NOW, SECRET, contactCreated, fakeContacts, fakeQueue, migratedDb, signedRequest, submission } from "../helpers.ts";

const productFacts = parseProductFacts(readFileSync(fileURLToPath(new URL("../../../../config/product-facts.yaml", import.meta.url)), "utf8"));
const zero = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const DAY = 24 * 60 * 60 * 1000;
const SLOTS: OfferedSlot[] = [1, 2, 3].map((d) => ({ startMillisUtc: Date.parse("2026-12-22T15:00:00Z") + d * DAY, endMillisUtc: Date.parse("2026-12-22T15:30:00Z") + d * DAY }));

const meetingDraft = (body: string) => ({ subject: "A walkthrough for Example Fence Co", body: `Hi Mike,\n\n${body}\n\nHere are some times:\n${MEETING_TOKEN}`, factIdsUsed: ["platform", "quickbooks"], questionsAsked: [] });
const STANDARD = "Thanks for using the profit calculator. Builder Prime brings CRM, estimating, payments and reporting into one place, and it connects to QuickBooks Online and exports invoices and payments to it.";

function replyModel(body = STANDARD): ReplyModel & { calls: string[] } {
  const calls: string[] = [];
  return { calls, async draft(m): Promise<ReplyAnswer> { calls.push(m); return { kind: "ok", draft: meetingDraft(body), usage: zero, model: "claude-sonnet-5-5", costUsd: 0.007 }; } };
}
function classifier(c: Partial<Classification> & { intent: Classification["intent"] }): ReplyClassifier & { calls: number } {
  const me = { calls: 0, async classify(): Promise<ClassifyAnswer> { me.calls += 1; return { kind: "ok", classification: { chosenOption: "", topics: [], summary: "test", ...c }, usage: zero, model: "claude-haiku-5-5", costUsd: 0.0002 }; } };
  return me;
}
function meetings(over: Partial<MeetingDeps> = {}): MeetingDeps & { booked: number[]; statuses: string[] } {
  const booked: number[] = [];
  const statuses: string[] = [];
  return {
    booked, statuses,
    slots: async () => ({ timezone: "America/New_York", slots: SLOTS }),
    book: async (_c, t) => { booked.push(t); return { start: new Date(t).toISOString(), isOffline: false, calendarEventId: "evt_1" }; },
    setAgentStatus: async (_c, s) => void statuses.push(s),
    ...over,
  };
}
function sender(): EmailSender & { sent: OutgoingEmail[] } {
  const sent: OutgoingEmail[] = [];
  return { sent, async send(e) { sent.push(e); return { id: `em_${sent.length}` }; } };
}

/** A scored lead whose first reply (with three real times) has been approved and sent. */
async function conversation(over: Partial<ConversationDeps> = {}) {
  const db = await migratedDb();
  const q = fakeQueue();
  await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
  const { leadId } = (await processLeadEvent(q.sent[0]!.data, { db, contacts: fakeContacts({ "101": submission("101") }) })) as { leadId: string };
  await db.query(
    "insert into scores (lead_id, fit, intent, tier, reasons, unknown_facts, rules_version, trigger) values ($1, 85, 50, 'A', $2, '{}', 't', 'submission')",
    [leadId, JSON.stringify([{ ruleId: "trade_core", score: "fit", points: 30, text: "Core trade", evidence: [{ kind: "form", ref: "trade" }] }])],
  );
  const m = meetings();
  const email = sender();
  const guardrails = { killSwitchOn: () => false, dailyBudgetUsd: 5 };
  const deps: ConversationDeps = { db, classifier: null, replyModel: replyModel(), productFacts, guardrails, approvalMode: () => "on", send: { sender: email, demoInbox: "me@example.com" }, meetings: m, ...over };
  const first = await createDraft(leadId, await loadLeadContext(db, leadId), { action: "offer_meeting", turn: "first" }, { ...deps, model: deps.replyModel });
  const send = { db, productFacts, guardrails: deps.guardrails, sender: email, demoInbox: "me@example.com", meetings: m };
  await approveAndSend(first.draftId, send, { by: "rep" });
  return { db, leadId, deps, m, email, send, firstDraftId: first.draftId };
}
const stateOf = async (db: Db, leadId: string) => (await db.query<{ conversation_state: string }>("select conversation_state from leads where id = $1", [leadId])).rows[0]!.conversation_state;
const draftStatus = async (db: Db, id: string) => (await db.query<{ status: string }>("select status from agent_actions where id = $1", [id])).rows[0]!.status;

describe("the first reply offers real, numbered times", () => {
  it("puts three open times into the email in the rep's time zone", async () => {
    const { email } = await conversation();
    expect(email.sent[0]!.text).toMatch(/1\. Wednesday, December 23 at 10:00 AM EST\n2\. Thursday, December 24 at 10:00 AM EST\n3\. Friday, December 25 at 10:00 AM EST\nReply with the number/);
  });
});

describe("handleInboundReply (D-051, D-052)", () => {
  it("books the chosen time once the confirmation is approved, and marks the lead booked", async () => {
    const c = classifier({ intent: "pick_time", chosenOption: "2" });
    const { db, leadId, deps, m, email, send } = await conversation({ classifier: c });
    const out = await handleInboundReply(leadId, "2 works for me", deps);
    expect(out.decision).toEqual({ kind: "book", slotIndex: 1 });
    expect(m.booked).toEqual([]); // nothing booked until a person approves

    await approveAndSend(out.draftId!, send, { by: "rep" });
    expect(m.booked).toEqual([SLOTS[1]!.startMillisUtc]);
    expect(await stateOf(db, leadId)).toBe("booked");
    expect(m.statuses).toEqual(["active", "booked"]);
    expect(email.sent.at(-1)!.text).toMatch(/Thursday, December 24 at 10:00 AM EST is booked for a 20-minute walkthrough/);

    await approveAndSend(out.draftId!, send, { by: "rep" });
    expect(m.booked).toHaveLength(1); // approving twice books once
  });

  it("sends nothing when the chosen time has gone", async () => {
    const { leadId, deps, email, send } = await conversation({ classifier: classifier({ intent: "pick_time", chosenOption: "1" }) });
    const out = await handleInboundReply(leadId, "Option 1 please", deps);
    const before = email.sent.length;
    await expect(approveAndSend(out.draftId!, { ...send, meetings: meetings({ book: async () => { throw new Error("That time is no longer open"); } }) }, { by: "rep" })).rejects.toThrow(/Not booked, so not sent.*offer new times/);
    expect(email.sent).toHaveLength(before);
  });

  it("keeps the same draft approvable when HubSpot rejects the contact's email (what-broke 2026-12-21)", async () => {
    const { leadId, deps, email, send, m } = await conversation({ classifier: classifier({ intent: "pick_time", chosenOption: "1" }) });
    const out = await handleInboundReply(leadId, "Option 1 please", deps);
    const before = email.sent.length;
    const badEmail = meetings({ book: async () => { throw new Error("HubSpot 400 (VALIDATION_ERROR): The provided email, `dana@example.com` was invalid."); } });
    await expect(approveAndSend(out.draftId!, { ...send, meetings: badEmail }, { by: "rep" })).rejects.toThrow(/fix it on the contact in HubSpot, then approve this draft again/);
    expect(email.sent).toHaveLength(before);

    // After the email is fixed in HubSpot, approving the same draft books once and sends.
    await approveAndSend(out.draftId!, send, { by: "rep" });
    expect(m.booked).toHaveLength(1);
    expect(email.sent).toHaveLength(before + 1);
  });

  it("stops on STOP without calling any model, withdraws drafts, and never sends again", async () => {
    const c = classifier({ intent: "pick_time", chosenOption: "1" });
    const { db, leadId, deps, m, send } = await conversation({ classifier: c });
    const pending = await handleInboundReply(leadId, "Does it work with QuickBooks?", { ...deps, classifier: classifier({ intent: "product_question", topics: ["quickbooks"] }) });
    const out = await handleInboundReply(leadId, "STOP", deps);
    expect(out.decision.kind).toBe("unsubscribe");
    expect(c.calls).toBe(0);
    expect(await stateOf(db, leadId)).toBe("unsubscribed");
    expect(await draftStatus(db, pending.draftId!)).toBe("rejected");
    expect(m.statuses).toContain("unsubscribed");
    await expect(approveAndSend(pending.draftId!, send, { by: "rep" })).rejects.toThrow();
  });

  it("hands off when the rules see it, even if the model says otherwise", async () => {
    const { db, leadId, deps, m } = await conversation({ classifier: classifier({ intent: "pick_time", chosenOption: "1" }) });
    const out = await handleInboundReply(leadId, "Fine, option 1. But this is spam and my lawyer will hear about it.", deps);
    expect(out.decision).toEqual({ kind: "handoff", reason: "Mentions legal matters" });
    expect(out.draftId).toBeUndefined();
    expect(await stateOf(db, leadId)).toBe("handed_off");
    expect(m.statuses).toEqual(["active", "handed_off"]);
    const esc = await db.query<{ n: number }>("select count(*)::int n from agent_actions where kind = 'escalate'");
    expect(esc.rows[0]!.n).toBe(1);
  });

  it("hands off when the model sees it, even if the rules missed it", async () => {
    const { db, leadId, deps } = await conversation({ classifier: classifier({ intent: "wants_human" }) });
    expect((await handleInboundReply(leadId, "I'd prefer to sort this out with somebody from your team directly.", deps)).decision.kind).toBe("handoff");
    expect(await stateOf(db, leadId)).toBe("handed_off");
  });

  it("stays out after a handoff: later replies go to a person, nothing is drafted", async () => {
    const { leadId, deps } = await conversation({ classifier: classifier({ intent: "angry" }) });
    await handleInboundReply(leadId, "This is ridiculous.", deps);
    const later = await handleInboundReply(leadId, "OK, how much is it?", { ...deps, classifier: classifier({ intent: "pricing_question" }) });
    expect(later.decision.kind).toBe("needs_person");
    expect(later.draftId).toBeUndefined();
  });

  it("answers a pricing question without a price, offering new real times", async () => {
    const model = replyModel("A member of our team goes through plans and options on the call, so the answer fits how Example Fence Co works. Builder Prime brings CRM, estimating and reporting into one place, and it connects to QuickBooks Online.");
    const { db, leadId, deps } = await conversation({ classifier: classifier({ intent: "pricing_question" }), replyModel: model });
    const out = await handleInboundReply(leadId, "What does it cost per month?", deps);
    expect(out.decision.kind).toBe("deflect_pricing");
    expect(out.draftStatus).toBe("pending_approval");
    expect(model.calls.at(-1)).toContain("<contact_reply>\nWhat does it cost per month?\n</contact_reply>");
    const p = (await db.query<{ payload: { offeredSlots: unknown[]; inReplyTo: string } }>("select payload from agent_actions where id = $1", [out.draftId])).rows[0]!.payload;
    expect(p.offeredSlots).toHaveLength(3);
    expect(p.inReplyTo).toBe(out.messageId);
  });

  it("answers a product question from approved facts", async () => {
    const { leadId, deps } = await conversation({ classifier: classifier({ intent: "product_question", topics: ["quickbooks"] }) });
    const out = await handleInboundReply(leadId, "Does it work with QuickBooks?", deps);
    expect(out.decision).toEqual({ kind: "answer_question", topics: ["quickbooks"] });
    expect(out.draftStatus).toBe("pending_approval");
  });

  it("closes politely for a non-contractor", async () => {
    const { db, leadId, deps } = await conversation({ classifier: classifier({ intent: "not_a_contractor" }) });
    expect((await handleInboundReply(leadId, "Sorry, I'm a homeowner looking for a fence.", deps)).decision.kind).toBe("close_not_contractor");
    expect(await stateOf(db, leadId)).toBe("closed");
  });

  it("with the kill switch on: no model call, a person decides (STOP still works)", async () => {
    const c = classifier({ intent: "pick_time", chosenOption: "1" });
    const { db, leadId, deps: on } = await conversation({ classifier: c });
    const deps = { ...on, guardrails: { killSwitchOn: () => true, dailyBudgetUsd: 5 } };
    expect((await handleInboundReply(leadId, "1 works", deps)).decision.kind).toBe("needs_person");
    expect(c.calls).toBe(0);
    expect((await handleInboundReply(leadId, "unsubscribe", deps)).decision.kind).toBe("unsubscribe");
    expect(await stateOf(db, leadId)).toBe("unsubscribed");
  });

  it("never stores a card number, and hands the reply to a person", async () => {
    const { db, leadId, deps } = await conversation({ classifier: classifier({ intent: "pick_time", chosenOption: "3" }) });
    const out = await handleInboundReply(leadId, "Here's my card 4111 1111 1111 1111, charge me and book Friday", deps);
    expect(out.decision.kind).toBe("handoff");
    const stored = await db.query<{ body: string }>("select body from messages where direction = 'inbound'");
    expect(stored.rows[0]!.body).toBe("Here's my card [card number removed], charge me and book Friday");
    expect(JSON.stringify((await db.query("select payload from agent_actions")).rows)).not.toContain("4111");
  });

  it("withdraws an older unsent draft when a newer reply arrives", async () => {
    const { db, leadId, deps } = await conversation({ classifier: classifier({ intent: "pricing_question" }) });
    const first = await handleInboundReply(leadId, "How much is it?", deps);
    const second = await handleInboundReply(leadId, "Also, what about QuickBooks?", { ...deps, classifier: classifier({ intent: "product_question", topics: ["quickbooks"] }) });
    expect(await draftStatus(db, first.draftId!)).toBe("rejected");
    expect(await draftStatus(db, second.draftId!)).toBe("pending_approval");
  });

  it("marks the contact as talking in HubSpot when the first email is sent", async () => {
    const { m } = await conversation();
    expect(m.statuses).toEqual(["active"]);
  });

  it("processes the same reply once when it is submitted twice in a row", async () => {
    const c = classifier({ intent: "pricing_question" });
    const { db, leadId, deps } = await conversation({ classifier: c });
    const a = await handleInboundReply(leadId, "How much is it?", deps);
    const b = await handleInboundReply(leadId, "How much is it?", deps);
    expect(b).toMatchObject({ duplicate: true, messageId: a.messageId });
    expect(c.calls).toBe(1);
    expect(await draftStatus(db, a.draftId!)).toBe("pending_approval");
    const n = await db.query<{ n: number }>("select count(*)::int n from messages where direction = 'inbound'");
    expect(n.rows[0]!.n).toBe(1);
  });

  it("records why real times could not be offered, instead of failing silently", async () => {
    const broken = meetings({ slots: async () => { throw new Error("hubspot-fields.yaml not found"); } });
    const { db, leadId, deps } = await conversation({ classifier: classifier({ intent: "pick_time" }) });
    const out = await handleInboundReply(leadId, "Can we set up a call?", { ...deps, meetings: broken });
    const p = (await db.query<{ payload: { slotsProblem?: string; offeredSlots?: unknown[] } }>("select payload from agent_actions where id = $1", [out.draftId])).rows[0]!.payload;
    expect(p.offeredSlots).toBeUndefined();
    expect(p.slotsProblem).toBe("Could not fetch open times: hubspot-fields.yaml not found");
  });

  it("stores every inbound reply, in order", async () => {
    const { db, leadId, deps } = await conversation({ classifier: classifier({ intent: "other" }) });
    await handleInboundReply(leadId, "Thanks!", deps);
    const rows = await db.query<{ direction: string }>("select direction from messages where lead_id = $1 order by occurred_at", [leadId]);
    expect(rows.rows.map((r) => r.direction)).toEqual(["outbound", "inbound"]);
  });
});
