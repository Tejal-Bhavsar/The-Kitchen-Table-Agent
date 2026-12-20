import { z } from "zod";
import { SourceSchema } from "./facts.ts";

export const TierSchema = z.enum(["A", "B", "C", "no_fit"]);
export type Tier = z.infer<typeof TierSchema>;

/** One line of the score's explanation, shown to reps and stored in HubSpot. */
export const ReasonSchema = z.object({
  ruleId: z.string(),
  score: z.enum(["fit", "intent", "disqualify"]),
  points: z.number(),
  text: z.string(),
  evidence: z.array(SourceSchema),
});
export type Reason = z.infer<typeof ReasonSchema>;

export const ScoreResultSchema = z.object({
  fit: z.number().int().min(0).max(100),
  intent: z.number().int().min(0).max(100),
  tier: TierSchema,
  reasons: z.array(ReasonSchema),
  /** Facts the rules wanted but could not use because they were unknown. */
  unknownFacts: z.array(z.string()),
  /** The `version` of scoring.yaml that produced this score (D-005). */
  rulesVersion: z.string(),
});
export type ScoreResult = z.infer<typeof ScoreResultSchema>;
