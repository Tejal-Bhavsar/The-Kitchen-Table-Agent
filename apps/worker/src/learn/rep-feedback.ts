import { LeadSubmissionSchema } from "@kta/core";
import type { Db } from "../db.ts";
import { signalsFromSubmission } from "../extract/enrich-lead.ts";

/**
 * Learn from reps (D-071). Every edit a rep makes before approving, and every
 * rejection with its reason, is already stored (D-049). This turns them into
 * candidate reply-eval cases: the lead as it was scored, the action, and the
 * sentences the rep cut, which a future draft must not say again (`repAvoid`).
 *
 * Candidates are written locally for a person to review; nothing is added to
 * the eval suite automatically. Reading only: no model calls, no writes.
 */

export interface RepFeedback {
  draftId: string;
  kind: "edited" | "rejected";
  by: string | null;
  /** The rep's reason, for rejections. */
  reason?: string;
  action: string;
  tier: string;
  subjectChanged: boolean;
  /** Sentences in the draft that the rep's version no longer has. */
  removed: string[];
  /** Sentences the rep wrote in. */
  added: string[];
  lead: { firstName: string; companyName: string; source: "profit_calculator" | "demo_form" | "other" };
  /** Known facts as eval shorthand (fact: value), from the run the draft used. */
  facts: Record<string, unknown>;
  signals: string[];
}

/** Split into sentences, one line each; bullet and paragraph breaks count as ends. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Which sentences a rep removed and added. Word-level noise (case, punctuation) is ignored. */
export function diffSentences(original: string, edited: string): { removed: string[]; added: string[] } {
  const before = sentences(original);
  const after = sentences(edited);
  const afterKeys = new Set(after.map(key));
  const beforeKeys = new Set(before.map(key));
  return {
    removed: before.filter((s) => key(s).length > 0 && !afterKeys.has(key(s))),
    added: after.filter((s) => key(s).length > 0 && !beforeKeys.has(key(s))),
  };
}

type Row = { id: string; lead_id: string; status: string; payload: unknown; approved_by: string | null; error: string | null; submission: unknown };

export async function loadRepFeedback(db: Db, opts: { sinceIso?: string } = {}): Promise<RepFeedback[]> {
  const { rows } = await db.query<Row>(
    `select a.id, a.lead_id, a.status, a.payload, a.approved_by, a.error, l.submission
       from agent_actions a join leads l on l.id = a.lead_id
      where a.kind = 'draft_reply'
        -- A rejection needs a person: drafts the system withdrew (superseded by a newer reply) have no approver.
        and ((a.status = 'approved' and a.payload ? 'edits') or (a.status = 'rejected' and a.approved_by is not null))
        and a.created_at >= $1
      order by a.created_at`,
    [opts.sinceIso ?? "1970-01-01T00:00:00Z"],
  );
  const out: RepFeedback[] = [];
  for (const r of rows) {
    const p = (typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload) as {
      action: string; tier: string; subject: string; body: string; firstName: string; company: string;
      edits?: { originalSubject: string; originalBody: string; subject: string; body: string };
    };
    const sub = LeadSubmissionSchema.safeParse(typeof r.submission === "string" ? JSON.parse(r.submission) : r.submission);
    const diff = p.edits ? diffSentences(p.edits.originalBody, p.edits.body) : { removed: [], added: [] };
    // Edits recorded before the line-break fix (what-broke 2026-12-22) may differ only in \r\n: not real edits.
    if (r.status === "approved" && p.edits && !diff.removed.length && !diff.added.length && p.edits.subject.trim() === p.edits.originalSubject.trim()) continue;
    out.push({
      draftId: r.id,
      kind: r.status === "rejected" ? "rejected" : "edited",
      by: r.approved_by,
      ...(r.status === "rejected" && r.error ? { reason: r.error } : {}),
      action: p.action,
      tier: p.tier,
      subjectChanged: p.edits ? p.edits.subject !== p.edits.originalSubject : false,
      removed: diff.removed,
      added: diff.added,
      lead: { firstName: p.firstName, companyName: p.company, source: sub.success ? sub.data.source : "other" },
      facts: await knownFacts(db, r.lead_id),
      signals: sub.success ? signalsFromSubmission(sub.data).map((s) => s.type) : [],
    });
  }
  return out;
}

/** The latest extraction's known facts, as the eval shorthand uses them. */
async function knownFacts(db: Db, leadId: string): Promise<Record<string, unknown>> {
  const run = await db.query<{ run_id: string }>("select run_id from facts where lead_id = $1 order by created_at desc limit 1", [leadId]);
  if (!run.rows[0]) return {};
  const { rows } = await db.query<{ fact_key: string; value: unknown }>(
    "select fact_key, value from facts where lead_id = $1 and run_id = $2 and status = 'known' order by fact_key",
    [leadId, run.rows[0].run_id],
  );
  return Object.fromEntries(rows.map((r) => [r.fact_key, typeof r.value === "string" ? safeJson(r.value) : r.value]));
}

function safeJson(v: string): unknown {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

/** A candidate reply-eval case: same shape as evals/replies/cases.yaml. */
export function toCandidateCase(f: RepFeedback): Record<string, unknown> {
  const avoid = f.removed.filter((s) => key(s).length >= 8).map((s) => s.slice(0, 200));
  return {
    id: `rep_${f.kind}_${f.draftId.replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase()}`,
    lead: f.lead,
    facts: f.facts,
    signals: f.signals,
    expectAction: f.action,
    ...(avoid.length ? { repAvoid: avoid } : {}),
  };
}

export interface FeedbackSummary {
  edited: number;
  rejected: number;
  subjectsChanged: number;
  reasons: Array<{ reason: string; count: number }>;
  /** Sentences reps cut most often: the clearest signal of what the model gets wrong. */
  mostCut: Array<{ sentence: string; count: number }>;
}

export function summariseFeedback(all: RepFeedback[]): FeedbackSummary {
  const tally = (items: string[]) => {
    const m = new Map<string, { text: string; count: number }>();
    for (const t of items) {
      const k = key(t);
      const e = m.get(k) ?? { text: t, count: 0 };
      e.count += 1;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.count - a.count).slice(0, 10);
  };
  return {
    edited: all.filter((f) => f.kind === "edited").length,
    rejected: all.filter((f) => f.kind === "rejected").length,
    subjectsChanged: all.filter((f) => f.subjectChanged).length,
    reasons: tally(all.flatMap((f) => (f.reason ? [f.reason] : []))).map((e) => ({ reason: e.text, count: e.count })),
    mostCut: tally(all.flatMap((f) => f.removed)).map((e) => ({ sentence: e.text, count: e.count })),
  };
}
