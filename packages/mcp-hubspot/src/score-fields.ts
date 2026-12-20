import type { ScoreResult } from "@kta/core";

/** HubSpot textarea fields hold up to 65,536 characters; we stay well under. */
const MAX_TEXT = 4000;

/**
 * Turn a score from the scoring engine into the kta_ HubSpot fields (D-034).
 * Reasons are written as plain lines a rep can read in HubSpot, with the
 * evidence for each, so the "why" travels with the number.
 */
export function scoreToProperties(score: ScoreResult, scoredAt: Date): Record<string, string> {
  const reasons = score.reasons
    .map((r) => {
      const points = r.score === "disqualify" ? "DISQUALIFIED" : `${r.points >= 0 ? "+" : ""}${r.points} ${r.score}`;
      const evidence = r.evidence.map((e) => `${e.kind}:${e.ref}`).join(", ");
      return `${points}: ${r.text} [${evidence}]`;
    })
    .join("\n");

  return {
    kta_fit: String(score.fit),
    kta_intent: String(score.intent),
    kta_tier: score.tier,
    kta_score_reasons: clip(reasons || "No rule matched"),
    kta_unknown_facts: clip(score.unknownFacts.join(", ") || "None"),
    kta_rules_version: score.rulesVersion,
    kta_scored_at: scoredAt.toISOString(),
  };
}

const clip = (s: string) => (s.length <= MAX_TEXT ? s : `${s.slice(0, MAX_TEXT - 1)}…`);
