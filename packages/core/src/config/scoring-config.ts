import { z } from "zod";
import { parse as parseYaml } from "yaml";
import { FACT_KEYS, type FactKey } from "../schemas/facts.ts";
import { METRIC_KEYS, SignalTypeSchema, type MetricKey } from "../schemas/signals.ts";

/**
 * Schema for config/scoring.yaml (D-005).
 *
 * Revenue Operations edits the YAML; this schema is the safety net. It is
 * checked when the worker starts and in CI, so a typo fails loudly instead
 * of silently scoring every lead as zero.
 */

const FactKeySchema = z.enum(FACT_KEYS as [FactKey, ...FactKey[]]);
const MetricKeySchema = z.enum(METRIC_KEYS as [MetricKey, ...MetricKey[]]);
const Scalar = z.union([z.string(), z.number(), z.boolean()]);

const base = {
  fact: FactKeySchema,
  /** For facts whose value is an object, e.g. currentTool.category. */
  field: z.string().optional(),
};

export const ConditionSchema = z.discriminatedUnion("op", [
  z.object({ ...base, op: z.literal("in"), values: z.array(Scalar).min(1) }),
  z.object({ ...base, op: z.literal("not_in"), values: z.array(Scalar).min(1) }),
  z.object({ ...base, op: z.literal("eq"), value: Scalar }),
  z.object({ ...base, op: z.literal("gte"), value: z.number() }),
  z.object({ ...base, op: z.literal("lte"), value: z.number() }),
  z.object({ ...base, op: z.literal("between"), min: z.number(), max: z.number() }),
]);
export type Condition = z.infer<typeof ConditionSchema>;

const RuleId = z.string().regex(/^[a-z0-9_]+$/, "Rule ids use lowercase letters, digits and underscores");

export const FitRuleSchema = z.object({
  id: RuleId,
  when: ConditionSchema,
  points: z.number().int().min(-100).max(100),
  reason: z.string().min(1),
});

export const DisqualifyRuleSchema = z.object({
  id: RuleId,
  when: ConditionSchema,
  reason: z.string().min(1),
});

export const IntentRuleSchema = z.union([
  z.object({
    id: RuleId,
    signal: SignalTypeSchema,
    points: z.number().int().min(0).max(100),
    reason: z.string().min(1),
  }),
  z.object({
    id: RuleId,
    metric: MetricKeySchema,
    op: z.literal("gte"),
    value: z.number(),
    points: z.number().int().min(0).max(100),
    reason: z.string().min(1),
  }),
]);

export const TierRuleSchema = z.object({
  tier: z.enum(["A", "B", "C"]),
  fitMin: z.number().int().min(0).max(100),
  intentMin: z.number().int().min(0).max(100),
});

export const ScoringConfigSchema = z
  .object({
    version: z.string().min(1),
    disqualify: z.array(DisqualifyRuleSchema),
    fit: z.array(FitRuleSchema).min(1),
    intent: z.array(IntentRuleSchema).min(1),
    /** Checked top to bottom; the first match wins. The last must catch everything. */
    tiers: z.array(TierRuleSchema).min(1),
  })
  .superRefine((cfg, ctx) => {
    const ids = [...cfg.disqualify, ...cfg.fit, ...cfg.intent].map((r) => r.id);
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) ctx.addIssue({ code: "custom", message: `Duplicate rule id "${id}"` });
      seen.add(id);
    }
    const last = cfg.tiers.at(-1);
    if (last && (last.fitMin !== 0 || last.intentMin !== 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["tiers"],
        message: "The last tier must have fitMin 0 and intentMin 0 so every lead gets a tier",
      });
    }
  });
export type ScoringConfig = z.infer<typeof ScoringConfigSchema>;

/** Parse and validate YAML text. Throws with readable messages on any problem. */
export function parseScoringConfig(yamlText: string): ScoringConfig {
  const raw: unknown = parseYaml(yamlText);
  const result = ScoringConfigSchema.safeParse(raw);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`scoring.yaml is invalid:\n${lines.join("\n")}`);
  }
  return result.data;
}
