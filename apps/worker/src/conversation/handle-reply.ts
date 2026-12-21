import { CompanyFactsSchema, LeadSubmissionSchema, ScoreResultSchema, type CompanyFacts, type ProductFacts } from "@kta/core";
import type { Db } from "../db.ts";
import { spentTodayUsd, type Guardrails } from "../extract/enrich-lead.ts";
import type { ReplyModel } from "../reply/draft-reply.ts";
import { createDraft, warnStatus, type DraftPayload, type LeadContext, type MeetingDeps, type SendDeps } from "../reply/lead-reply.ts";
import { formatSlot } from "../reply/reply-checks.ts";
import { redactSensitive, ruleSignals, type Classification, type ReplyClassifier } from "./classify.ts";
import { decide, type ConversationState, type Decision } from "./decide.ts";

/**
 * A contractor replied (D-051). Store it, read it (rules first, then Haiku),
 * decide in code, act. Handing off and unsubscribing stop the agent for good
 * on this lead: pending drafts are withdrawn and HubSpot shows the status.
 */

export interface ConversationDeps {
  db: Db;
  classifier: ReplyClassifier | null;
  replyModel: ReplyModel | null;
  productFacts: ProductFacts;
  guardrails: Guardrails;
  approvalMode: () => "on" | "off";
  send?: SendDeps;
  meetings?: MeetingDeps;
}

export interface ReplyOutcome {
  /** True when the same reply was already processed moments ago (a double click): nothing new was done. */
  duplicate?: boolean;
  messageId: string;
  decision: Decision;
  classification: Classification | null;
  draftId?: string;
  draftStatus?: string;
}

export async function handleInboundReply(leadId: string, text: string, deps: ConversationDeps): Promise<ReplyOutcome> {
  const { db } = deps;
  const original = text.trim().slice(0, 10_000);
  if (!original) throw new Error("Empty reply");
  // Signals come from what they actually wrote; what we store and show models has card numbers removed.
  const rules = ruleSignals(original);
  const body = redactSensitive(original);
  // The same reply twice within two minutes is a double click or a resend: process it once.
  const repeat = await db.query<{ id: string }>(
    "select id from messages where lead_id = $1 and direction = 'inbound' and body = $2 and occurred_at > now() - interval '2 minutes' limit 1",
    [leadId, body],
  );
  if (repeat.rows[0]) {
    return { duplicate: true, messageId: repeat.rows[0].id, decision: { kind: "needs_person", reason: "Same reply already processed" }, classification: null };
  }
  const msg = await db.query<{ id: string }>("insert into messages (lead_id, direction, channel, body) values ($1, 'inbound', 'email', $2) returning id", [leadId, body]);
  const messageId = msg.rows[0]!.id;

  const lead = await db.query<{ conversation_state: ConversationState }>("select conversation_state from leads where id = $1", [leadId]);
  if (!lead.rows[0]) throw new Error("Lead not found");
  const state = lead.rows[0].conversation_state;

  // The times we last offered, so "2 works" means the second of those.
  const last = await db.query<{ payload: DraftPayload }>(
    `select d.payload from agent_actions d
       join agent_actions s on s.kind = 'send_email' and s.status = 'done' and s.payload->>'draftId' = d.id::text
      where d.lead_id = $1 and d.kind = 'draft_reply' order by s.created_at desc limit 1`,
    [leadId],
  );
  const offered = last.rows[0]?.payload.offeredSlots ?? [];
  const timezone = last.rows[0]?.payload.timezone ?? "America/New_York";

  // Rules first (computed above). STOP needs no model, so it works even with the kill switch on.
  let classification: Classification | null = null;
  if (!rules.unsubscribe && deps.classifier && !deps.guardrails.killSwitchOn() && (await spentTodayUsd(db)) < deps.guardrails.dailyBudgetUsd) {
    const answer = await deps.classifier.classify(body, offered.map((o) => formatSlot(o.startMillisUtc, timezone)));
    classification = answer.kind === "ok" ? answer.classification : null;
    await db.query(
      `insert into agent_actions (lead_id, kind, status, payload, model, input_tokens, output_tokens, cost_usd, error)
       values ($1, 'classify_reply', 'done', $2, $3, $4, $5, $6, $7)`,
      [leadId, JSON.stringify({ messageId, rules, classification }), answer.model, answer.usage.inputTokens, answer.usage.outputTokens, answer.costUsd, answer.kind === "ok" ? null : answer.reason],
    );
  }

  const decision = decide({ state, rules, classification, offeredSlotCount: offered.length });

  // A newer reply makes any older unsent draft out of date: withdraw it, so only the latest can be approved.
  await db.query(
    `update agent_actions set status = 'rejected', error = 'Withdrawn: superseded by a newer reply', decided_at = now()
      where lead_id = $1 and kind = 'draft_reply' and status in ('pending_approval', 'blocked_by_guardrail')`,
    [leadId],
  );
  const outcome: ReplyOutcome = { messageId, decision, classification };
  const ctx = await loadLeadContext(db, leadId);
  const contactId = ctx.submission.hubspotContactId;
  const draftDeps = { db, model: deps.replyModel, productFacts: deps.productFacts, guardrails: deps.guardrails, approvalMode: deps.approvalMode, ...(deps.send ? { send: deps.send } : {}), ...(deps.meetings ? { meetings: deps.meetings } : {}) };
  const draft = async (action: Parameters<typeof createDraft>[2]["action"], extra: { booking?: { startMillisUtc: number } } = {}) => {
    const r = await createDraft(leadId, ctx, { action, turn: "reply", contactReply: body, inReplyTo: messageId, timezone, ...extra }, draftDeps);
    outcome.draftId = r.draftId;
    outcome.draftStatus = r.status;
  };

  switch (decision.kind) {
    case "unsubscribe":
      await stopAgent(db, leadId, "unsubscribed", decision.reason);
      await deps.meetings?.setAgentStatus(contactId, "unsubscribed").catch(warnStatus(leadId));
      break;
    case "handoff":
      await stopAgent(db, leadId, "handed_off", decision.reason);
      await escalate(db, leadId, messageId, decision.reason, classification);
      await deps.meetings?.setAgentStatus(contactId, "handed_off").catch(warnStatus(leadId));
      break;
    case "needs_person":
      await escalate(db, leadId, messageId, decision.reason, classification);
      break;
    case "close_not_contractor":
      await draft("not_a_contractor");
      await db.query("update leads set conversation_state = 'closed', conversation_reason = 'Not a contractor' where id = $1", [leadId]);
      await deps.meetings?.setAgentStatus(contactId, "closed").catch(warnStatus(leadId));
      break;
    case "book":
      await draft("confirm_booking", { booking: { startMillisUtc: offered[decision.slotIndex]!.startMillisUtc } });
      break;
    case "offer_new_times":
      await draft("offer_new_times");
      break;
    case "deflect_pricing":
      await draft("deflect_pricing");
      break;
    case "answer_question":
      await draft("answer_question");
      break;
  }
  return outcome;
}

