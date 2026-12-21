import type { Classification, Intent, RuleSignals } from "./classify.ts";
import { HANDOFF_INTENTS } from "./classify.ts";

/**
 * What the agent does with a reply. Pure code (D-051): the model classifies,
 * these rules decide. Order matters: stopping always wins, then handing off.
 */

export type Decision =
  | { kind: "unsubscribe"; reason: string }
  | { kind: "handoff"; reason: string }
  | { kind: "close_not_contractor" }
  | { kind: "book"; slotIndex: number }
  | { kind: "offer_new_times" }
  | { kind: "deflect_pricing" }
  | { kind: "answer_question"; topics: string[] }
  | { kind: "needs_person"; reason: string };

export type ConversationState = "active" | "booked" | "handed_off" | "unsubscribed" | "closed";

export function decide(input: {
  state: ConversationState;
  rules: RuleSignals;
  /** null when the model could not classify (declined, no key, kill switch). */
  classification: Classification | null;
  offeredSlotCount: number;
}): Decision {
  const { rules, classification: c } = input;
  const intent: Intent | undefined = c?.intent;

  // 1. Stop always stops, whatever state the lead is in.
  if (rules.unsubscribe || intent === "unsubscribe") return { kind: "unsubscribe", reason: "Asked to stop emails" };

  // 2. Already with a person, or closed: the agent stays out of it.
  if (input.state === "handed_off" || input.state === "unsubscribed" || input.state === "closed") {
    return { kind: "needs_person", reason: `Lead is ${input.state.replace("_", " ")}; a person handles any reply` };
  }

  // 3. Hand off when the rules or the model see a reason. Either is enough.
  if (rules.legal || intent === "legal") return { kind: "handoff", reason: "Mentions legal matters" };
  if (rules.angry || intent === "angry") return { kind: "handoff", reason: "Upset or calls this spam" };
  if (rules.wantsHuman || intent === "wants_human") return { kind: "handoff", reason: "Asked for a person" };
  if (rules.paymentDetails) return { kind: "handoff", reason: "Sent payment details: a person handles payments" };
  if (intent && HANDOFF_INTENTS.has(intent)) return { kind: "handoff", reason: intent };

  // 4. A booked lead's reply goes to the rep who owns the meeting.
  if (input.state === "booked") return { kind: "needs_person", reason: "Already booked; the rep follows up" };

  // 5. No classification: do not guess, give it to a person.
  if (!c) return { kind: "needs_person", reason: "Could not classify the reply" };

  switch (c.intent) {
    case "not_a_contractor":
      return { kind: "close_not_contractor" };
    case "pricing_question":
      return { kind: "deflect_pricing" };
    case "pick_time": {
      const n = Number(c.chosenOption);
      if (Number.isInteger(n) && n >= 1 && n <= input.offeredSlotCount) return { kind: "book", slotIndex: n - 1 };
      return { kind: "offer_new_times" };
    }
    case "product_question":
      return { kind: "answer_question", topics: c.topics.slice(0, 5) };
    default:
      return { kind: "needs_person", reason: c.summary ? `Unclear reply: ${c.summary.slice(0, 120)}` : "Unclear reply" };
  }
}
