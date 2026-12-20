import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCalculatorConfig } from "../src/calculator/calculator-config.js";
import { parseScoringConfig } from "../src/config/scoring-config.js";
import { CompanyFactsSchema, FACT_KEYS, type CompanyFacts, type Source } from "../src/schemas/facts.js";
import type { Signal, SignalType } from "../src/schemas/signals.js";

/** Read a file relative to the repository root. */
export const repoFile = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

export const realScoringConfig = () => parseScoringConfig(repoFile("config/scoring.yaml"));
export const realCalculatorConfig = () => parseCalculatorConfig(repoFile("config/calculator.yaml"));

/**
 * Build a full, schema-valid CompanyFacts. Any fact not given is unknown.
 * Each known fact gets a form source named after its key, so tests can check evidence.
 */
export function makeFacts(known: Record<string, unknown> = {}): CompanyFacts {
  const raw: Record<string, unknown> = {};
  for (const key of FACT_KEYS) {
    raw[key] =
      key in known
        ? { status: "known", value: known[key], confidence: 0.9, source: { kind: "form", ref: key } }
        : { status: "unknown", reason: "not found in test data" };
  }
  return CompanyFactsSchema.parse(raw);
}

let counter = 0;
export function signal(type: SignalType, occurredAt = "2026-12-16T02:14:00Z", source?: Source): Signal {
  counter += 1;
  return { type, occurredAt, source: source ?? { kind: "form", ref: `${type}_${counter}` } };
}

/** Mike's fence company from the demo story (docs/context.md). */
export const mikeFacts = () =>
  makeFacts({
    trade: "fencing",
    isContractorBusiness: true,
    crewCount: 6,
    country: "US",
    currentTool: { category: "spreadsheet" },
    leadsPerMonth: 40,
    avgJobValueUsd: 8000,
  });
