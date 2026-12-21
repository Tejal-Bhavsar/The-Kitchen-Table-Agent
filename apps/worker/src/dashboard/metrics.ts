import type { Db } from "../db.ts";

/**
 * Every number on the dashboard (step 10, D-063), from one tested place.
 * Counts and timings only: no names, companies or emails, so the page can be
 * public. Lead details stay in the password-protected inbox.
 */

export interface DashboardMetrics {
  generatedAt: string;
  windowDays: number;
  leads: {
    total: number;
    perDay: Array<{ day: string; count: number }>;
    tiers: Record<"A" | "B" | "C" | "no_fit" | "unscored", number>;
    outcomes: Record<"active" | "booked" | "handed_off" | "unsubscribed" | "closed", number>;
  };
  speed: {
    /** Seconds from the form to a draft ready for a person, per lead (oldest first). */
    draftReady: number[];
    /** Seconds from the form to the email being sent, including the person's approval. */
    sent: number[];
    /** Leads left out because their form time is more than an hour before the lead was created (seeded or replayed). */
    excluded: number;
    goalSeconds: number;
  };
  drafts: {
    byStatus: Record<string, number>;
    topBlockReasons: Array<{ reason: string; count: number }>;
  };
  evals: Array<{ suite: string; passed: number; failed: number; ok: boolean | null; at: string; version: string | null }>;
  form: Record<string, number>;
  cost: {
    todayUsd: number;
    windowUsd: number;
    perLeadUsd: number | null;
    perDay: Array<{ day: string; usd: number }>;
    budgetUsd: number;
  };
}

export const SPEED_GOAL_SECONDS = 60;

/** Day keys for the last `days` days in UTC, oldest first, so empty days still show. */
export function dayKeys(now: Date, days: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) out.push(new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10));
  return out;
}

/** "Mentions \"crm\" without citing…" and "Mentions \"api\" without…" are one reason. */
export function blockReasonKey(problem: string): string {
  return problem.replace(/"[^"]*"/g, "…").replace(/\([^)]*\)/g, "").replace(/\d+/g, "N").replace(/\s+/g, " ").trim();
}

/** Median and the slowest, for the speed tiles. */
export function summariseSpeed(values: number[]): { median: number | null; max: number | null; withinGoal: number } {
  if (!values.length) return { median: null, max: null, withinGoal: 0 };
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  const median = s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
  return { median, max: s.at(-1)!, withinGoal: s.filter((v) => v <= SPEED_GOAL_SECONDS).length };
}

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

