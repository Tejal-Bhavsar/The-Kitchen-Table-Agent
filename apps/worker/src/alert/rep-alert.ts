import type { LeadSubmission, ScoreResult, Source } from "@kta/core";
import type { Db } from "../db.ts";
import type { Guardrails } from "../extract/enrich-lead.ts";
import type { OutgoingEmail } from "../reply/email-sender.ts";
import type { SendDeps } from "../reply/lead-reply.ts";

/**
 * Rep alert (D-068). A Tier A lead tells a salesperson at once, with the score
 * reasons and their sources, so a person can call while the lead is warm.
 *
 * - Written by code from the score, never by a model: it cannot invent anything.
 * - Internal only: it goes to DEMO_INBOX (the team's inbox in the demo), never
 *   to the contractor, so it needs no approval.
 * - Once per lead: a unique index on the done row, plus the provider's
 *   idempotency key, so a retried job never alerts twice.
 * - Never blocks the lead: a failed alert is logged and the reply draft still runs.
 */

export interface AlertDeps {
  db: Db;
  guardrails: Pick<Guardrails, "killSwitchOn">;
  /** Missing: nothing is sent and the reason is logged. */
  send?: SendDeps;
  /** PUBLIC_BASE_URL, for the inbox link. */
  baseUrl?: string;
  /** MEETING_TIMEZONE; America/New_York when missing. */
  timeZone?: string;
}

export type AlertOutcome =
  | { status: "sent"; emailId: string }
  | { status: "not_tier_a" }
  | { status: "already_sent" }
  | { status: "blocked_by_guardrail" | "failed"; reason: string };

/** Untrusted form text in an email header: one line, no control characters, short. */
export function oneLine(text: string, max = 80): string {
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** Where a reason came from, in words a rep reads: the form, the calculator, or the page and its quote. */
function sourceText(s: Source): string {
  if (s.kind === "form") return "the form";
  if (s.kind === "calculator") return "the calculator";
  if (s.kind === "conversation") return "their reply";
  return `${oneLine(s.ref, 120)}${s.quote ? `: "${oneLine(s.quote, 120)}"` : ""}`;
}

/** "Dec 21, 2026, 11:56 PM EST": a rep's clock, not an ISO string. */
export function readableTime(iso: string, timeZone = "America/New_York"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return oneLine(iso, 40);
  try {
    return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone, timeZoneName: "short" }).format(d);
  } catch {
    return d.toISOString();
  }
}

const FACT_LABELS: Record<string, string> = {
  trade: "Trade",
  crewCount: "Number of crews",
  locationCount: "Number of locations",
  isFranchise: "Franchise or not",
  currentTool: "What they use today",
  leadsPerMonth: "Leads per month",
  avgJobValueUsd: "Average job value",
  country: "Country",
  isContractorBusiness: "Contractor or homeowner",
};

