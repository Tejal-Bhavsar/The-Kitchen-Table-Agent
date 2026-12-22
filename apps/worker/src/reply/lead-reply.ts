import { createHash } from "node:crypto";
import type { CompanyFacts, LeadSubmission, ProductFacts, ScoreResult } from "@kta/core";
import type { Db } from "../db.ts";
import { spentTodayUsd, type Guardrails, type LeadFacts } from "../extract/enrich-lead.ts";
import { REPLY_PROMPT_VERSION, actionFor, buildReplyMessage, type ReplyModel } from "./draft-reply.ts";
import type { EmailSender } from "./email-sender.ts";
import {
  OFFERS_MEETING,
  checkDraft,
  finalBody,
  formatSlot,
  meetingTimesText,
  type CheckResult,
  type Draft,
  type OfferedSlot,
  type ReplyAction,
} from "./reply-checks.ts";

/** Most emails to one lead in 24 hours (D-019). A short conversation fits; a loop does not. */
export const MAX_EMAILS_PER_DAY = 4;

export interface DraftPayload extends Draft {
  action: ReplyAction;
  checks: CheckResult;
  promptVersion: string;
  /** "first" for the opening reply; "reply" for one within a conversation (step 7b). */
  turn?: "first" | "reply";
  hubspotContactId?: string;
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
  /** Real open times put into the email, numbered in this order (D-052). */
  offeredSlots?: OfferedSlot[];
  timezone?: string;
  /** Why real times could not be offered, shown on the draft page. */
  slotsProblem?: string;
  /** A confirmation carries the time to book; booking happens when it is approved. */
  booking?: { startMillisUtc: number };
  /** The inbound message this draft answers. */
  inReplyTo?: string;
  edits?: { originalSubject: string; originalBody: string; subject: string; body: string; by: string };
}

/** HubSpot meeting and status calls, through the MCP server (D-008, D-052). */
export interface MeetingDeps {
  slots: (count: number) => Promise<{ timezone: string; slots: OfferedSlot[] }>;
  book: (contactId: string, startMillisUtc: number) => Promise<{ start: string; isOffline: boolean; calendarEventId: string }>;
  setAgentStatus: (contactId: string, status: "active" | "booked" | "handed_off" | "unsubscribed" | "closed") => Promise<void>;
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
  /** Present only when a meeting link is configured; otherwise emails ask for a time instead. */
  meetings?: MeetingDeps;
}

export interface SendDeps {
  sender: EmailSender;
  /** Every demo email goes here (D-048). Missing: nothing is sent. */
  demoInbox: string | undefined;
}

export interface LeadContext {
  submission: LeadSubmission;
  facts: CompanyFacts;
  score: ScoreResult;
}

/** Write the first reply for a lead and park it for approval. Once per lead. */
export async function draftReplyForLead(leadId: string, lead: LeadFacts, score: ScoreResult, deps: ReplyDeps): Promise<{ draftId: string; status: string; reused: boolean }> {
  const prior = await deps.db.query<{ id: string; status: string }>(
    "select id, status from agent_actions where lead_id = $1 and kind = 'draft_reply' order by created_at limit 1",
    [leadId],
  );
  if (prior.rows[0]) return { draftId: prior.rows[0].id, status: prior.rows[0].status, reused: true };
  const r = await createDraft(leadId, { submission: lead.submission, facts: lead.facts, score }, { action: actionFor(score), turn: "first" }, deps);
  return { ...r, reused: false };
}

/**
 * Make one draft: from the model, or from a code template for confirmations.
 * Offers real times when a meeting link is set up. Checks it, stores it,
 * and sends it at once only when approval mode is off and it is clean.
 */
