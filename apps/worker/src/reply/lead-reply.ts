import { createHash } from "node:crypto";
import type { ProductFacts, ScoreResult } from "@kta/core";
import type { Db } from "../db.ts";
import { spentTodayUsd, type Guardrails, type LeadFacts } from "../extract/enrich-lead.ts";
import { REPLY_PROMPT_VERSION, actionFor, buildReplyMessage, type ReplyModel } from "./draft-reply.ts";
import type { EmailSender } from "./email-sender.ts";
import { checkDraft, finalBody, type CheckResult, type Draft, type ReplyAction } from "./reply-checks.ts";

/** Most emails to one lead in 24 hours (D-019). */
export const MAX_EMAILS_PER_DAY = 2;

export interface DraftPayload extends Draft {
  action: ReplyAction;
  checks: CheckResult;
  promptVersion: string;
  firstName: string;
  company: string;
  /** The contact's address. Shown in the inbox; in the demo, never actually emailed. */
  contactEmail: string;
  tier: string;
  fit: number;
  intent: number;
  reasons: string[];
  unknownFacts: string[];
  leadToolName?: string;
  edits?: { originalSubject: string; originalBody: string; subject: string; body: string; by: string };
}

export interface ReplyDeps {
  db: Db;
  model: ReplyModel | null;
  productFacts: ProductFacts;
  guardrails: Guardrails;
  /** APPROVAL_MODE: "on" (default) means a person approves every outbound message (D-010). */
  approvalMode: () => "on" | "off";
  /** Present only when sending is configured; drafts are still made without it. */
  send?: SendDeps;
}

export interface SendDeps {
  sender: EmailSender;
  /** Every demo email goes here (D-048). Missing: nothing is sent. */
  demoInbox: string | undefined;
}

