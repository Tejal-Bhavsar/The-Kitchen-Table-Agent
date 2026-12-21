import { describe, expect, it } from "vitest";
import { redactSensitive, ruleSignals, type Classification } from "../../src/conversation/classify.ts";
import { decide } from "../../src/conversation/decide.ts";

const c = (intent: Classification["intent"], over: Partial<Classification> = {}): Classification => ({ intent, chosenOption: "", topics: [], summary: "", ...over });
const none = ruleSignals("");
const d = (cls: Classification | null, rules = none, state: Parameters<typeof decide>[0]["state"] = "active") => decide({ state, rules, classification: cls, offeredSlotCount: 3 });

describe("ruleSignals: plain rules on the contractor's own words", () => {
  it.each(["STOP", "stop", "Unsubscribe", "please unsubscribe me", "Stop emailing me.", "take me off your list", "Do not contact me again"])("%s → unsubscribe", (t) => expect(ruleSignals(t).unsubscribe).toBe(true));
  it.each(["My lawyer will be in touch", "I will report you to the attorney general", "this violates CAN-SPAM", "cease and desist"])("%s → legal", (t) => expect(ruleSignals(t).legal).toBe(true));
  it.each(["This is a scam", "stop spamming me", "what a ridiculous email", "leave me alone"])("%s → angry", (t) => expect(ruleSignals(t).angry).toBe(true));
  it.each(["Can I talk to a real person?", "Just call me", "Are you a bot?", "I'd rather speak with someone"])("%s → wants a human", (t) => expect(ruleSignals(t).wantsHuman).toBe(true));
  it.each(["Tuesday works", "Does it export to QuickBooks?", "What does it cost?", "Thanks, sounds good", "We stop work at 5pm", "We did 1,200 jobs in 2025"])("%s → no signal", (t) => {
    const s = ruleSignals(t);
    expect(s.unsubscribe || s.legal || s.angry || s.wantsHuman || s.paymentDetails).toBe(false);
  });
  it.each(["Here's my card 4111 1111 1111 1111", "card number is 4111-1111-1111-1111", "Just charge me", "my CVV is 123"])("%s → payment details", (t) => expect(ruleSignals(t).paymentDetails).toBe(true));
  it("removes card numbers before anything is stored or sent to a model", () => {
    expect(redactSensitive("Card 4111 1111 1111 1111, cvv 123, book Friday")).toBe("Card [card number removed], cvv [removed], book Friday");
    expect(redactSensitive("We did 1,200 jobs")).toBe("We did 1,200 jobs");
  });
});

describe("decide (D-051)", () => {
  it("stops on STOP even if the model says something else, and even after a handoff", () => {
    expect(d(c("pick_time", { chosenOption: "1" }), ruleSignals("STOP"))).toMatchObject({ kind: "unsubscribe" });
    expect(d(null, ruleSignals("unsubscribe"), "handed_off")).toMatchObject({ kind: "unsubscribe" });
  });

  it("hands off when the rules see a reason, even if the model missed it", () => {
    expect(d(c("pick_time", { chosenOption: "2" }), ruleSignals("Fine, Tuesday. But my attorney says this is illegal."))).toEqual({ kind: "handoff", reason: "Mentions legal matters" });
    expect(d(c("other"), ruleSignals("can I speak with someone"))).toEqual({ kind: "handoff", reason: "Asked for a person" });
  });

  it("hands off when the model sees a reason, even if the rules missed it", () => {
    expect(d(c("angry"))).toMatchObject({ kind: "handoff" });
    expect(d(c("wants_human"))).toMatchObject({ kind: "handoff" });
    expect(d(c("legal"))).toMatchObject({ kind: "handoff" });
  });

  it("books only a time that was actually offered", () => {
    expect(d(c("pick_time", { chosenOption: "2" }))).toEqual({ kind: "book", slotIndex: 1 });
    expect(d(c("pick_time", { chosenOption: "4" }))).toEqual({ kind: "offer_new_times" });
    expect(d(c("pick_time", { chosenOption: "" }))).toEqual({ kind: "offer_new_times" });
    expect(d(c("pick_time", { chosenOption: "two" }))).toEqual({ kind: "offer_new_times" });
  });

  it("hands payment details to a person, whatever the model says", () => {
    expect(d(c("pick_time", { chosenOption: "3" }), ruleSignals("Here's my card 4111 1111 1111 1111, book Friday"))).toEqual({ kind: "handoff", reason: "Sent payment details: a person handles payments" });
  });

  it("deflects pricing, answers product questions, closes politely for non-contractors", () => {
    expect(d(c("pricing_question"))).toEqual({ kind: "deflect_pricing" });
    expect(d(c("product_question", { topics: ["quickbooks"] }))).toEqual({ kind: "answer_question", topics: ["quickbooks"] });
    expect(d(c("not_a_contractor"))).toEqual({ kind: "close_not_contractor" });
  });

  it("gives a person anything unclear, unclassified, or for a lead that is booked, handed off or closed", () => {
    expect(d(c("other", { summary: "Says thanks" }))).toEqual({ kind: "needs_person", reason: "Unclear reply: Says thanks" });
    expect(d(null)).toMatchObject({ kind: "needs_person" });
    expect(d(c("product_question"), none, "booked")).toMatchObject({ kind: "needs_person" });
    expect(d(c("pick_time", { chosenOption: "1" }), none, "handed_off")).toMatchObject({ kind: "needs_person" });
    expect(d(c("pricing_question"), none, "closed")).toMatchObject({ kind: "needs_person" });
  });
});
