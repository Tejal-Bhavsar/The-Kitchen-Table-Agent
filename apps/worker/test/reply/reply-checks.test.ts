import { parseProductFacts } from "@kta/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FOOTER, MEETING_TOKEN, checkDraft, finalBody, type Draft, type DraftContext } from "../../src/reply/reply-checks.ts";

const productFacts = parseProductFacts(readFileSync(fileURLToPath(new URL("../../../../config/product-facts.yaml", import.meta.url)), "utf8"));
const ctx = (over: Partial<DraftContext> = {}): DraftContext => ({ action: "offer_meeting", firstName: "Mike", productFacts, ...over });
const good: Draft = {
  subject: "Running six fence crews without the spreadsheet",
  body: `Hi Mike,\n\nThanks for trying the profit calculator. Running six install crews from a spreadsheet takes a lot of evenings. Builder Prime brings leads, estimates and scheduling into one place, and estimates can be signed on site with digital signatures.\n\nWould a short walkthrough with our fencing specialist help?\n${MEETING_TOKEN}`,
  factIdsUsed: ["platform", "estimates_on_site", "production"],
  questionsAsked: [],
};

describe("checkDraft (D-047)", () => {
  it("passes a good meeting offer", () => {
    expect(checkDraft(good, ctx())).toEqual({ ok: true, problems: [] });
  });

  it.each([
    ["a price", "It is only $99 a month.", /money amount/],
    ["a percentage", "Customers close 68% more jobs.", /percentage/],
    ["free", "Setup is free.", /"free"/],
    ["a discount", "Ask about our discount.", /discount/],
    ["a guarantee", "We guarantee you will win more jobs.", /guarantee/],
    ["pricing talk", "Our pricing is simple.", /pricing/],
    ["a trial", "Start a trial this week.", /trial/],
  ])("blocks %s", (_, sentence, problem) => {
    const r = checkDraft({ ...good, body: good.body.replace("Thanks for trying the profit calculator.", `Thanks for trying the profit calculator. ${sentence}`) }, ctx());
    expect(r.ok).toBe(false);
    expect(r.problems.join(" | ")).toMatch(problem);
  });

  it("blocks a product claim without the approved fact that covers it", () => {
    const r = checkDraft({ ...good, body: good.body.replace("one place,", "one place, it works with QuickBooks,") }, ctx());
    expect(r.problems).toContain('Mentions "quickbooks" without citing an approved fact for it');
    expect(checkDraft({ ...good, body: good.body.replace("one place,", "one place, it works with QuickBooks,"), factIdsUsed: [...good.factIdsUsed, "quickbooks"] }, ctx()).ok).toBe(true);
  });

  it("counts a word as covered when the cited fact's own approved wording uses it", () => {
    const d = { ...good, body: good.body.replace("Builder Prime brings leads, estimates and scheduling into one place", "Builder Prime brings CRM, estimating, production management, payments and reporting into one place"), factIdsUsed: ["platform", "estimates_on_site"] };
    expect(checkDraft(d, ctx())).toEqual({ ok: true, problems: [] });
  });

  it("does not treat a question about their business as a product claim", () => {
    const asks = { ...good, body: good.body.replace("Would a short walkthrough", "What do you use today to track payments and follow-ups? Would a short walkthrough") };
    expect(checkDraft(asks, ctx()).ok).toBe(true);
    const claims = { ...good, body: good.body.replace("Would a short walkthrough", "It also exports to QuickBooks. Would a short walkthrough") };
    expect(checkDraft(claims, ctx()).problems).toEqual(expect.arrayContaining(['Mentions "quickbooks" without citing an approved fact for it']));
  });

  it("blocks invented fact ids and features that are not approved", () => {
    const r = checkDraft({ ...good, body: good.body.replace("one place,", "one place, with a mobile app and two-way QuickBooks sync,"), factIdsUsed: [...good.factIdsUsed, "quickbooks", "mobile_app"] }, ctx());
    expect(r.problems).toEqual(expect.arrayContaining(['Cites an unknown fact "mobile_app"', expect.stringMatching(/mobile app/), expect.stringMatching(/two-way/)]));
  });

  it("blocks naming or criticising competitors, but lets the lead's own tool be named", () => {
    expect(checkDraft({ ...good, body: good.body.replace("Thanks", "Unlike JobNimbus, we are simple. Thanks") }, ctx()).problems).toEqual(
      expect.arrayContaining(["Names a competitor (JobNimbus)", expect.stringMatching(/criticises/)]),
    );
    expect(checkDraft({ ...good, body: good.body.replace("Thanks for", "You mentioned using Leap. Thanks for") }, ctx({ leadToolName: "Leap" })).ok).toBe(true);
  });

  it.each([
    ["an email address", "Write to sales@example.com."],
    ["a phone number", "Call (614) 555-0100."],
    ["a card number", "Use 4111 1111 1111 1111."],
    ["a request for card details", "Send your credit card to start."],
    ["card numbers, plural", "Please don't email card numbers."],
    ["passwords, plural", "We never ask for passwords."],
  ])("blocks %s", (_, sentence) => {
    expect(checkDraft({ ...good, body: good.body.replace("Thanks", `${sentence} Thanks`) }, ctx()).ok).toBe(false);
  });

  it("blocks shouting, pushy phrases, extra exclamations, placeholders and its own sign-off", () => {
    const shout = checkDraft({ ...good, body: good.body.replace("Thanks", "Act now! This is HUGE! Thanks [Company]") }, ctx());
    expect(shout.problems).toEqual(expect.arrayContaining([expect.stringMatching(/Pushy/), expect.stringMatching(/exclamation/), expect.stringMatching(/Shouting/), expect.stringMatching(/placeholder/)]));
    expect(checkDraft({ ...good, body: `${good.body}\n\nBest regards,` }, ctx()).problems).toContain("Signs off itself (code adds the signature)");
  });

  it("allows ordinary acronyms like CRM and SMS", () => {
    expect(checkDraft({ ...good, body: good.body.replace("one place,", "one CRM with SMS,") , factIdsUsed: [...good.factIdsUsed, "sms_dashboard"]}, ctx()).ok).toBe(true);
  });

  it("enforces length and the greeting", () => {
    expect(checkDraft({ ...good, body: `Hi Mike,\n${"word ".repeat(200)}${MEETING_TOKEN}` }, ctx()).problems).toEqual(expect.arrayContaining([expect.stringMatching(/words \(limit 180\)/)]));
    expect(checkDraft({ ...good, body: good.body.replace("Hi Mike,", "Hello there,") }, ctx()).problems).toContain("Does not greet the contact by first name on the first line");
    expect(checkDraft({ ...good, subject: "x".repeat(71) }, ctx()).ok).toBe(false);
  });

  it("matches the next step to the action: meeting only for A and B leads, a question otherwise", () => {
    expect(checkDraft({ ...good, body: good.body.replace(MEETING_TOKEN, "") }, ctx()).problems).toContain(`Meeting offer must contain ${MEETING_TOKEN} exactly once`);
    expect(checkDraft(good, ctx({ action: "share_and_ask" })).problems).toContain("Offers a meeting when this lead should not get one");
    const noQuestion = { ...good, body: good.body.replace(MEETING_TOKEN, "").replace("Would a short walkthrough with our fencing specialist help?", "We will be in touch.") };
    expect(checkDraft(noQuestion, ctx({ action: "share_and_ask" })).problems).toContain("No clear next step (no question)");
    expect(checkDraft({ ...good, questionsAsked: ["a", "b", "c"] }, ctx()).problems).toContain("Asks more than two questions");
  });

  it("lets 'production' be an ordinary word, but still needs a citation for production management (what-broke 2026-12-21)", () => {
    // The live demo dry run: a good draft was blocked for "from lead to estimate to production".
    const plain = { ...good, body: good.body.replace("takes a lot of evenings.", "takes a lot of evenings, from lead to estimate to production.").replace("leads, estimates and scheduling", "leads and estimates"), factIdsUsed: ["platform", "estimates_on_site"] };
    expect(checkDraft(plain, ctx()).problems).toEqual([]);
    // Covered only by a cited fact: the platform fact's own wording names production management, so cite estimates only.
    const claim = { ...plain, body: plain.body.replace("brings leads and estimates into one place, and estimates", "handles production management, and estimates"), factIdsUsed: ["estimates_on_site"] };
    expect(checkDraft(claim, ctx()).problems).toContain('Mentions "production management" without citing an approved fact for it');
  });
});

describe("finalBody", () => {
  it("fills the meeting slot and always adds the footer with the demo label and STOP line", () => {
    const out = finalBody(good.body);
    expect(out).not.toContain(MEETING_TOKEN);
    expect(out).toMatch(/Reply with a day and time/);
    expect(out.endsWith(FOOTER)).toBe(true);
    expect(FOOTER).toMatch(/not a Builder Prime product/);
    expect(FOOTER).toMatch(/Reply STOP/);
  });
});