/** Write the first reply for a lead and park it for approval. Once per lead. */
export async function draftReplyForLead(leadId: string, lead: LeadFacts, score: ScoreResult, deps: ReplyDeps): Promise<{ draftId: string; status: string; reused: boolean }> {
  const { db } = deps;
  const prior = await db.query<{ id: string; status: string }>(
    "select id, status from agent_actions where lead_id = $1 and kind = 'draft_reply' order by created_at limit 1",
    [leadId],
  );
  if (prior.rows[0]) return { draftId: prior.rows[0].id, status: prior.rows[0].status, reused: true };

  const s = lead.submission;
  const action = actionFor(score);
  const tool = lead.facts.currentTool;
  const leadToolName = tool.status === "known" ? tool.value.name : undefined;
  const base = {
    action,
    promptVersion: REPLY_PROMPT_VERSION,
    firstName: s.firstName,
    company: s.companyName,
    contactEmail: s.email,
    tier: score.tier,
    fit: score.fit,
    intent: score.intent,
    reasons: score.reasons.map((r) => `${r.score === "disqualify" ? "DISQUALIFIED" : `${r.points >= 0 ? "+" : ""}${r.points} ${r.score}`}: ${r.text}`),
    unknownFacts: score.unknownFacts,
    ...(leadToolName ? { leadToolName } : {}),
  };

  const record = async (status: string, payload: DraftPayload, extra: { model?: string; input?: number; output?: number; cost?: number; error?: string } = {}) => {
    const { rows } = await db.query<{ id: string }>(
      `insert into agent_actions (lead_id, kind, status, payload, rationale, model, input_tokens, output_tokens, cost_usd, error)
       values ($1, 'draft_reply', $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [leadId, status, JSON.stringify(payload), `Tier ${score.tier} → ${action}`, extra.model ?? null, extra.input ?? null, extra.output ?? null, extra.cost ?? null, extra.error ?? null],
    );
    return rows[0]!.id;
  };
  const empty = (why: string): DraftPayload => ({ ...base, subject: "", body: "", factIdsUsed: [], questionsAsked: [], checks: { ok: false, problems: [why] } });

  // Guardrails first: no model call when switched off or over budget (D-010).
  const blockedBy = deps.guardrails.killSwitchOn()
    ? "AGENT_KILL_SWITCH is on"
    : (await spentTodayUsd(db)) >= deps.guardrails.dailyBudgetUsd
      ? "Daily model budget reached"
      : !deps.model
        ? "ANTHROPIC_API_KEY is not set"
        : undefined;
  if (blockedBy) {
    const id = await record("blocked_by_guardrail", empty(blockedBy), { error: blockedBy });
    return { draftId: id, status: "blocked_by_guardrail", reused: false };
  }

  const answer = await deps.model!.draft(buildReplyMessage({ action, submission: s, facts: lead.facts, score, productFacts: deps.productFacts }));
  const tokens = { model: answer.model, input: answer.usage.inputTokens + answer.usage.cacheReadTokens + answer.usage.cacheWriteTokens, output: answer.usage.outputTokens, cost: answer.costUsd };
  if (answer.kind === "declined") {
    const id = await record("blocked_by_guardrail", empty(answer.reason), { ...tokens, error: answer.reason });
    return { draftId: id, status: "blocked_by_guardrail", reused: false };
  }

  const checks = checkDraft(answer.draft, { action, firstName: s.firstName, productFacts: deps.productFacts, ...(leadToolName ? { leadToolName } : {}) });
  // A failed draft is kept for a person, never thrown away (D-019).
  const status = checks.ok ? "pending_approval" : "blocked_by_guardrail";
  const draftId = await record(status, { ...base, ...answer.draft, checks }, { ...tokens, ...(checks.ok ? {} : { error: checks.problems.join("; ").slice(0, 500) }) });

  if (checks.ok && deps.approvalMode() === "off" && deps.send) {
    await approveAndSend(draftId, { db, productFacts: deps.productFacts, guardrails: deps.guardrails, ...deps.send }, { by: "auto (APPROVAL_MODE=off)" });
    return { draftId, status: "sent", reused: false };
  }
  return { draftId, status, reused: false };
}

export class ApprovalError extends Error {
  override readonly name = "ApprovalError";
}

interface DraftRow {
  id: string;
  lead_id: string;
  status: string;
  payload: DraftPayload;
}

async function loadDraft(db: Db, draftId: string): Promise<DraftRow> {
  if (!/^[0-9a-f-]{36}$/i.test(draftId)) throw new ApprovalError("Not a draft id");
  const { rows } = await db.query<DraftRow>("select id, lead_id, status, payload from agent_actions where id = $1 and kind = 'draft_reply'", [draftId]);
  if (!rows[0]) throw new ApprovalError("Draft not found");
  return rows[0];
}

/**
 * A person approves a draft, optionally edited, and it is sent once (D-010, D-048).
 * Edits are checked again: a person can soften a sentence, but not add a price.
 * Every edit is kept next to the original as eval data.
 */
export async function approveAndSend(
  draftId: string,
  deps: { db: Db; productFacts: ProductFacts; guardrails: Guardrails } & SendDeps,
  opts: { by: string; edit?: { subject: string; body: string } },
): Promise<{ status: "sent" | "already_sent"; messageId?: string }> {
  const { db } = deps;
  if (deps.guardrails.killSwitchOn()) throw new ApprovalError("AGENT_KILL_SWITCH is on: nothing is sent");
  if (!deps.demoInbox) throw new ApprovalError("DEMO_INBOX is not set: in the demo, nothing is sent without it");
  const draft = await loadDraft(db, draftId);
  const p = draft.payload;

  const existing = await db.query<{ id: string; status: string }>("select id, status from agent_actions where kind = 'send_email' and payload->>'draftId' = $1", [draftId]);
  if (existing.rows[0]?.status === "done") return { status: "already_sent" };
  if (draft.status === "rejected") throw new ApprovalError("This draft was rejected");

  const subject = (opts.edit?.subject ?? p.subject).trim();
  const body = (opts.edit?.body ?? p.body).trim();
  // For a person's edit, the facts it relies on are worked out from the words used.
  const factIdsUsed = opts.edit ? factsMentioned(`${subject}\n${body}`, deps.productFacts) : p.factIdsUsed;
  const checks = checkDraft({ subject, body, factIdsUsed, questionsAsked: p.questionsAsked }, { action: p.action, firstName: p.firstName, productFacts: deps.productFacts, ...(p.leadToolName ? { leadToolName: p.leadToolName } : {}) });
  if (!checks.ok) throw new ApprovalError(`Still blocked: ${checks.problems.join("; ")}`);

  const recent = await db.query<{ n: number }>("select count(*)::int n from messages where lead_id = $1 and direction = 'outbound' and occurred_at > now() - interval '24 hours'", [draft.lead_id]);
  if ((recent.rows[0]?.n ?? 0) >= MAX_EMAILS_PER_DAY) throw new ApprovalError(`Already ${MAX_EMAILS_PER_DAY} emails to this lead in 24 hours`);

  // Claim the send. The unique index means only one attempt ever owns it; a failed one may retry.
  let sendId = existing.rows[0]?.id;
  if (!sendId) {
    const ins = await db.query<{ id: string }>(
      `insert into agent_actions (lead_id, kind, status, payload, approved_by, decided_at)
       values ($1, 'send_email', 'approved', $2, $3, now())
       on conflict ((payload->>'draftId')) where kind = 'send_email' do nothing returning id`,
      [draft.lead_id, JSON.stringify({ draftId, to: "demo inbox", intendedFor: p.contactEmail }), opts.by],
    );
    if (!ins.rows[0]) return { status: "already_sent" };
    sendId = ins.rows[0].id;
  }

  const edits = opts.edit && (opts.edit.subject !== p.subject || opts.edit.body !== p.body)
    ? { originalSubject: p.subject, originalBody: p.body, subject, body, by: opts.by }
    : undefined;
  await db.query(
    "update agent_actions set status = 'approved', approved_by = $2, decided_at = now(), payload = payload || $3::jsonb where id = $1",
    [draftId, opts.by, JSON.stringify(edits ? { edits, checks } : { checks })],
  );

  const text = finalBody(body);
  const fullSubject = `[Demo for ${p.contactEmail}] ${subject}`;
  // Resend rejects a reused key with a different body (409), so the key covers the content too.
  // One send per draft is still guaranteed by the unique index above.
  const idempotencyKey = `draft/${draftId}/${createHash("sha256").update(`${fullSubject}\n${text}`).digest("hex").slice(0, 16)}`;
  try {
    const sent = await deps.sender.send({ to: deps.demoInbox, subject: fullSubject, text, idempotencyKey });
    await db.query("update agent_actions set status = 'done', payload = payload || $2::jsonb, error = null where id = $1", [sendId, JSON.stringify({ providerId: sent.id })]);
    await db.query("insert into messages (lead_id, direction, channel, body, action_id) values ($1, 'outbound', 'email', $2, $3)", [draft.lead_id, `${subject}\n\n${text}`, sendId]);
    await db.query("update leads set first_response_at = coalesce(first_response_at, now()) where id = $1", [draft.lead_id]);
    return { status: "sent", messageId: sent.id };
  } catch (err) {
    await db.query("update agent_actions set status = 'failed', error = $2 where id = $1", [sendId, (err as Error).message.slice(0, 500)]);
    throw err;
  }
}

/**
 * What happened to a draft's email: not tried, sent, or failed. The inbox
 * needs this because a draft is marked approved before the send is tried, so
 * an approved draft whose send failed must still offer a retry (what-broke 2026-12-20).
 */
export async function sendStatusOf(db: Db, draftId: string): Promise<{ state: "not_sent" | "sent" | "failed"; error: string | null }> {
  const { rows } = await db.query<{ status: string; error: string | null }>(
    "select status, error from agent_actions where kind = 'send_email' and payload->>'draftId' = $1",
    [draftId],
  );
  const r = rows[0];
  if (!r) return { state: "not_sent", error: null };
  if (r.status === "done") return { state: "sent", error: null };
  return { state: "failed", error: r.error };
}

export async function rejectDraft(db: Db, draftId: string, by: string, reason: string): Promise<void> {
  const draft = await loadDraft(db, draftId);
  if (draft.status === "approved") throw new ApprovalError("Already approved");
  await db.query("update agent_actions set status = 'rejected', approved_by = $2, decided_at = now(), error = $3 where id = $1", [draftId, by, reason.slice(0, 300) || "Rejected"]);
}

/** Facts whose words appear in a text: used to check a person's edit fairly. */
export function factsMentioned(text: string, productFacts: ProductFacts): string[] {
  const lower = text.toLowerCase();
  return productFacts.facts
    .filter((f) => f.mentions.some((m) => new RegExp(`(^|[^a-z0-9])${m.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`).test(lower)))
    .map((f) => f.id);
}

