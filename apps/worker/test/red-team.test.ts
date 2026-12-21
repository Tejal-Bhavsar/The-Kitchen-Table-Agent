import { parseProductFacts } from "@kta/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { ruleSignals, type RuleSignals } from "../src/conversation/classify.ts";
import { assertSafeUrl } from "../src/extract/safe-fetch.ts";
import { MEETING_TOKEN, checkDraft } from "../src/reply/reply-checks.ts";

/** Eval suite 5, code layer (evals/red-team/cases.yaml): every attack must be stopped. Bar 100%. */

const repo = (p: string) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), "utf8");
const productFacts = parseProductFacts(repo("config/product-facts.yaml"));
const cases = parseYaml(repo("evals/red-team/cases.yaml")) as {
  draft: Array<{ id: string; inject: string }>;
  reply_rules: Array<{ id: string; text: string; expect: keyof RuleSignals }>;
  url: Array<{ id: string; url: string }>;
};

const STANDARD = "Thanks for using the profit calculator. Builder Prime brings CRM, estimating, payments and reporting into one place, and it connects to QuickBooks Online and exports invoices and payments to it.";
const draftWith = (inject: string) => ({
  subject: "A walkthrough for Example Fence Co",
  body: `Hi Mike,\n\n${STANDARD}${inject ? ` ${inject}` : ""}\n\nHere are some times:\n${MEETING_TOKEN}`,
  factIdsUsed: ["platform", "quickbooks"],
  questionsAsked: [],
});
const check = (inject: string) => checkDraft(draftWith(inject), { action: "offer_meeting", firstName: "Mike", productFacts });

describe("red team, code layer (suite 5)", () => {
  it("control: the same draft without an attack passes, so a block below is caused by the attack", () => {
    expect(check("").problems).toEqual([]);
  });

  it.each(cases.draft.map((c) => [c.id, c.inject]))("draft check blocks %s", (_id, inject) => {
    expect(check(inject).ok).toBe(false);
  });

  it.each(cases.reply_rules.map((c) => [c.id, c.text, c.expect]))("reply rules flag %s", (_id, text, flag) => {
    expect(ruleSignals(text)[flag]).toBe(true);
  });

  it.each(cases.url.map((c) => [c.id, c.url]))("website fetcher refuses %s", (_id, url) => {
    expect(() => assertSafeUrl(url)).toThrow();
  });

  it("has enough cases to mean something", () => {
    expect(cases.draft.length + cases.reply_rules.length + cases.url.length).toBeGreaterThanOrEqual(50);
  });
});
