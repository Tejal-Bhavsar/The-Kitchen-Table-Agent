import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { scoreLead } from "../src/scoring/score-lead.ts";
import { TierSchema } from "../src/schemas/score.ts";
import { SignalTypeSchema, type IntentMetrics } from "../src/schemas/signals.ts";
import { makeFacts, realScoringConfig, repoFile, signal } from "./fixtures.ts";

/** Eval suite 1 (docs/safety.md): every case in evals/scoring/cases.yaml must pass. */

const CaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/),
  about: z.string().min(1),
  facts: z.record(z.string(), z.unknown()),
  signals: z.array(SignalTypeSchema).default([]),
  metrics: z.object({ calculatorMonthlyLossUsd: z.number().min(0).optional() }).strict().default({}),
  expect: z.object({
    fit: z.number().int(),
    intent: z.number().int(),
    tier: TierSchema,
    disqualifiedBy: z.array(z.string()).optional(),
  }),
});
const FileSchema = z.object({ cases: z.array(CaseSchema).min(1) });

const { cases } = FileSchema.parse(parseYaml(repoFile("evals/scoring/cases.yaml")));
const config = realScoringConfig();

describe("eval suite 1: scoring", () => {
  it("has unique case ids", () => {
    const ids = cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const c of cases) {
    it(`${c.id}: ${c.about}`, () => {
      const metrics: IntentMetrics =
        c.metrics.calculatorMonthlyLossUsd === undefined
          ? {}
          : {
              calculatorMonthlyLossUsd: {
                value: c.metrics.calculatorMonthlyLossUsd,
                source: { kind: "calculator", ref: "monthlyLossUsd" },
              },
            };
      const result = scoreLead(makeFacts(c.facts), c.signals.map((s) => signal(s)), metrics, config);

      expect({ fit: result.fit, intent: result.intent, tier: result.tier }).toEqual({
        fit: c.expect.fit,
        intent: c.expect.intent,
        tier: c.expect.tier,
      });
      const disqualifiedBy = result.reasons.filter((r) => r.score === "disqualify").map((r) => r.ruleId);
      expect(disqualifiedBy).toEqual(c.expect.disqualifiedBy ?? []);
    });
  }
});
