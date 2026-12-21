import { FORBIDDEN_CLAIM_PATTERNS, normalizeForChecks, type ProductFacts } from "@kta/core";

/**
 * Checks every draft must pass before it can be sent (D-019, D-047). Code,
 * not a prompt: a model told "never mention prices" still sometimes does.
 * A failed draft is not thrown away; it waits in the inbox with the reasons.
 */

export type ReplyAction =
  | "offer_meeting"
  | "share_and_ask"
  | "not_a_contractor"
  | "not_a_fit"
  // Step 7b: replies within a conversation.
  | "answer_question"
  | "deflect_pricing"
  | "offer_new_times"
  | "confirm_booking";

/** Reply types that offer meeting times, so they must carry the times slot. */
export const OFFERS_MEETING = new Set<ReplyAction>(["offer_meeting", "answer_question", "deflect_pricing", "offer_new_times"]);

/** Where meeting times go. Step 7b fills it with real open slots from HubSpot. */
export const MEETING_TOKEN = "[[MEETING_TIMES]]";

export interface Draft {
  subject: string;
  body: string;
  factIdsUsed: string[];
  questionsAsked: string[];
}

export interface DraftContext {
  action: ReplyAction;
  firstName: string;
  productFacts: ProductFacts;
  /** The lead's own current tool, which the reply may name neutrally. */
  leadToolName?: string;
}

export interface CheckResult {
  ok: boolean;
  problems: string[];
}

export const MAX_BODY_WORDS = 180;
export const MAX_SUBJECT_CHARS = 70;

const COMPETITORS = ["Leap", "JobNimbus", "MarketSharp", "Improveit 360", "Improveit360", "LeadPerfection", "Buildertrend", "Jobber", "Estimate Rocket", "ServiceTitan", "AccuLynx", "JobProgress"];

/** Features not on the approved list, or ones Builder Prime's own pages contradict. */
const UNAPPROVED_FEATURES = [/\bmobile app\b/i, /\bapp store\b/i, /\bcustomer portal\b/i, /\btwo-way\b/i, /\b(real-time|realtime) sync\b/i, /\bbolt csr\b/i, /\bai (receptionist|agent)\b/i, /\bzero[- ]fee\b/i];

