import { describe, expect, it } from "vitest";
import { calculateProfit, calculatorMetrics } from "../src/calculator/calculate-profit.js";
import { parseCalculatorConfig } from "../src/calculator/calculator-config.js";
import type { CalculatorInput } from "../src/schemas/lead.js";
import { realCalculatorConfig, repoFile } from "./fixtures.js";

const config = realCalculatorConfig();

/** Mike's calculator entry from the demo story. */
const mike: CalculatorInput = {
  trade: "fencing",
  avgJobValueUsd: 8000,
  materialCostPct: 40,
  laborCostPct: 25,
  leadsPerMonth: 40,
  costPerLeadUsd: 60,
  closeRatePct: 20,
  responseHabit: "next_day",
};

describe("calculateProfit", () => {
  it("works out Mike's numbers", () => {
    // Profit per job: 8000 x 35% = 2800. Jobs: 40 x 20% = 8. Lead spend: 40 x 60 = 2400.
    // Next-day replies keep 70%, so answering fast implies 20 / 0.7 = 28.57% close rate:
    // 11.43 jobs, 3.43 more than today, x 2800 = 9600 a month lost.
    expect(calculateProfit(mike, config)).toEqual({
      profitPerJobUsd: 2800,
      jobsPerMonth: 8,
      monthlyProfitUsd: 20000,
      fastCloseRatePct: 28.6,
      monthlyLossUsd: 9600,
      assumptionsVersion: config.version,
    });
  });

  it("shows no loss for a contractor who already answers within 5 minutes", () => {
    expect(calculateProfit({ ...mike, responseHabit: "within_5_minutes" }, config).monthlyLossUsd).toBe(0);
  });

  it("loses more the slower the contractor answers", () => {
    const habits = ["within_5_minutes", "within_1_hour", "same_day", "next_day", "longer"] as const;
    const losses = habits.map((h) => calculateProfit({ ...mike, responseHabit: h }, config).monthlyLossUsd);
    expect(losses).toEqual([...losses].sort((a, b) => a - b));
  });

  it("never claims a close rate above the cap", () => {
    const result = calculateProfit({ ...mike, closeRatePct: 50, responseHabit: "longer" }, config);
    expect(result.fastCloseRatePct).toBe(config.maxCloseRatePct);
  });

  it("shows no loss when the close rate is already above the cap", () => {
    const result = calculateProfit({ ...mike, closeRatePct: 80, responseHabit: "longer" }, config);
    expect(result.fastCloseRatePct).toBe(80);
    expect(result.monthlyLossUsd).toBe(0);
  });

  it("handles zero leads and a 0% close rate without dividing by zero", () => {
    expect(calculateProfit({ ...mike, leadsPerMonth: 0 }, config)).toMatchObject({
      jobsPerMonth: 0,
      monthlyProfitUsd: 0,
      monthlyLossUsd: 0,
    });
    expect(calculateProfit({ ...mike, closeRatePct: 0 }, config)).toMatchObject({
      jobsPerMonth: 0,
      monthlyProfitUsd: -2400,
      monthlyLossUsd: 0,
    });
  });

  it("rejects invalid input instead of calculating with it", () => {
    expect(() => calculateProfit({ ...mike, materialCostPct: 80, laborCostPct: 30 }, config)).toThrow();
    expect(() => calculateProfit({ ...mike, avgJobValueUsd: -5 }, config)).toThrow();
  });

  it("turns the result into a scoring metric with the calculator as its source", () => {
    expect(calculatorMetrics(calculateProfit(mike, config))).toEqual({
      calculatorMonthlyLossUsd: {
        value: 9600,
        source: { kind: "calculator", ref: `monthlyLossUsd@${config.version}` },
      },
    });
  });
});

describe("calculator.yaml", () => {
  const realYaml = repoFile("config/calculator.yaml");

  it("the real config file is valid and says where its numbers come from", () => {
    const cfg = parseCalculatorConfig(realYaml);
    expect(cfg.version).toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(cfg.basis.length).toBeGreaterThan(0);
  });

  it("rejects a missing response habit", () => {
    const bad = realYaml.replace(/^\s+same_day: .*$/m, "");
    expect(() => parseCalculatorConfig(bad)).toThrow(/calculator.yaml is invalid/);
  });

  it("rejects a baseline other than 1.0", () => {
    const bad = realYaml.replace("within_5_minutes: 1.0", "within_5_minutes: 0.95");
    expect(() => parseCalculatorConfig(bad)).toThrow(/baseline and must be 1.0/);
  });

  it("rejects a slower habit that keeps more than a faster one", () => {
    const bad = realYaml.replace("longer: 0.6", "longer: 0.75");
    expect(() => parseCalculatorConfig(bad)).toThrow(/"longer" cannot keep more/);
  });

  it("rejects a missing basis", () => {
    const bad = realYaml.replace(/^basis: .*$/m, "");
    expect(() => parseCalculatorConfig(bad)).toThrow(/basis/);
  });
});
