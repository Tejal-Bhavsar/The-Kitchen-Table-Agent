import type { LeadSubmission, ScoreResult } from "@kta/core";
import { describe, expect, it } from "vitest";
import { alertRepForLead, buildRepAlert, oneLine, readableTime, type AlertDeps } from "../../src/alert/rep-alert.ts";
import type { EmailSender, OutgoingEmail } from "../../src/reply/email-sender.ts";
import { processLeadEvent } from "../../src/ingest/process-lead.ts";
import { receiveHubSpotWebhook } from "../../src/ingest/receive-webhook.ts";
import { NOW, SECRET, contactCreated, fakeContacts, fakeQueue, migratedDb, signedRequest, submission } from "../helpers.ts";

const scoreA: ScoreResult = {
  fit: 85, intent: 50, tier: "A", rulesVersion: "2026-12-19.1", unknownFacts: ["locationCount", "isFranchise"],
  reasons: [
    { ruleId: "crews_mid", score: "fit", points: 25, text: "4 to 10 crews", evidence: [{ kind: "website", ref: "https://example-fence.test/", quote: "Our six install crews" }] },
    { ruleId: "trade_core", score: "fit", points: 30, text: "Core trade for Builder Prime", evidence: [{ kind: "form", ref: "trade" }] },
    { ruleId: "demo", score: "intent", points: 30, text: "Asked for a demo", evidence: [{ kind: "form", ref: "source" }] },
  ],
};
const sub = submission("101") as unknown as LeadSubmission;

function fakeSender(fail = false): EmailSender & { sent: OutgoingEmail[] } {
  const sent: OutgoingEmail[] = [];
  return { sent, async send(e) { if (fail) throw new Error("provider down"); sent.push(e); return { id: `em_${sent.length}` }; } };
}

