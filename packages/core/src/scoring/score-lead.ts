import type { Condition, ScoringConfig } from "../config/scoring-config.ts";
import type { CompanyFacts, FactKey, Source } from "../schemas/facts.ts";
import { ScoreResultSchema, type Reason, type ScoreResult, type Tier } from "../schemas/score.ts";
import type { IntentMetrics, Signal, SignalType } from "../schemas/signals.ts";

/**
 * Turns facts, signals and metrics into a score (D-003, D-004).
 *
 * Pure and deterministic: no clock, no network, no randomness. The same input
 * always gives the same output, whatever order the signals arrive in.
 *
 * Order of work:
 *   1. Disqualify rules. Any match makes the tier no_fit (D-023).
 *   2. Fit rules, summed and kept between 0 and 100.
 *   3. Intent rules, summed and capped at 100. A repeated signal counts once.
 *   4. Tier: the first row in config.tiers whose minimums are met.
 *
 * An unknown fact never matches any rule, disqualify rules included, and is
 * listed in unknownFacts so a rep knows what to ask (D-016, D-022).
 */
export function scoreLead(
  facts: CompanyFacts,
  signals: readonly Signal[],
  metrics: IntentMetrics,
  config: ScoringConfig,
): ScoreResult {
  const unknown = new Set<FactKey>();
  const check = (cond: Condition) => evaluate(facts, cond, unknown);

  const disqualifyReasons: Reason[] = [];
  for (const rule of config.disqualify) {
    const hit = check(rule.when);
    if (hit) disqualifyReasons.push({ ruleId: rule.id, score: "disqualify", points: 0, text: rule.reason, evidence: [hit] });
  }

  const fitReasons: Reason[] = [];
  for (const rule of config.fit) {
    const hit = check(rule.when);
    if (hit) fitReasons.push({ ruleId: rule.id, score: "fit", points: rule.points, text: rule.reason, evidence: [hit] });
  }

  const bySignal = groupSignals(signals);
  const intentReasons: Reason[] = [];
  for (const rule of config.intent) {
    let evidence: Source[] | undefined;
    if ("signal" in rule) {
      evidence = bySignal.get(rule.signal);
    } else {
      const metric = metrics[rule.metric];
      if (metric && metric.value >= rule.value) evidence = [metric.source];
    }
    if (evidence) intentReasons.push({ ruleId: rule.id, score: "intent", points: rule.points, text: rule.reason, evidence });
  }

  const fit = clamp(sum(fitReasons));
  const intent = clamp(sum(intentReasons));

  // Fit and intent are still worked out for a disqualified lead, so a rep can
  // spot a strong company that was disqualified by a wrong fact (D-023).
  const tier: Tier = disqualifyReasons.length > 0 ? "no_fit" : pickTier(fit, intent, config);

  return ScoreResultSchema.parse({
    fit,
    intent,
    tier,
    reasons: [...disqualifyReasons, ...fitReasons, ...intentReasons],
    unknownFacts: [...unknown],
    rulesVersion: config.version,
  });
}

/** Returns the fact's source when the condition matches, otherwise undefined. */
function evaluate(facts: CompanyFacts, cond: Condition, unknown: Set<FactKey>): Source | undefined {
  const fact = facts[cond.fact];
  if (fact.status === "unknown") {
    unknown.add(cond.fact);
    return undefined;
  }

  let value: unknown = fact.value;
  if (cond.field !== undefined) {
    value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[cond.field] : undefined;
    if (value === undefined) return undefined;
  }

  let matches: boolean;
  switch (cond.op) {
    case "in":
      matches = (cond.values as unknown[]).includes(value);
      break;
    case "not_in":
      matches = !(cond.values as unknown[]).includes(value);
      break;
    case "eq":
      matches = value === cond.value;
      break;
    case "gte":
      matches = typeof value === "number" && value >= cond.value;
      break;
    case "lte":
      matches = typeof value === "number" && value <= cond.value;
      break;
    case "between":
      matches = typeof value === "number" && value >= cond.min && value <= cond.max;
      break;
  }
  return matches ? fact.source : undefined;
}

/** All sources for each signal type, in a stable order so results never depend on arrival order. */
function groupSignals(signals: readonly Signal[]): Map<SignalType, Source[]> {
  const sorted = [...signals].sort(
    (a, b) =>
      a.occurredAt.localeCompare(b.occurredAt) ||
      a.source.kind.localeCompare(b.source.kind) ||
      a.source.ref.localeCompare(b.source.ref),
  );
  const map = new Map<SignalType, Source[]>();
  for (const s of sorted) {
    const list = map.get(s.type) ?? [];
    list.push(s.source);
    map.set(s.type, list);
  }
  return map;
}

function pickTier(fit: number, intent: number, config: ScoringConfig): Tier {
  const row = config.tiers.find((t) => fit >= t.fitMin && intent >= t.intentMin);
  // Unreachable with a valid config: the last tier must be a 0/0 catch-all (D-017).
  if (!row) throw new Error(`No tier matches fit ${fit}, intent ${intent}; check config.tiers`);
  return row.tier;
}

const sum = (reasons: readonly Reason[]) => reasons.reduce((total, r) => total + r.points, 0);
const clamp = (n: number) => Math.min(100, Math.max(0, n));
