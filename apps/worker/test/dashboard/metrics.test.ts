import { describe, expect, it } from "vitest";
import { blockReasonKey, dashboardMetrics, dayKeys, summariseSpeed as summarise } from "../../src/dashboard/metrics.ts";
import type { Db } from "../../src/db.ts";
import { migratedDb } from "../helpers.ts";

async function lead(db: Db, id: string, o: { formSecondsBefore?: number; tier?: string; state?: string; draftAfter?: number; sentAfter?: number } = {}) {
  const before = o.formSecondsBefore ?? 2;
  const { rows } = await db.query<{ id: string }>(
    `insert into leads (hubspot_contact_id, source, submitted_at, submission, conversation_state)
     values ($1, 'profit_calculator', now() - make_interval(secs => $2), $3, $4) returning id`,
    [id, before, JSON.stringify({ firstName: "Secret", companyName: "Hidden Co", email: "hidden@example.com" }), o.state ?? "active"],
  );
  const leadId = rows[0]!.id;
  if (o.tier) {
    await db.query("insert into scores (lead_id, fit, intent, tier, reasons, unknown_facts, rules_version, trigger) values ($1, 50, 20, $2, '[]', '{}', 't', 'submission')", [leadId, o.tier]);
  }
  if (o.draftAfter !== undefined) {
    await db.query(
      "insert into agent_actions (lead_id, kind, status, payload, created_at) values ($1, 'draft_reply', 'pending_approval', '{}', (select submitted_at from leads where id = $1) + make_interval(secs => $2))",
      [leadId, o.draftAfter],
    );
  }
  if (o.sentAfter !== undefined) {
    await db.query("update leads set first_response_at = submitted_at + make_interval(secs => $2) where id = $1", [leadId, o.sentAfter]);
  }
  return leadId;
}

