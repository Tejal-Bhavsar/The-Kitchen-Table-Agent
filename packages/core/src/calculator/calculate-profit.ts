import { CalculatorInputSchema, type CalculatorInput } from "../schemas/lead.ts";
import type { IntentMetrics } from "../schemas/signals.ts";
import type { CalculatorConfig } from "./calculator-config.ts";

/** What the job profit calculator shows a contractor. Money in whole US dollars. */
export interface ProfitResult {
  /** Job value minus materials and labor. */
  profitPerJobUsd: number;
  /** Leads times close rate. May be fractional: it is an average month. */
  jobsPerMonth: number;
  /** Profit from those jobs, minus what the leads cost to buy. */
  monthlyProfitUsd: number;
  /** Close rate the assumptions say they would reach answering within 5 minutes. */
  fastCloseRatePct: number;
  /** Extra profit a month at that faster close rate: the cost of slow follow-up. */
  monthlyLossUsd: number;
  /** More jobs (in %) assumed from answering within 5 minutes, before the cap. */
  upliftPct: number;
  /** Who set that assumption: the contractor on the slider, or calculator.yaml. */
  upliftChosenBy: "contractor" | "default";
  /** Version of calculator.yaml used, so a number can always be traced (D-025). */
  assumptionsVersion: string;
}

const round = (n: number) => Math.round(n);
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Job profit calculator maths. Pure: same input and assumptions, same result.
 *
 * Slow follow-up is modelled as keeping only part of the close rate the
 * contractor would reach by answering within 5 minutes (calculator.yaml).
 * Lead cost does not change with speed, so the loss is just the extra jobs
 * times profit per job.
 */
export function calculateProfit(input: CalculatorInput, config: CalculatorConfig): ProfitResult {
  const c = CalculatorInputSchema.parse(input);

  const marginPct = 100 - c.materialCostPct - c.laborCostPct;
  const profitPerJob = (c.avgJobValueUsd * marginPct) / 100;

  const jobsPerMonth = (c.leadsPerMonth * c.closeRatePct) / 100;
  const leadSpend = c.leadsPerMonth * c.costPerLeadUsd;
  const monthlyProfit = jobsPerMonth * profitPerJob - leadSpend;

  const chosen = c.fasterReplyUpliftPct !== undefined;
  const upliftPct = chosen ? c.fasterReplyUpliftPct! : defaultUpliftPct(c.responseHabit, config);
  // Never assume a faster reply makes the close rate worse, and never above the cap.
  const fastCloseRatePct = Math.max(c.closeRatePct, Math.min(c.closeRatePct * (1 + upliftPct / 100), config.maxCloseRatePct));
  const fastJobsPerMonth = (c.leadsPerMonth * fastCloseRatePct) / 100;
  const monthlyLoss = (fastJobsPerMonth - jobsPerMonth) * profitPerJob;

  return {
    profitPerJobUsd: round(profitPerJob),
    jobsPerMonth: round1(jobsPerMonth),
    monthlyProfitUsd: round(monthlyProfit),
    fastCloseRatePct: round1(fastCloseRatePct),
    monthlyLossUsd: round(monthlyLoss),
    upliftPct: round1(upliftPct),
    upliftChosenBy: chosen ? "contractor" : "default",
    assumptionsVersion: config.version,
  };
}

/**
 * The default assumption for a response habit, from calculator.yaml: keeping
 * 70% of the 5-minute close rate means answering fast wins 1/0.7 - 1 = 42.9% more.
 */
export function defaultUpliftPct(habit: CalculatorInput["responseHabit"], config: CalculatorConfig): number {
  return (1 / config.closeRateRetained[habit] - 1) * 100;
}

/** The calculator result as intent metrics, with the calculator as the source (D-024). */
export function calculatorMetrics(result: ProfitResult): IntentMetrics {
  return {
    calculatorMonthlyLossUsd: {
      value: result.monthlyLossUsd,
      source: { kind: "calculator", ref: `monthlyLossUsd@${result.assumptionsVersion}${result.upliftChosenBy === "contractor" ? "+contractor-assumption" : ""}` },
    },
  };
}