export async function dashboardMetrics(db: Db, opts: { now?: Date; windowDays?: number; budgetUsd: number }): Promise<DashboardMetrics> {
  const now = opts.now ?? new Date();
  const windowDays = opts.windowDays ?? 14;
  const since = new Date(now.getTime() - windowDays * 86_400_000).toISOString();
  const days = dayKeys(now, windowDays);

  const perDayRows = await db.query<{ day: string; n: number }>(
    "select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*)::int n from leads where created_at >= $1 group by 1",
    [since],
  );
  const perDay = new Map(perDayRows.rows.map((r) => [r.day, r.n]));

  const total = (await db.query<{ n: number }>("select count(*)::int n from leads where created_at >= $1", [since])).rows[0]?.n ?? 0;

  const tierRows = await db.query<{ tier: string | null; n: number }>(
    `select s.tier, count(*)::int n from leads l
       left join lateral (select tier from scores where lead_id = l.id order by created_at desc limit 1) s on true
      where l.created_at >= $1 group by 1`,
    [since],
  );
  const tiers: DashboardMetrics["leads"]["tiers"] = { A: 0, B: 0, C: 0, no_fit: 0, unscored: 0 };
  for (const r of tierRows.rows) tiers[(r.tier ?? "unscored") as keyof typeof tiers] += r.n;

  const outcomeRows = await db.query<{ state: string; n: number }>(
    "select conversation_state as state, count(*)::int n from leads where created_at >= $1 group by 1",
    [since],
  );
  const outcomes: DashboardMetrics["leads"]["outcomes"] = { active: 0, booked: 0, handed_off: 0, unsubscribed: 0, closed: 0 };
  for (const r of outcomeRows.rows) if (r.state in outcomes) outcomes[r.state as keyof typeof outcomes] = r.n;

  // Speed: from the contractor's form to the first draft, and to the first email sent.
  const speedRows = await db.query<{ draft_s: string | null; sent_s: string | null; seeded: boolean }>(
    `select extract(epoch from (d.first_draft - l.submitted_at)) as draft_s,
            extract(epoch from (l.first_response_at - l.submitted_at)) as sent_s,
            (l.created_at - l.submitted_at) > interval '1 hour' as seeded
       from leads l
       left join lateral (select min(created_at) first_draft from agent_actions where lead_id = l.id and kind = 'draft_reply') d on true
      where l.created_at >= $1
      order by l.created_at`,
    [since],
  );
  const kept = speedRows.rows.filter((r) => !r.seeded);
  const draftReady = kept.filter((r) => r.draft_s !== null && num(r.draft_s) >= 0).map((r) => Math.round(num(r.draft_s) * 10) / 10);
  const sent = kept.filter((r) => r.sent_s !== null && num(r.sent_s) >= 0).map((r) => Math.round(num(r.sent_s)));

  const statusRows = await db.query<{ status: string; n: number }>(
    "select status, count(*)::int n from agent_actions where kind = 'draft_reply' and created_at >= $1 group by 1",
    [since],
  );
  const byStatus = Object.fromEntries(statusRows.rows.map((r) => [r.status, r.n]));

  // Why drafts were blocked by the checks. Guardrail stops (kill switch, budget) are grouped too.
  const blocked = await db.query<{ error: string | null }>(
    "select error from agent_actions where kind = 'draft_reply' and status = 'blocked_by_guardrail' and created_at >= $1",
    [since],
  );
  const reasons = new Map<string, number>();
  for (const r of blocked.rows) {
    for (const p of (r.error ?? "No reason recorded").split("; ")) {
      const k = blockReasonKey(p);
      if (k) reasons.set(k, (reasons.get(k) ?? 0) + 1);
    }
  }
  const topBlockReasons = [...reasons.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([reason, count]) => ({ reason, count }));

  // The latest run of each eval suite, and whether it met its bar.
  const evalRows = await db.query<{ suite: string; passed: number; failed: number; details: { summary?: { passed?: boolean }; trusted?: boolean }; created_at: Date | string; prompt_version: string | null }>(
    "select distinct on (suite) suite, passed, failed, details, created_at, prompt_version from eval_runs order by suite, created_at desc",
  );
  const evals = evalRows.rows.map((r) => {
    const d = r.details ?? {};
    const ok = typeof d.summary?.passed === "boolean" ? d.summary.passed : typeof d.trusted === "boolean" ? d.trusted : null;
    return { suite: r.suite, passed: r.passed, failed: r.failed, ok, at: new Date(r.created_at).toISOString(), version: r.prompt_version };
  });

  const formRows = await db.query<{ outcome: string; n: number }>(
    "select outcome, count(*)::int n from form_submissions where created_at >= $1 group by 1",
    [since],
  );
  const form = Object.fromEntries(formRows.rows.map((r) => [r.outcome, r.n]));

  const costDay = await db.query<{ day: string; usd: string }>(
    "select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day, coalesce(sum(cost_usd), 0)::text usd from agent_actions where created_at >= $1 and cost_usd is not null group by 1",
    [since],
  );
  const costByDay = new Map(costDay.rows.map((r) => [r.day, num(r.usd)]));
  const today = (await db.query<{ usd: string }>(
    "select coalesce(sum(cost_usd), 0)::text usd from agent_actions where created_at >= $1",
    [`${now.toISOString().slice(0, 10)}T00:00:00Z`],
  )).rows[0]?.usd;
  const windowUsd = [...costByDay.values()].reduce((a, b) => a + b, 0);
  const paidLeads = (await db.query<{ n: number }>(
    "select count(distinct lead_id)::int n from agent_actions where created_at >= $1 and cost_usd > 0",
    [since],
  )).rows[0]?.n ?? 0;

  const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
  return {
    generatedAt: now.toISOString(),
    windowDays,
    leads: { total, perDay: days.map((day) => ({ day, count: perDay.get(day) ?? 0 })), tiers, outcomes },
    speed: { draftReady, sent, excluded: speedRows.rows.length - kept.length, goalSeconds: SPEED_GOAL_SECONDS },
    drafts: { byStatus, topBlockReasons },
    evals,
    form,
    cost: {
      todayUsd: round6(num(today)),
      windowUsd: round6(windowUsd),
      perLeadUsd: paidLeads ? round6(windowUsd / paidLeads) : null,
      perDay: days.map((day) => ({ day, usd: round6(costByDay.get(day) ?? 0) })),
      budgetUsd: opts.budgetUsd,
    },
  };
}
