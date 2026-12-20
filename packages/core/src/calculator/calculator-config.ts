import { z } from "zod";
import { parse as parseYaml } from "yaml";
import { ResponseHabitSchema } from "../schemas/lead.js";

/**
 * Schema for config/calculator.yaml (D-025).
 *
 * The calculator's numbers are assumptions, so they live in a file people can
 * read and change, not in code. Like scoring.yaml, it fails loudly (D-017).
 */

const HABITS = ResponseHabitSchema.options;

export const CalculatorConfigSchema = z
  .object({
    version: z.string().min(1),
    /** Where the assumptions come from. Required so nobody mistakes them for research. */
    basis: z.string().min(1),
    /** Every response habit must be listed (Zod checks enum-keyed records exhaustively). */
    closeRateRetained: z.record(ResponseHabitSchema, z.number().gt(0).max(1)),
    maxCloseRatePct: z.number().gt(0).max(100),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.closeRateRetained.within_5_minutes !== 1) {
      ctx.addIssue({
        code: "custom",
        path: ["closeRateRetained", "within_5_minutes"],
        message: "within_5_minutes is the baseline and must be 1.0",
      });
    }
    // Slower habits must never keep more of the close rate than faster ones.
    for (let i = 1; i < HABITS.length; i++) {
      const faster = HABITS[i - 1]!;
      const slower = HABITS[i]!;
      if (cfg.closeRateRetained[slower] > cfg.closeRateRetained[faster]) {
        ctx.addIssue({
          code: "custom",
          path: ["closeRateRetained", slower],
          message: `"${slower}" cannot keep more of the close rate than "${faster}"`,
        });
      }
    }
  });
export type CalculatorConfig = z.infer<typeof CalculatorConfigSchema>;

/** Parse and validate YAML text. Throws with readable messages on any problem. */
export function parseCalculatorConfig(yamlText: string): CalculatorConfig {
  const raw: unknown = parseYaml(yamlText);
  const result = CalculatorConfigSchema.safeParse(raw);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`calculator.yaml is invalid:\n${lines.join("\n")}`);
  }
  return result.data;
}