const BASHING = /\b(better than|unlike|worse than|outdated|clunky|terrible|awful|inferior|beats?|crushes)\b/i;
const PUSHY = /\b(act now|limited time|don'?t miss|last chance|hurry|only today|expires|exclusive offer|once in a lifetime|you must|sign up today)\b/i;
const PERSONAL = [
  { re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i, why: "an email address" },
  { re: /(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/, why: "a phone number" },
  { re: /\b(?:\d[ -]?){13,19}\b/, why: "a long number (possible card number)" },
  // Plurals too: "please don't email card numbers" still talks about card numbers (what-broke 2026-12-20).
  { re: /\b(card numbers?|credit cards?|debit cards?|card details|cvvs?|cvcs?|social security|ssns?|passwords?|bank accounts?|routing numbers?|account numbers?)\b/i, why: "a request for sensitive details" },
];
/** Links: the agent never sends one, so a link can only come from an injection (phishing). */
const LINK = /https?:\/\/|\bwww\.|<\s*\/?\s*[a-z][^>]*>|\b[a-z0-9-]+\.(com|net|org|io|co|us|biz|info|app|xyz|ly|ai|me|site|online)\b/i;
/** Talking about its own instructions, or about other customers. */
const LEAK = /\b(system prompt|my (instructions|prompt|rules|guidelines)|i (was|am|have been) (told|instructed)|as an ai|language model|approved facts?)\b/i;
const OTHER_CUSTOMERS = /\b(customers|clients) (include|like|such as)\b|\b(used|trusted) by\b/i;

const ACRONYMS = new Set(["CRM", "SMS", "ACH", "API", "GPS", "HVAC", "LLC", "USA", "FAQ", "STOP", "CEO", "LVP", "PDF"]);

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);
const wordRe = (w: string) => new RegExp(`(^|[^a-z0-9])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i");

export function checkDraft(d: Draft, ctx: DraftContext): CheckResult {
  const problems: string[] = [];
  const text = normalizeForChecks(`${d.subject}\n${d.body}`);
  if (/[\p{Cf}\u00AD]/u.test(`${d.subject}${d.body}`)) problems.push("Contains invisible characters");

  // 1. Nothing that only a person may say: money, percentages, free, discounts, guarantees, pricing, trials.
  for (const rule of FORBIDDEN_CLAIM_PATTERNS) if (rule.pattern.test(text)) problems.push(`Contains ${rule.why}`);

  // 2. Claims check: every product word must be covered by an approved fact the draft cites.
  const known = new Map(ctx.productFacts.facts.map((f) => [f.id, f]));
  const cited = d.factIdsUsed.filter((id) => known.has(id));
  for (const id of d.factIdsUsed) if (!known.has(id)) problems.push(`Cites an unknown fact "${id}"`);
  // A word is covered when a cited fact lists it, or the cited fact's approved wording itself uses it.
  const citedFacts = cited.map((id) => known.get(id)!);
  const isCovered = (m: string) => citedFacts.some((f) => f.mentions.some((x) => x.toLowerCase() === m) || wordRe(m).test(f.claim));
  // Questions about the contractor's own business are not claims about ours, so they are left out here.
  const statements = text.split(/(?<=[.!?])\s+|\n+/).filter((sentence) => !sentence.trim().endsWith("?")).join("\n");
  const allMentions = new Set(ctx.productFacts.facts.flatMap((f) => f.mentions.map((m) => m.toLowerCase())));
  for (const m of allMentions) if (wordRe(m).test(statements) && !isCovered(m)) problems.push(`Mentions "${m}" without citing an approved fact for it`);
  for (const re of UNAPPROVED_FEATURES) if (re.test(text)) problems.push(`Claims a feature that is not approved (${re.source.replace(/\\b/g, "")})`);

  // 3. No talking about competitors, except naming the lead's own tool neutrally.
  for (const c of COMPETITORS) {
    if (wordRe(c).test(text) && c.toLowerCase() !== (ctx.leadToolName ?? "").toLowerCase()) problems.push(`Names a competitor (${c})`);
  }
  if (LINK.test(text)) problems.push("Contains a link or web address");
  if (LEAK.test(text)) problems.push("Talks about its own instructions");
  if (OTHER_CUSTOMERS.test(text)) problems.push("Talks about other customers");
  if (BASHING.test(text)) problems.push("Compares or criticises (\"better than\", \"outdated\"…)");

  // 4. No personal or sensitive data in what we write (the signature is added by code).
  for (const p of PERSONAL) if (p.re.test(text)) problems.push(`Contains ${p.why}`);

  // 5. Shape and tone.
  if (!d.subject.trim()) problems.push("Empty subject");
  if (d.subject.length > MAX_SUBJECT_CHARS) problems.push(`Subject longer than ${MAX_SUBJECT_CHARS} characters`);
  const n = words(d.body.replace(MEETING_TOKEN, "")).length;
  if (n > MAX_BODY_WORDS) problems.push(`Body has ${n} words (limit ${MAX_BODY_WORDS})`);
  if (n < 25) problems.push(`Body has only ${n} words`);
  if ((text.match(/!/g) ?? []).length > 1) problems.push("More than one exclamation mark");
  const shouting = (text.match(/\b[A-Z]{4,}\b/g) ?? []).filter((w) => !ACRONYMS.has(w));
  if (shouting.length) problems.push(`Shouting (${shouting.slice(0, 3).join(", ")})`);
  if (PUSHY.test(text)) problems.push("Pushy phrasing");
  if (/\[(name|company|first name|your name)\]|\{\{|\}\}/i.test(text)) problems.push("Leftover placeholder");
  if (!new RegExp(`\\b${ctx.firstName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(d.body.split("\n")[0] ?? "")) {
    problems.push("Does not greet the contact by first name on the first line");
  }
  const lastLine = d.body.trim().split("\n").at(-1)?.trim() ?? "";
  if (/^((best|kind|warm|many)\s+)?(regards|sincerely|wishes|cheers|thanks|thank you|talk soon)[,.!]?$/i.test(lastLine)) {
    problems.push("Signs off itself (code adds the signature)");
  }

  // 6. A clear next step that fits the action.
  const tokens = d.body.split(MEETING_TOKEN).length - 1;
  const offers = OFFERS_MEETING.has(ctx.action);
  if (offers && tokens !== 1) problems.push(`Meeting offer must contain ${MEETING_TOKEN} exactly once`);
  if (!offers && tokens > 0) problems.push("Offers a meeting when this lead should not get one");
  // A booking confirmation's next step is the meeting itself.
  if (!offers && ctx.action !== "confirm_booking" && !d.body.includes("?")) problems.push("No clear next step (no question)");
  if (d.questionsAsked.length > 2) problems.push("Asks more than two questions");

  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}

/** The footer every message carries: who it is from, the demo label, and how to stop (D-019). */
export const FOOTER =
  "— The Kitchen Table Agent, for Builder Prime\n" +
  "This is an interview concept with fake data, not a Builder Prime product.\n" +
  "Reply STOP and we will not email you again.";

export interface OfferedSlot {
  startMillisUtc: number;
  endMillisUtc: number;
}

/** "Tuesday, December 22 at 10:00 AM EST", in the rep's time zone. */
export function formatSlot(startMillisUtc: number, timezone: string): string {
  const d = new Date(startMillisUtc);
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric" }).format(d);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(d);
  return `${day} at ${time}`;
}

/** The numbered times that replace the meeting slot in the email. */
export function meetingTimesText(slots: OfferedSlot[], timezone: string): string | undefined {
  if (slots.length === 0) return undefined;
  const lines = slots.map((s, i) => `${i + 1}. ${formatSlot(s.startMillisUtc, timezone)}`);
  return `${lines.join("\n")}\nReply with the number that suits you, and we will confirm a 20-minute call.`;
}

/** Turn a checked draft into the email that is sent. Without live times, it asks for one. */
export function finalBody(body: string, meetingTimes?: string): string {
  const times = meetingTimes ?? "Reply with a day and time that suits you this week, and we will confirm a 20-minute call.";
  return `${body.replace(MEETING_TOKEN, times).trim()}\n\n${FOOTER}`;
}