async function setup(over: Partial<AlertDeps> = {}, sender = fakeSender()) {
  const db = await migratedDb();
  const q = fakeQueue();
  await receiveHubSpotWebhook(signedRequest([contactCreated(101)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
  const created = (await processLeadEvent(q.sent[0]!.data, { db, contacts: fakeContacts({ "101": sub }) })) as { leadId: string };
  const deps: AlertDeps = { db, guardrails: { killSwitchOn: () => false }, send: { sender, demoInbox: "me@example.com" }, baseUrl: "https://kta.example.test/", ...over };
  const rows = async () => (await db.query<{ status: string; error: string | null }>("select status, error from agent_actions where kind = 'rep_alert' order by created_at")).rows;
  return { db, leadId: created.leadId, deps, sender, rows };
}

describe("buildRepAlert: written by code from the score (D-068)", () => {
  const email = buildRepAlert({ leadId: "L1", submission: sub, score: scoreA, to: "me@example.com", baseUrl: "https://kta.example.test/", portalId: "4242" });

  it("names the lead, the score and every reason with its source, biggest first", () => {
    expect(email.subject).toBe("Tier A lead: Example Fence Co (fit 85, intent 50)");
    expect(email.text).toContain("Mike at Example Fence Co");
    expect(email.text.indexOf("+30 fit: Core trade")).toBeLessThan(email.text.indexOf("+25 fit: 4 to 10 crews"));
    expect(email.text).toContain(`from https://example-fence.test/: "Our six install crews"`);
  });

  it("reads like a person wrote it: plain sources and a clock time, not field names (preview, 2026-12-21)", () => {
    expect(email.text).toContain("from the form");
    expect(email.text).not.toMatch(/from form |from calculator |monthlyLossUsd|T\d{2}:\d{2}/);
    expect(email.text).toContain("Came in: Dec 19, 2026, 9:14 PM EST, from the profit calculator");
    expect(readableTime("2026-12-20T02:14:00Z", "America/Chicago")).toBe("Dec 19, 2026, 8:14 PM CST");
    expect(readableTime("not a date")).toBe("not a date");
  });

  it("lists what is still unknown, to ask on the call, and links the inbox and HubSpot", () => {
    expect(email.text).toContain("- Number of locations");
    expect(email.text).toContain("- Franchise or not");
    expect(email.text).toContain("https://kta.example.test/inbox");
    expect(email.text).toContain("https://app.hubspot.com/contacts/4242/record/0-1/101");
  });

  it("goes to the given inbox with one idempotency key per lead", () => {
    expect(email.to).toBe("me@example.com");
    expect(email.idempotencyKey).toBe("rep-alert-L1");
  });

  it("keeps untrusted form text on one short line in the subject", () => {
    const evil = { ...sub, companyName: "Acme\r\nBcc: everyone@example.com\n" + "x".repeat(200) } as LeadSubmission;
    const e = buildRepAlert({ leadId: "L1", submission: evil, score: scoreA, to: "me@example.com" });
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.subject.length).toBeLessThan(130);
    expect(oneLine("a\u0000b\tc   d")).toBe("a b c d");
  });

  it("does not build a HubSpot link from a non-numeric id", () => {
    const e = buildRepAlert({ leadId: "L1", submission: sub, score: scoreA, to: "me@example.com", portalId: "42/../x" });
    expect(e.text).not.toContain("app.hubspot.com");
    expect(e.text).toContain("HubSpot contact id: 101");
  });
});

describe("alertRepForLead", () => {
  it("emails a rep once for a Tier A lead and records it", async () => {
    const { leadId, deps, sender, rows } = await setup();
    expect(await alertRepForLead(leadId, sub, scoreA, deps)).toEqual({ status: "sent", emailId: "em_1" });
    expect(await alertRepForLead(leadId, sub, scoreA, deps)).toEqual({ status: "already_sent" });
    expect(sender.sent).toHaveLength(1);
    expect(await rows()).toEqual([{ status: "done", error: null }]);
  });

  it.each(["B", "C", "no_fit"] as const)("does nothing for tier %s", async (tier) => {
    const { leadId, deps, sender, rows } = await setup();
    expect(await alertRepForLead(leadId, sub, { ...scoreA, tier }, deps)).toEqual({ status: "not_tier_a" });
    expect(sender.sent).toHaveLength(0);
    expect(await rows()).toEqual([]);
  });

  it("respects the kill switch", async () => {
    const { leadId, deps, sender, rows } = await setup({ guardrails: { killSwitchOn: () => true } });
    expect(await alertRepForLead(leadId, sub, scoreA, deps)).toMatchObject({ status: "blocked_by_guardrail" });
    expect(sender.sent).toHaveLength(0);
    expect(await rows()).toEqual([{ status: "blocked_by_guardrail", error: "AGENT_KILL_SWITCH is on" }]);
  });

  it("logs why when sending is not configured", async () => {
    const { db, leadId, rows } = await setup();
    expect(await alertRepForLead(leadId, sub, scoreA, { db, guardrails: { killSwitchOn: () => false } })).toMatchObject({ status: "failed" });
    expect((await rows())[0]!.error).toContain("not configured");
  });

  it("a failed send is logged, does not throw, and can be retried with the same key", async () => {
    const down = fakeSender(true);
    const { leadId, deps, rows } = await setup({}, down);
    expect(await alertRepForLead(leadId, sub, scoreA, deps)).toEqual({ status: "failed", reason: "provider down" });
    expect(await rows()).toEqual([{ status: "failed", error: "provider down" }]);
    const up = fakeSender();
    expect(await alertRepForLead(leadId, sub, scoreA, { ...deps, send: { sender: up, demoInbox: "me@example.com" } })).toMatchObject({ status: "sent" });
    expect(up.sent[0]!.idempotencyKey).toBe(`rep-alert-${leadId}`);
  });

  it("the database allows only one done alert per lead", async () => {
    const { db, leadId } = await setup();
    const insert = () => db.query("insert into agent_actions (lead_id, kind, status, payload) values ($1, 'rep_alert', 'done', '{}')", [leadId]);
    await insert();
    await expect(insert()).rejects.toThrow();
  });
});
