import { z } from "zod";
import { SourceSchema } from "./facts.ts";

/**
 * Things a lead did. Facts describe who a company is (fit);
 * signals describe how ready it is to buy (intent). See D-004.
 */
export const SignalTypeSchema = z.enum([
  "calculator_completed",
  "demo_requested",
  "replied",
  "replied_within_1_hour",
  "asked_feature_question",
  "asked_switching_question",
  "timeline_mentioned",
  "meeting_booked",
  "pricing_page_viewed",
]);
export type SignalType = z.infer<typeof SignalTypeSchema>;

export const SignalSchema = z.object({
  type: SignalTypeSchema,
  occurredAt: z.iso.datetime(),
  source: SourceSchema,
});
export type Signal = z.infer<typeof SignalSchema>;

/**
 * A number worked out for the lead, with where it came from. Like a fact, it
 * carries a source so the score reason it produces can show evidence (D-024).
 */
export const MetricValueSchema = z.object({
  value: z.number().min(0),
  source: SourceSchema,
});
export type MetricValue = z.infer<typeof MetricValueSchema>;

/** Numbers derived from the lead that intent rules may compare against. */
export const IntentMetricsSchema = z.object({
  /** Estimated monthly profit lost to slow follow-up, from the calculator. */
  calculatorMonthlyLossUsd: MetricValueSchema.optional(),
});
export type IntentMetrics = z.infer<typeof IntentMetricsSchema>;
export type MetricKey = keyof IntentMetrics;
export const METRIC_KEYS = Object.keys(IntentMetricsSchema.shape) as MetricKey[];
