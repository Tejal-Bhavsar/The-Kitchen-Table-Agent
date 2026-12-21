import { describe, expect, it } from "vitest";
import { FORBIDDEN_CLAIM_PATTERNS, parseProductFacts } from "../src/config/product-facts.ts";
import { repoFile } from "./fixtures.ts";

const yaml = repoFile("config/product-facts.yaml");

describe("product-facts.yaml (D-046)", () => {
  it("the real file is valid, every fact sourced from builderprime.com", () => {
    const f = parseProductFacts(yaml);
    expect(f.facts.length).toBeGreaterThanOrEqual(10);
    for (const fact of f.facts) expect(fact.url.startsWith("https://www.builderprime.com/")).toBe(true);
  });

  it("knows QuickBooks is export, never claims two-way sync", () => {
    const qb = parseProductFacts(yaml).facts.find((f) => f.id === "quickbooks")!;
    expect(qb.claim).toMatch(/exports/);
    expect(qb.claim).not.toMatch(/two-way|sync/i);
  });

  it.each([
    ["a price", "Builder Prime costs $199 a month."],
    ["a percentage", "Customers close 68% more jobs."],
    ["free", "Setup is free."],
    ["a guarantee", "We guarantee more sales."],
    ["a discount", "Ask about our discount."],
    ["a trial", "Start a trial today."],
  ])("rejects an approved claim with %s", (_, claim) => {
    const bad = yaml.replace(
      'claim: "It tracks leads and automates follow-ups."',
      `claim: "${claim}"`,
    );
    expect(() => parseProductFacts(bad)).toThrow(/approved facts never do/);
  });

  it("rejects a fact from another website", () => {
    const bad = yaml.replace("url: https://www.builderprime.com/features\n", "url: https://competitor.example/features\n");
    expect(() => parseProductFacts(bad)).toThrow(/builderprime.com/);
  });

  it("the forbidden patterns catch the obvious and leave ordinary words alone", () => {
    const hit = (s: string) => FORBIDDEN_CLAIM_PATTERNS.some((r) => r.pattern.test(s));
    for (const s of ["$500", "20% off", "it's free", "100 percent", "pricing starts", "risk-free"]) expect(hit(s)).toBe(true);
    for (const s of ["freedom", "your crews", "We'd love to show you", "estimates on site"]) expect(hit(s)).toBe(false);
  });
});