describe("dashboard metrics (D-063)", () => {
  it("counts leads per day, tiers and outcomes, with empty days included", async () => {
    const db = await migratedDb();
    await lead(db, "1", { tier: "A", state: "booked" });
    await lead(db, "2", { tier: "C" });
    await lead(db, "3", { state: "handed_off" });
    const m = await dashboardMetrics(db, { budgetUsd: 5, windowDays: 7 });
    expect(m.leads.total).toBe(3);
    expect(m.leads.perDay).toHaveLength(7);
    expect(m.leads.perDay.at(-1)!.count).toBe(3);
    expect(m.leads.perDay.slice(0, 6).every((d) => d.count === 0)).toBe(true);
    expect(m.leads.tiers).toEqual({ A: 1, B: 0, C: 1, no_fit: 0, unscored: 1 });
    expect(m.leads.outcomes).toMatchObject({ active: 1, booked: 1, handed_off: 1 });
  });

  it("uses the latest score for a lead that was scored twice", async () => {
    const db = await migratedDb();
    const id = await lead(db, "1", { tier: "C" });
    await db.query("insert into scores (lead_id, fit, intent, tier, reasons, unknown_facts, rules_version, trigger, created_at) values ($1, 90, 60, 'A', '[]', '{}', 't', 'reply', now() + interval '1 minute')", [id]);
    expect((await dashboardMetrics(db, { budgetUsd: 5 })).leads.tiers).toMatchObject({ A: 1, C: 0 });
  });

  it("times each lead from its form to the first draft and to the first email, leaving out seeded leads", async () => {
    const db = await migratedDb();
    await lead(db, "1", { draftAfter: 4.2, sentAfter: 300 });
    await lead(db, "2", { draftAfter: 6 });
    await lead(db, "3", { formSecondsBefore: 2 * 86_400, draftAfter: 90_000 }); // seeded two days late
    const m = await dashboardMetrics(db, { budgetUsd: 5 });
    expect(m.speed.draftReady).toEqual([4.2, 6]);
    expect(m.speed.sent).toEqual([300]);
    expect(m.speed.excluded).toBe(1);
    expect(m.speed.goalSeconds).toBe(60);
  });

  it("groups block reasons so the same kind of problem counts once per kind", async () => {
    const db = await migratedDb();
    const id = await lead(db, "1");
    for (const e of ['Mentions "crm" without citing an approved fact for it; Contains a link or web address', 'Mentions "api" without citing an approved fact for it', "AGENT_KILL_SWITCH is on"]) {
      await db.query("insert into agent_actions (lead_id, kind, status, payload, error) values ($1, 'draft_reply', 'blocked_by_guardrail', '{}', $2)", [id, e]);
    }
    const m = await dashboardMetrics(db, { budgetUsd: 5 });
    expect(m.drafts.byStatus).toEqual({ blocked_by_guardrail: 3 });
    expect(m.drafts.topBlockReasons[0]).toEqual({ reason: "Mentions … without citing an approved fact for it", count: 2 });
    expect(m.drafts.topBlockReasons.map((r) => r.reason)).toContain("AGENT_KILL_SWITCH is on");
  });

  it("shows the latest run of each eval suite and whether it met its bar", async () => {
    const db = await migratedDb();
    const run = (suite: string, passed: number, details: unknown, ago: string) =>
      db.query(`insert into eval_runs (suite, passed, failed, details, created_at) values ($1, $2, 1, $3, now() - interval '${ago}')`, [suite, passed, JSON.stringify(details)]);
    await run("replies", 6, { summary: { passed: false } }, "2 hours");
    await run("replies", 7, { summary: { passed: true } }, "1 hour");
    await run("tone_calibration", 15, { trusted: false }, "1 hour");
    const m = await dashboardMetrics(db, { budgetUsd: 5 });
    expect(m.evals.map((e) => [e.suite, e.passed, e.ok])).toEqual([["replies", 7, true], ["tone_calibration", 15, false]]);
  });

  it("adds up model spend today, over the window and per lead", async () => {
    const db = await migratedDb();
    const a = await lead(db, "1");
    const b = await lead(db, "2");
    for (const [id, usd] of [[a, 0.004], [a, 0.006], [b, 0.01]] as const) {
      await db.query("insert into agent_actions (lead_id, kind, status, payload, cost_usd) values ($1, 'extract_facts', 'done', '{}', $2)", [id, usd]);
    }
    await db.query("insert into agent_actions (lead_id, kind, status, payload, cost_usd, created_at) values ($1, 'extract_facts', 'done', '{}', 1, now() - interval '40 days')", [a]);
    const m = await dashboardMetrics(db, { budgetUsd: 5 });
    expect(m.cost.todayUsd).toBeCloseTo(0.02, 6);
    expect(m.cost.windowUsd).toBeCloseTo(0.02, 6);
    expect(m.cost.perLeadUsd).toBeCloseTo(0.01, 6);
    expect(m.cost.perDay.at(-1)!.usd).toBeCloseTo(0.02, 6);
    expect(m.cost.budgetUsd).toBe(5);
  });

  it("counts form submissions by outcome", async () => {
    const db = await migratedDb();
    for (const o of ["accepted", "trapped", "too_fast", "too_fast"]) await db.query("insert into form_submissions (ip_hash, outcome) values ('h', $1)", [o]);
    expect((await dashboardMetrics(db, { budgetUsd: 5 })).form).toEqual({ accepted: 1, trapped: 1, too_fast: 2 });
  });

  it("never returns names, companies or emails (the page is public)", async () => {
    const db = await migratedDb();
    await lead(db, "1", { tier: "A", draftAfter: 3 });
    const json = JSON.stringify(await dashboardMetrics(db, { budgetUsd: 5 }));
    for (const secret of ["Secret", "Hidden Co", "hidden@example.com"]) expect(json).not.toContain(secret);
  });

  it("works on an empty database", async () => {
    const m = await dashboardMetrics(await migratedDb(), { budgetUsd: 5 });
    expect(m.leads.total).toBe(0);
    expect(m.cost.perLeadUsd).toBeNull();
    expect(m.evals).toEqual([]);
  });
});

describe("dashboard helpers", () => {
  it("summarise gives the median, the slowest and how many met the goal", () => {
    expect(summarise([])).toEqual({ median: null, max: null, withinGoal: 0 });
    expect(summarise([5, 1, 90])).toEqual({ median: 5, max: 90, withinGoal: 2 });
    expect(summarise([2, 4])).toMatchObject({ median: 3 });
  });
  it("dayKeys lists the days oldest first", () => {
    expect(dayKeys(new Date("2026-12-21T05:00:00Z"), 3)).toEqual(["2026-12-19", "2026-12-20", "2026-12-21"]);
  });
  it("blockReasonKey hides the quoted words and numbers", () => {
    expect(blockReasonKey('Body has 190 words (limit 180)')).toBe("Body has N words");
  });
});