export async function createDraft(
  leadId: string,
  ctx: LeadContext,
  opts: { action: ReplyAction; turn: "first" | "reply"; contactReply?: string; inReplyTo?: string; booking?: { startMillisUtc: number }; timezone?: string },
  deps: ReplyDeps,
): Promise<{ draftId: string; status: string }> {
  const { db } = deps;
  const { submission: s, facts, score } = ctx;
  const action = opts.action;
  const tool = facts.currentTool;
  const leadToolName = tool.status === "known" ? tool.value.name : undefined;
  const base = {
    action,
    turn: opts.turn,
    promptVersion: REPLY_PROMPT_VERSION,
    hubspotContactId: s.hubspotContactId,
    firstName: s.firstName,
    company: s.companyName,
    contactEmail: s.email,
    tier: score.tier,
    fit: score.fit,
    intent: score.intent,
    reasons: score.reasons.map((r) => `${r.score === "disqualify" ? "DISQUALIFIED" : `${r.points >= 0 ? "+" : ""}${r.points} ${r.score}`}: ${r.text}`),
    unknownFacts: score.unknownFacts,
    ...(leadToolName ? { leadToolName } : {}),
    ...(opts.inReplyTo ? { inReplyTo: opts.inReplyTo } : {}),
    ...(opts.booking ? { booking: opts.booking } : {}),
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

  // Real open times, fetched before drafting so the email offers what is actually free.
  let slotInfo: { offeredSlots: OfferedSlot[]; timezone: string } | undefined;
  let slotsProblem: string | undefined;
  if (OFFERS_MEETING.has(action) && deps.meetings) {
    try {
      const got = await deps.meetings.slots(3);
      if (got.slots.length) slotInfo = { offeredSlots: got.slots, timezone: got.timezone };
      else slotsProblem = "The meeting link has no open times in the next weeks";
    } catch (err) {
      // The email still goes out, asking for a time; but the failure is never silent (what-broke 2026-12-21).
      slotsProblem = `Could not fetch open times: ${(err as Error).message.slice(0, 200)}`;
      console.warn(JSON.stringify({ msg: "meeting slots failed", leadId, error: slotsProblem }));
    }
  }

  let draft: Draft;
  let tokens: { model?: string; input?: number; output?: number; cost?: number } = {};
  if (action === "confirm_booking") {
    if (!opts.booking) throw new Error("A booking confirmation needs a time");
    draft = confirmationDraft(s.firstName, opts.booking.startMillisUtc, opts.timezone ?? "America/New_York");
  } else {
    // Guardrails first: no model call when switched off or over budget (D-010).
    const blockedBy = deps.guardrails.killSwitchOn()
      ? "AGENT_KILL_SWITCH is on"
      : (await spentTodayUsd(db)) >= deps.guardrails.dailyBudgetUsd
        ? "Daily model budget reached"
        : !deps.model
          ? "ANTHROPIC_API_KEY is not set"
          : undefined;
    if (blockedBy) return { draftId: await record("blocked_by_guardrail", empty(blockedBy), { error: blockedBy }), status: "blocked_by_guardrail" };

    const answer = await deps.model!.draft(
      buildReplyMessage({ action, submission: s, facts, score, productFacts: deps.productFacts, ...(opts.contactReply ? { contactReply: opts.contactReply } : {}) }),
    );
    tokens = { model: answer.model, input: answer.usage.inputTokens + answer.usage.cacheReadTokens + answer.usage.cacheWriteTokens, output: answer.usage.outputTokens, cost: answer.costUsd };
    if (answer.kind === "declined") {
      return { draftId: await record("blocked_by_guardrail", empty(answer.reason), { ...tokens, error: answer.reason }), status: "blocked_by_guardrail" };
    }
    draft = answer.draft;
  }

  const checks = checkDraft(draft, { action, firstName: s.firstName, productFacts: deps.productFacts, ...(leadToolName ? { leadToolName } : {}) });
  // A failed draft is kept for a person, never thrown away (D-019).
  const status = checks.ok ? "pending_approval" : "blocked_by_guardrail";
  const draftId = await record(
    status,
    { ...base, ...draft, checks, ...(slotInfo ?? {}), ...(opts.timezone && !slotInfo ? { timezone: opts.timezone } : {}), ...(slotsProblem ? { slotsProblem } : {}) },
    { ...tokens, ...(checks.ok ? {} : { error: checks.problems.join("; ").slice(0, 500) }) },
  );

  if (checks.ok && deps.approvalMode() === "off" && deps.send) {
    try {
      await approveAndSend(draftId, { db, productFacts: deps.productFacts, guardrails: deps.guardrails, ...deps.send, ...(deps.meetings ? { meetings: deps.meetings } : {}) }, { by: "auto (APPROVAL_MODE=off)" });
      return { draftId, status: "sent" };
    } catch (err) {
      // A refused or failed automatic send leaves the draft with a person. Throwing
      // here would make the queue retry the step and write the draft again (red team, step 9).
      const reason = `Not sent automatically: ${(err as Error).message.slice(0, 300)}`;
      await db.query("update agent_actions set error = $2 where id = $1", [draftId, reason]);
      console.warn(JSON.stringify({ msg: "auto-send held for a person", leadId, draftId, reason }));
      const now = await db.query<{ status: string }>("select status from agent_actions where id = $1", [draftId]);
      return { draftId, status: now.rows[0]?.status ?? status };
    }
  }
  return { draftId, status };
}

/** Written by code, not a model: a booking confirmation says only what is true. */
export function confirmationDraft(firstName: string, startMillisUtc: number, timezone: string): Draft {
  const when = formatSlot(startMillisUtc, timezone);
  return {
    subject: `Confirmed: ${when.replace(/^(\w+), /, "")}`.slice(0, 70),
    body:
      `Hi ${firstName},\n\n` +
      `Thanks, that works. ${when} is booked for a 20-minute walkthrough with our team. ` +
      `If anything changes before then, just reply to this email and we will find another time that suits you.`,
    factIdsUsed: [],
    questionsAsked: [],
  };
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
/** One kind of line break and no edge whitespace, so the same words compare equal. */
export function sameLines(text: string): string {
  return text.replace(/\r\n?/g, "\n").trim();
}

export async function approveAndSend(
  draftId: string,
  deps: { db: Db; productFacts: ProductFacts; guardrails: Guardrails; meetings?: MeetingDeps } & SendDeps,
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

  // Browsers send form text with \r\n line breaks: an untouched draft must not count as an edit (what-broke 2026-12-22).
  const subject = sameLines(opts.edit?.subject ?? p.subject);
  const body = sameLines(opts.edit?.body ?? p.body);
  const edited = !!opts.edit && (subject !== sameLines(p.subject) || body !== sameLines(p.body));
  // For a person's edit, the facts it relies on are worked out from the words used.
  const factIdsUsed = edited ? factsMentioned(`${subject}\n${body}`, deps.productFacts) : p.factIdsUsed;
  const checks = checkDraft({ subject, body, factIdsUsed, questionsAsked: p.questionsAsked }, { action: p.action, firstName: p.firstName, productFacts: deps.productFacts, ...(p.leadToolName ? { leadToolName: p.leadToolName } : {}) });
  if (!checks.ok) throw new ApprovalError(`Still blocked: ${checks.problems.join("; ")}`);

  const recent = await db.query<{ n: number }>("select count(*)::int n from messages where lead_id = $1 and direction = 'outbound' and occurred_at > now() - interval '24 hours'", [draft.lead_id]);
  if ((recent.rows[0]?.n ?? 0) >= MAX_EMAILS_PER_DAY) throw new ApprovalError(`Already ${MAX_EMAILS_PER_DAY} emails to this lead in 24 hours`);
  const state = await db.query<{ conversation_state: string }>("select conversation_state from leads where id = $1", [draft.lead_id]);
  const leadState = state.rows[0]?.conversation_state ?? "active";
  if (leadState === "unsubscribed" || leadState === "handed_off") throw new ApprovalError(`The lead is ${leadState.replace("_", " ")}: the agent sends nothing more`);

  // A confirmation books first. If the time has gone, nothing is sent (D-052).
  if (p.booking) await bookForDraft(db, draft, p, deps.meetings);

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

  const edits = edited ? { originalSubject: p.subject, originalBody: p.body, subject, body, by: opts.by } : undefined;
  await db.query(
    "update agent_actions set status = 'approved', approved_by = $2, decided_at = now(), payload = payload || $3::jsonb where id = $1",
    [draftId, opts.by, JSON.stringify(edits ? { edits, checks } : { checks })],
  );

  const text = finalBody(body, p.offeredSlots && p.timezone ? meetingTimesText(p.offeredSlots, p.timezone) : undefined);
  const fullSubject = `[Demo for ${p.contactEmail}] ${subject}`;
  // Resend rejects a reused key with a different body (409), so the key covers the content too.
  // One send per draft is still guaranteed by the unique index above.
  const idempotencyKey = `draft/${draftId}/${createHash("sha256").update(`${fullSubject}\n${text}`).digest("hex").slice(0, 16)}`;
  try {
    const sent = await deps.sender.send({ to: deps.demoInbox, subject: fullSubject, text, idempotencyKey });
    await db.query("update agent_actions set status = 'done', payload = payload || $2::jsonb, error = null where id = $1", [sendId, JSON.stringify({ providerId: sent.id })]);
    await db.query("insert into messages (lead_id, direction, channel, body, action_id) values ($1, 'outbound', 'email', $2, $3)", [draft.lead_id, `${subject}\n\n${text}`, sendId]);
    await db.query("update leads set first_response_at = coalesce(first_response_at, now()) where id = $1", [draft.lead_id]);
    // From the first email on, reps can see in HubSpot that the agent is talking to this contact.
    if (p.turn !== "reply" && !p.booking && p.hubspotContactId) await deps.meetings?.setAgentStatus(p.hubspotContactId, "active").catch(warnStatus(draft.lead_id));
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

async function bookForDraft(db: Db, draft: DraftRow, p: DraftPayload, meetings: MeetingDeps | undefined): Promise<void> {
  const done = await db.query<{ id: string }>("select id from agent_actions where lead_id = $1 and kind = 'book_meeting' and status = 'done'", [draft.lead_id]);
  if (done.rows[0]) return; // already booked by an earlier approval of this confirmation
  if (!meetings) throw new ApprovalError("Booking is not set up (no meeting link configured): nothing was booked or sent");
  if (!p.hubspotContactId) throw new ApprovalError("No HubSpot contact on this draft: nothing was booked or sent");
  let booking;
  try {
    booking = await meetings.book(p.hubspotContactId, p.booking!.startMillisUtc);
  } catch (err) {
    await db.query("insert into agent_actions (lead_id, kind, status, payload, error) values ($1, 'book_meeting', 'failed', $2, $3)", [draft.lead_id, JSON.stringify({ draftId: draft.id, startMillisUtc: p.booking!.startMillisUtc }), (err as Error).message.slice(0, 300)]);
    throw new ApprovalError(`Not booked, so not sent: ${(err as Error).message.slice(0, 200)}. ${bookingFailureHint((err as Error).message)}`);
  }
  await db.query(
    `insert into agent_actions (lead_id, kind, status, payload) values ($1, 'book_meeting', 'done', $2)
     on conflict (lead_id) where kind = 'book_meeting' and status = 'done' do nothing`,
    [draft.lead_id, JSON.stringify({ draftId: draft.id, ...booking })],
  );
  await db.query("update leads set conversation_state = 'booked', conversation_reason = $2 where id = $1", [draft.lead_id, `Booked ${booking.start}`]);
  await meetings.setAgentStatus(p.hubspotContactId, "booked").catch(warnStatus(draft.lead_id)); // a status write failing must not undo a booking
}

/**
 * What a person should do after a failed booking. Only a lost time needs new
 * times; a contact detail HubSpot rejects (for example an example.com address,
 * what-broke 2026-12-21) is fixed in HubSpot and the same draft approved again.
 */
export function bookingFailureHint(message: string): string {
  if (/no longer open/i.test(message)) return "Paste the contractor's last reply again to offer new times.";
  if (/email/i.test(message) && /invalid|VALIDATION_ERROR/i.test(message)) {
    return "HubSpot rejected the contact's email: fix it on the contact in HubSpot, then approve this draft again.";
  }
  return "Try approving again; if it fails again, paste the contractor's last reply to offer new times.";
}

/** A HubSpot status write may fail without undoing anything, but it is always logged. */
export const warnStatus = (leadId: string) => (err: unknown) =>
  console.warn(JSON.stringify({ msg: "agent status write failed", leadId, error: (err as Error).message?.slice(0, 200) }));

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

