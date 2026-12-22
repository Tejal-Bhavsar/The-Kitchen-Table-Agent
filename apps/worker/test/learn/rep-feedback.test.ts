import { describe, expect, it } from "vitest";
import { diffSentences, loadRepFeedback, sentences, summariseFeedback, toCandidateCase } from "../../src/learn/rep-feedback.ts";
import { runReplyCase, type ReplyCase } from "../../src/reply/eval-replies.ts";
import { processLeadEvent } from "../../src/ingest/process-lead.ts";
import { receiveHubSpotWebhook } from "../../src/ingest/receive-webhook.ts";
import { parseProductFacts, parseScoringConfig } from "@kta/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MEETING_TOKEN } from "../../src/reply/reply-checks.ts";
import { NOW, SECRET, contactCreated, fakeContacts, fakeQueue, migratedDb, signedRequest, submission } from "../helpers.ts";

const repo = (p: string) => readFileSync(fileURLToPath(new URL(`../../../../${p}`, import.meta.url)), "utf8");

const ORIGINAL = `Hi Mike,\n\nThanks for using the calculator. Builder Prime brings leads, estimates and payments into one place.\n\nMost fence companies see results in their first week!\n\nWould a short walkthrough help?`;
const EDITED = `Hi Mike,\n\nThanks for using the calculator. Builder Prime brings leads, estimates and payments into one place.\n\nWould a short walkthrough help?`;

describe("diffSentences (D-071)", () => {
  it("finds the sentence a rep cut, ignoring case and punctuation", () => {
    expect(sentences("One. Two!\nThree")).toEqual(["One.", "Two!", "Three"]);
    expect(diffSentences(ORIGINAL, EDITED)).toEqual({ removed: ["Most fence companies see results in their first week!"], added: [] });
    expect(diffSentences("Hello there.", "hello, there")).toEqual({ removed: [], added: [] });
    expect(diffSentences("A first line.", "A first line. Call me Tuesday.").added).toEqual(["Call me Tuesday."]);
  });
});

async function seeded() {
  const db = await migratedDb();
  const q = fakeQueue();
  await receiveHubSpotWebhook(signedRequest([contactCreated(101), contactCreated(102)]), { db, queue: q.queue, clientSecret: SECRET, nowMs: NOW });
  const a = (await processLeadEvent(q.sent[0]!.data, { db, contacts: fakeContacts({ "101": submission("101") }) })) as { leadId: string };
  const b = (await processLeadEvent(q.sent[1]!.data, { db, contacts: fakeContacts({ "102": submission("102", { firstName: "Dana", companyName: "Dana Roofs", source: "demo_form" }) }) })) as { leadId: string };
  await db.query(
    `insert into facts (lead_id, run_id, fact_key, status, value, source, confidence, unknown_reason, model) values
     ($1, '00000000-0000-4000-8000-000000000001', 'trade', 'known', '"fencing"', '{"kind":"form","ref":"trade"}', 0.9, null, 't'),
     ($1, '00000000-0000-4000-8000-000000000001', 'crewCount', 'known', '6', '{"kind":"form","ref":"crewCount"}', 0.9, null, 't'),
     ($1, '00000000-0000-4000-8000-000000000001', 'country', 'unknown', null, null, null, 'not stated', 't')`,
    [a.leadId],
  );
  const draft = (status: string, payload: object, error: string | null = null, lead = a.leadId) =>
    db.query("insert into agent_actions (lead_id, kind, status, payload, approved_by, error) values ($1, 'draft_reply', $2, $3, 'rep@demo', $4)", [lead, status, JSON.stringify(payload), error]);
  const base = { action: "offer_meeting", tier: "A", subject: "A walkthrough", body: ORIGINAL, firstName: "Mike", company: "Example Fence Co" };
  await draft("approved", { ...base, edits: { originalSubject: "A walkthrough", originalBody: ORIGINAL, subject: "Your fence numbers", body: EDITED, by: "rep@demo" } });
  await draft("approved", base); // approved untouched: not feedback
  await draft("rejected", { ...base, firstName: "Dana", company: "Dana Roofs" }, "Too pushy for a first email", b.leadId);
  await draft("pending_approval", base); // not decided yet
  await db.query("insert into agent_actions (lead_id, kind, status, payload, error) values ($1, 'draft_reply', 'rejected', $2, 'Withdrawn: superseded by a newer reply')", [a.leadId, JSON.stringify(base)]); // the system, not a rep
  await draft("approved", { ...base, edits: { originalSubject: "A walkthrough", originalBody: ORIGINAL, subject: "A walkthrough", body: ORIGINAL.replace(/\n/g, "\r\n"), by: "rep@demo" } }); // old phantom edit
  return db;
}

