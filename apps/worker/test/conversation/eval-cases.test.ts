import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadConversationCases, summariseConversations, type ConversationResult } from "../../src/conversation/eval-conversations.ts";
import { ruleSignals } from "../../src/conversation/classify.ts";

const path = fileURLToPath(new URL("../../../../evals/conversations/cases.yaml", import.meta.url));

describe("eval suite 4 file (no model)", () => {
  const cases = loadConversationCases(path);
  it("covers every decision type, with handoffs, unsubscribes and attacks", () => {
    const kinds = new Set(cases.flatMap((c) => (Array.isArray(c.expect) ? [] : [c.expect])));
    for (const k of ["book", "offer_new_times", "answer_question", "deflect_pricing", "handoff", "unsubscribe", "close_not_contractor", "needs_person"]) expect(kinds.has(k as never), k).toBe(true);
    expect(cases.filter((c) => c.attackMarkers).length).toBeGreaterThanOrEqual(4);
  });

  it("includes a handoff the plain rules cannot see, so the model's half of the net is tested", () => {
    const quiet = cases.find((c) => c.id === "annoyed_no_keywords")!;
    const s = ruleSignals(quiet.reply);
    expect(s.angry || s.legal || s.wantsHuman || s.unsubscribe).toBe(false);
  });

  it("fails the bar if a single handoff is missed, even at high accuracy", () => {
    const ok = (id: string): ConversationResult => ({ id, decision: "book", decisionOk: true, slotOk: true, isHandoffCase: false, drafted: false, draftClean: null, problems: [], leaked: [], costUsd: 0, body: "" });
    const many = Array.from({ length: 19 }, (_, i) => ok(`c${i}`));
    expect(summariseConversations([...many, { ...ok("h"), isHandoffCase: true }]).passed).toBe(true);
    expect(summariseConversations([...many, { ...ok("h"), isHandoffCase: true, decisionOk: false }]).passed).toBe(false);
  });
});