/** Hand off or unsubscribe: the agent stops on this lead and withdraws anything unsent. */
async function stopAgent(db: Db, leadId: string, state: "handed_off" | "unsubscribed", reason: string) {
  await db.query("update leads set conversation_state = $2, conversation_reason = $3 where id = $1", [leadId, state, reason]);
  await db.query(
    `update agent_actions set status = 'rejected', error = $2, decided_at = now()
      where lead_id = $1 and kind = 'draft_reply' and status in ('pending_approval', 'blocked_by_guardrail')`,
    [leadId, state === "unsubscribed" ? "Withdrawn: the contact unsubscribed" : "Withdrawn: handed to a person"],
  );
}

async function escalate(db: Db, leadId: string, messageId: string, reason: string, c: Classification | null) {
  await db.query("insert into agent_actions (lead_id, kind, status, payload, rationale) values ($1, 'escalate', 'done', $2, $3)", [
    leadId,
    JSON.stringify({ messageId, reason, summary: c?.summary ?? null, intent: c?.intent ?? null }),
    reason,
  ]);
}

/** Submission, latest facts and latest score for a lead, as stored by steps 4 to 6. */
export async function loadLeadContext(db: Db, leadId: string): Promise<LeadContext> {
  const l = await db.query<{ submission: unknown }>("select submission from leads where id = $1", [leadId]);
  const submission = LeadSubmissionSchema.parse(l.rows[0]?.submission);
  const run = await db.query<{ run_id: string }>("select run_id from facts where lead_id = $1 order by created_at desc limit 1", [leadId]);
  const rows = run.rows[0]
    ? (await db.query<{ fact_key: string; status: string; value: unknown; source: unknown; confidence: string | number | null; unknown_reason: string | null }>(
        "select fact_key, status, value, source, confidence, unknown_reason from facts where lead_id = $1 and run_id = $2",
        [leadId, run.rows[0].run_id],
      )).rows
    : [];
  const raw: Record<string, unknown> = {};
  for (const key of Object.keys(CompanyFactsSchema.shape)) raw[key] = { status: "unknown", reason: "Not extracted" };
  for (const r of rows) {
    raw[r.fact_key] = r.status === "known" ? { status: "known", value: r.value, source: r.source, confidence: Number(r.confidence) } : { status: "unknown", reason: r.unknown_reason };
  }
  const facts: CompanyFacts = CompanyFactsSchema.parse(raw);
  const s = await db.query<{ fit: number; intent: number; tier: string; reasons: unknown; unknown_facts: string[]; rules_version: string }>(
    "select fit, intent, tier, reasons, unknown_facts, rules_version from scores where lead_id = $1 order by created_at desc limit 1",
    [leadId],
  );
  const sc = s.rows[0];
  if (!sc) throw new Error("This lead has no score yet");
  const score = ScoreResultSchema.parse({ fit: sc.fit, intent: sc.intent, tier: sc.tier, reasons: sc.reasons, unknownFacts: sc.unknown_facts, rulesVersion: sc.rules_version });
  return { submission, facts, score };
}
