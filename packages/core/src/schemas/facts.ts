import { z } from "zod";
import { TradeSchema } from "./trade.ts";

/**
 * Where a fact came from. Every known fact must carry one (D-003):
 * a rep reading the score can always check the evidence.
 */
export const SourceSchema = z.object({
  kind: z.enum(["form", "calculator", "website", "conversation"]),
  /** Form field name, calculator field, page URL, or message id. */
  ref: z.string().min(1),
  /** Short supporting text, when the source is a page or a message. */
  quote: z.string().max(300).optional(),
});
export type Source = z.infer<typeof SourceSchema>;

/**
 * A fact is either known (with value, source and confidence) or unknown
 * (with the reason). The model is told that "unknown" is always allowed and
 * guessing is not.
 */
export const factOf = <T extends z.ZodType>(value: T) =>
  z.discriminatedUnion("status", [
    z.object({
      status: z.literal("known"),
      value,
      source: SourceSchema,
      confidence: z.number().min(0).max(1),
    }),
    z.object({
      status: z.literal("unknown"),
      reason: z.string().min(1).max(200),
    }),
  ]);

export const CurrentToolSchema = z.object({
  category: z.enum(["none", "paper", "spreadsheet", "competitor", "general_crm", "other"]),
  name: z.string().max(100).optional(),
});

/** Everything the scoring rules may read about a company. */
export const CompanyFactsSchema = z.object({
  trade: factOf(TradeSchema),
  isContractorBusiness: factOf(z.boolean()),
  crewCount: factOf(z.number().int().min(0).max(10_000)),
  locationCount: factOf(z.number().int().min(1).max(10_000)),
  isFranchise: factOf(z.boolean()),
  country: factOf(z.string().length(2)),
  currentTool: factOf(CurrentToolSchema),
  leadsPerMonth: factOf(z.number().int().min(0)),
  avgJobValueUsd: factOf(z.number().positive()),
});
export type CompanyFacts = z.infer<typeof CompanyFactsSchema>;
export type FactKey = keyof CompanyFacts;
export const FACT_KEYS = Object.keys(CompanyFactsSchema.shape) as FactKey[];
