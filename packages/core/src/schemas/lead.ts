import { z } from "zod";
import { TradeSchema } from "./trade.ts";

/** How quickly the contractor says they usually answer their own leads. */
export const ResponseHabitSchema = z.enum([
  "within_5_minutes",
  "within_1_hour",
  "same_day",
  "next_day",
  "longer",
]);
export type ResponseHabit = z.infer<typeof ResponseHabitSchema>;

/** What the contractor typed into the job profit calculator. */
export const CalculatorInputSchema = z.object({
  trade: TradeSchema,
  avgJobValueUsd: z.number().positive().max(1_000_000),
  materialCostPct: z.number().min(0).max(100),
  laborCostPct: z.number().min(0).max(100),
  leadsPerMonth: z.number().int().min(0).max(100_000),
  costPerLeadUsd: z.number().min(0).max(10_000),
  closeRatePct: z.number().min(0).max(100),
  responseHabit: ResponseHabitSchema,
  /**
   * How many more jobs (in %) the contractor thinks they would win by answering
   * within 5 minutes, set on the page's slider (D-058). Missing: the default
   * from calculator.yaml for their response habit.
   */
  fasterReplyUpliftPct: z.number().min(0).max(200).optional(),
  /**
   * Asked on the form because real contractor websites almost never say them
   * (real-site eval, D-070). Optional: unanswered stays unknown, never guessed.
   */
  crewCount: z.number().int().min(0).max(10_000).optional(),
  /** Same categories as the currentTool fact (CurrentToolSchema). */
  currentTool: z.enum(["none", "paper", "spreadsheet", "competitor", "general_crm", "other"]).optional(),
}).refine((c) => c.materialCostPct + c.laborCostPct <= 100, {
  message: "Material and labor cost together cannot exceed 100% of the job value",
  path: ["laborCostPct"],
});
export type CalculatorInput = z.infer<typeof CalculatorInputSchema>;

/**
 * A lead as it reaches us from the website form, before any research.
 * Consent to be contacted is required: without it the agent sends nothing (D-009, D-010).
 */
export const LeadSubmissionSchema = z.object({
  hubspotContactId: z.string().min(1),
  submittedAt: z.iso.datetime(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100).optional(),
  email: z.email(),
  phone: z.string().trim().max(40).optional(),
  companyName: z.string().trim().min(1).max(200),
  companyWebsite: z.url().optional(),
  consentToContact: z.literal(true),
  source: z.enum(["profit_calculator", "demo_form", "other"]),
  calculator: CalculatorInputSchema.optional(),
  /** Ticked "I'd like a walkthrough" on the form: a buying signal (D-004). */
  wantsWalkthrough: z.boolean().optional(),
});
export type LeadSubmission = z.infer<typeof LeadSubmissionSchema>;
