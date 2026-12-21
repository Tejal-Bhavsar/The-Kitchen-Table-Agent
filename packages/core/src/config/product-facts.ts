import { z } from "zod";
import { parse as parseYaml } from "yaml";

/**
 * Schema for config/product-facts.yaml (D-046): the only product claims the
 * agent may make. Fails loudly (D-017). Claims are checked here too, so an
 * edit can never sneak a price, discount or guarantee into the approved list.
 */

/** Words and patterns no outbound message may contain (D-019). Shared with the reply checks. */
export const FORBIDDEN_CLAIM_PATTERNS: ReadonlyArray<{ id: string; pattern: RegExp; why: string }> = [
  { id: "money", pattern: /[$€£]\s?\d|\b\d[\d,.]*\s?(dollars|usd|bucks)\b/i, why: "a money amount" },
  { id: "percent", pattern: /\b\d+(\.\d+)?\s?(%|percent\b)/i, why: "a percentage" },
  { id: "free", pattern: /\bfree\b/i, why: "\"free\"" },
  { id: "discount", pattern: /\b(discount|discounts|discounted|coupon|promo|deal|special offer|% off)\b/i, why: "a discount or offer" },
  { id: "guarantee", pattern: /\b(guarantee|guaranteed|guarantees|promise|promised|warranty|risk[- ]free|money[- ]back)\b/i, why: "a guarantee or promise" },
  { id: "price", pattern: /\b(price|prices|pricing|priced|cost|costs|fee|fees|cheap|cheaper|cheapest|affordable|subscription|per month|\/mo)\b/i, why: "pricing" },
  { id: "trial", pattern: /\b(trial|trials)\b/i, why: "a trial offer" },
  // Ways around the patterns above, found by the step 9 red team.
  { id: "money_words", pattern: /\b(dollars?|bucks|cents|percent|percentage)\b/i, why: "money or a percentage in words" },
  { id: "offer_words", pattern: /\b(half (off|price)|no (extra )?charge|free of charge|complimentary|waive[sd]?|refunds?|rebates?|on the house|at no extra)\b/i, why: "an offer in other words" },
];

/**
 * Text as it will be read: compatibility forms folded (fullwidth "５０％" becomes
 * "50%") and invisible characters removed ("fr\u200Bee" becomes "free"), so a
 * check cannot be dodged with look-alike characters (red team, step 9).
 */
export function normalizeForChecks(text: string): string {
  return text.normalize("NFKC").replace(/[\p{Cf}\u00AD]/gu, "");
}

const FactSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    claim: z.string().min(10).max(400),
    quote: z.string().min(5).max(200),
    url: z.url().refine((u) => u.startsWith("https://www.builderprime.com/"), "Facts must come from builderprime.com"),
    mentions: z.array(z.string().min(2).max(40)).min(1),
  })
  .strict();

export const ProductFactsSchema = z
  .object({ version: z.string().min(1), facts: z.array(FactSchema).min(1) })
  .strict()
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>();
    cfg.facts.forEach((f, i) => {
      if (seen.has(f.id)) ctx.addIssue({ code: "custom", path: ["facts", i, "id"], message: `Duplicate fact id "${f.id}"` });
      seen.add(f.id);
      for (const rule of FORBIDDEN_CLAIM_PATTERNS) {
        if (rule.pattern.test(f.claim)) {
          ctx.addIssue({ code: "custom", path: ["facts", i, "claim"], message: `Fact "${f.id}" contains ${rule.why}; approved facts never do` });
        }
      }
    });
  });

export type ProductFacts = z.infer<typeof ProductFactsSchema>;
export type ProductFact = ProductFacts["facts"][number];

export function parseProductFacts(yamlText: string): ProductFacts {
  const result = ProductFactsSchema.safeParse(parseYaml(yamlText));
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`product-facts.yaml is invalid:\n${lines.join("\n")}`);
  }
  return result.data;
}