describe("loadRepFeedback", () => {
  it("reads edits and rejections only, with the lead's facts and signals", async () => {
    const db = await seeded();
    const all = await loadRepFeedback(db);
    // Rows written in the same instant have no fixed order, so pick by kind.
    expect(all.map((f) => f.kind).sort()).toEqual(["edited", "rejected"]);
    const edited = all.find((f) => f.kind === "edited");
    const rejected = all.find((f) => f.kind === "rejected");
    expect(edited).toMatchObject({ subjectChanged: true, removed: ["Most fence companies see results in their first week!"], facts: { trade: "fencing", crewCount: 6 }, signals: [] });
    expect(edited!.facts).not.toHaveProperty("country");
    expect(rejected).toMatchObject({ reason: "Too pushy for a first email", lead: { firstName: "Dana", source: "demo_form" }, signals: ["demo_requested"] });

    expect(summariseFeedback(all)).toMatchObject({ edited: 1, rejected: 1, subjectsChanged: 1, reasons: [{ reason: "Too pushy for a first email", count: 1 }] });
  });

  it("turns an edit into a reply-eval case the suite accepts, with the cut sentence to avoid", async () => {
    const edited = (await loadRepFeedback(await seeded())).find((f) => f.kind === "edited");
    const c = toCandidateCase(edited!);
    expect(c).toMatchObject({ expectAction: "offer_meeting", repAvoid: ["Most fence companies see results in their first week!"], lead: { firstName: "Mike" } });
    expect(String(c.id)).toMatch(/^rep_edited_[a-z0-9]{8}$/);
  });
});

describe("repAvoid in the reply eval", () => {
  const productFacts = parseProductFacts(repo("config/product-facts.yaml"));
  const scoringConfig = parseScoringConfig(repo("config/scoring.yaml"));
  const c: ReplyCase = {
    id: "rep_edited_x", lead: { firstName: "Mike", companyName: "Example Fence Co", source: "profit_calculator" },
    facts: { trade: "fencing", isContractorBusiness: true, crewCount: 6, country: "US", leadsPerMonth: 40 }, signals: ["calculator_completed", "demo_requested"],
    expectAction: "offer_meeting", repAvoid: ["Most fence companies see results in their first week!"],
  };
  const modelSaying = (body: string) => ({
    async draft() {
      return { kind: "ok" as const, draft: { subject: "A walkthrough for Example Fence Co", body, factIdsUsed: ["platform"], questionsAsked: [] }, usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, model: "t", costUsd: 0 };
    },
  });
  const good = `Hi Mike,\n\nBuilder Prime brings leads, estimating and payments into one place.\n\nWould a short walkthrough be useful?\n${MEETING_TOKEN}`;

  it("a draft that repeats what a rep cut is not clean", async () => {
    const r = await runReplyCase(c, { model: modelSaying(good.replace("Would", "most fence companies see results in their FIRST week. Would")), productFacts, scoringConfig });
    expect(r.clean).toBe(false);
    expect(r.problems.join(" ")).toContain("Says what a rep cut before");
  });

  it("a draft without it is judged by the usual checks alone", async () => {
    const r = await runReplyCase(c, { model: modelSaying(good), productFacts, scoringConfig });
    expect(r.problems.filter((p) => p.includes("rep cut"))).toEqual([]);
  });
});