/** The alert email, built only from the score and the form. Pure, so it is easy to test. */
export function buildRepAlert(input: {
  leadId: string;
  submission: LeadSubmission;
  score: ScoreResult;
  to: string;
  baseUrl?: string;
  portalId?: string;
  /** MEETING_TIMEZONE, so the time reads in the rep's clock. */
  timeZone?: string;
}): OutgoingEmail {
  const { submission: s, score } = input;
  const company = oneLine(s.companyName);
  const name = oneLine(s.firstName, 40);
  const reasons = score.reasons
    .filter((r) => r.score !== "disqualify")
    .sort((a, b) => b.points - a.points)
    .map((r) => {
      const from = [...new Set(r.evidence.map(sourceText))];
      const where = from.length ? `\n    from ${from.join("; ")}` : "";
      return `  ${r.points >= 0 ? "+" : ""}${r.points} ${r.score}: ${oneLine(r.text, 120)}${where}`;
    });
  const unknown = score.unknownFacts.map((f) => `  - ${FACT_LABELS[f] ?? f}`);
  const base = input.baseUrl?.replace(/\/$/, "");
  const links = [
    base ? `Reply draft (waiting for approval): ${base}/inbox` : "Reply draft: waiting for approval in /inbox",
    input.portalId && /^\d+$/.test(input.portalId) && /^\d+$/.test(s.hubspotContactId)
      ? `HubSpot contact: https://app.hubspot.com/contacts/${input.portalId}/record/0-1/${s.hubspotContactId}`
      : `HubSpot contact id: ${oneLine(s.hubspotContactId, 40)}`,
  ];
  const lines = [
    `Tier A lead: call while it is warm.`,
    ``,
    `${name} at ${company}`,
    `Fit ${score.fit}/100, intent ${score.intent}/100`,
    s.companyWebsite ? `Website: ${oneLine(s.companyWebsite, 200)}` : `Website: not given`,
    `Came in: ${readableTime(s.submittedAt, input.timeZone)}, from the ${s.source === "profit_calculator" ? "profit calculator" : s.source === "demo_form" ? "demo request form" : "website"}`,
    ``,
    `Why it scored Tier A:`,
    ...(reasons.length ? reasons : ["  (no reasons recorded)"]),
    ``,
    ...(unknown.length ? [`Still unknown, worth asking on the call:`, ...unknown, ``] : []),
    ...links,
    ``,
    `Written by code from the score (rules ${oneLine(score.rulesVersion, 40)}); no AI wrote this alert.`,
    `Interview concept with fake data, not a Builder Prime product.`,
  ];
  return {
    to: input.to,
    subject: `Tier A lead: ${company} (fit ${score.fit}, intent ${score.intent})`,
    text: lines.join("\n"),
    idempotencyKey: `rep-alert-${input.leadId}`,
  };
}

/** Alert a rep about a Tier A lead, once. Never throws: the lead's other steps go on. */
export async function alertRepForLead(
  leadId: string,
  submission: LeadSubmission,
  score: ScoreResult,
  deps: AlertDeps,
  opts: { portalId?: string } = {},
): Promise<AlertOutcome> {
  if (score.tier !== "A") return { status: "not_tier_a" };
  const { db } = deps;
  const done = await db.query("select 1 from agent_actions where lead_id = $1 and kind = 'rep_alert' and status = 'done'", [leadId]);
  if (done.rows.length) return { status: "already_sent" };

  const log = async (status: "blocked_by_guardrail" | "failed", reason: string): Promise<AlertOutcome> => {
    await db.query("insert into agent_actions (lead_id, kind, status, payload, rationale, error) values ($1, 'rep_alert', $2, $3, $4, $5)", [
      leadId, status, JSON.stringify({ tier: score.tier }), "Tier A: tell a rep at once (D-068)", reason,
    ]);
    return { status, reason };
  };

  if (deps.guardrails.killSwitchOn()) return log("blocked_by_guardrail", "AGENT_KILL_SWITCH is on");
  const to = deps.send?.demoInbox?.trim();
  if (!deps.send || !to) return log("failed", "Sending is not configured (RESEND_API_KEY and DEMO_INBOX)");

  const email = buildRepAlert({ leadId, submission, score, to, ...(deps.baseUrl ? { baseUrl: deps.baseUrl } : {}), ...(opts.portalId ? { portalId: opts.portalId } : {}), ...(deps.timeZone ? { timeZone: deps.timeZone } : {}) });
  // Claim the alert first: a second run racing this one finds the done row and stops.
  const claim = await db.query<{ id: string }>(
    `insert into agent_actions (lead_id, kind, status, payload, rationale)
     values ($1, 'rep_alert', 'done', $2, $3)
     on conflict (lead_id) where kind = 'rep_alert' and status = 'done' do nothing returning id`,
    [leadId, JSON.stringify({ tier: score.tier, fit: score.fit, intent: score.intent, subject: email.subject }), "Tier A: tell a rep at once (D-068)"],
  );
  const id = claim.rows[0]?.id;
  if (!id) return { status: "already_sent" };
  try {
    const { id: emailId } = await deps.send.sender.send(email);
    await db.query("update agent_actions set payload = payload || $2 where id = $1", [id, JSON.stringify({ emailId })]);
    return { status: "sent", emailId };
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 300) : "Send failed";
    // Freeing the claim lets a later run try again; the idempotency key stops a double delivery.
    await db.query("update agent_actions set status = 'failed', error = $2 where id = $1", [id, reason]);
    return { status: "failed", reason };
  }
}
