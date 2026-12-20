import { describe, expect, it } from "vitest";
import { parseScoringConfig } from "../src/config/scoring-config.ts";
import { scoreLead } from "../src/scoring/score-lead.ts";
import type { IntentMetrics } from "../src/schemas/signals.ts";
import { makeFacts, mikeFacts, realScoringConfig, signal } from "./fixtures.ts";

const config = realScoringConfig();
const lossOf = (value: number): IntentMetrics => ({
  calculatorMonthlyLossUsd: { value, source: { kind: "calculator", ref: "monthlyLossUsd" } },
});

describe("scoreLead with the real scoring.yaml", () => {
  it("scores Mike's fence company fit 85, intent 50, tier A", () => {
    const result = scoreLead(
      mikeFacts(),
      [signal("calculator_completed"), signal("demo_requested")],
      lossOf(9600),
      config,
    );
    expect(result).toMatchObject({ fit: 85, intent: 50, tier: "A", rulesVersion: config.version });
    expect(result.reasons.map((r) => r.ruleId)).toEqual([
      "trade_core",
      "crews_large",
      "tool_basic",
      "lead_volume",
      "job_value",
      "calculator_completed",
      "big_calculated_loss",
      "demo_requested",
    ]);
    expect(result.unknownFacts).toEqual(["locationCount", "isFranchise"]);
  });

  it("marks a homeowner no_fit", () => {
    const facts = makeFacts({ trade: "homeowner", isContractorBusiness: false, country: "US" });
    const result = scoreLead(facts, [signal("demo_requested")], {}, config);
    expect(result.tier).toBe("no_fit");
    expect(result.reasons.filter((r) => r.score === "disqualify").map((r) => r.ruleId)).toEqual([
      "homeowner",
      "not_a_contractor",
    ]);
  });

  it("puts a solo painter in tier C", () => {
    const facts = makeFacts({
      trade: "painting",
      isContractorBusiness: true,
      crewCount: 1,
      country: "US",
      currentTool: { category: "spreadsheet" },
      leadsPerMonth: 8,
      avgJobValueUsd: 3000,
    });
    const result = scoreLead(facts, [signal("calculator_completed")], {}, config);
    expect(result).toMatchObject({ fit: 30, intent: 10, tier: "C" });
  });

  it("gives all-unknown facts fit 0, tier C, and lists every fact as unknown", () => {
    const result = scoreLead(makeFacts(), [], {}, config);
    expect(result).toMatchObject({ fit: 0, intent: 0, tier: "C", reasons: [] });
    expect([...result.unknownFacts].sort()).toEqual(
      [
        "avgJobValueUsd",
        "country",
        "crewCount",
        "currentTool",
        "isContractorBusiness",
        "isFranchise",
        "leadsPerMonth",
        "locationCount",
        "trade",
      ].sort(),
    );
  });

  it("caps intent at 100 when every signal fires", () => {
    const every = [
      "calculator_completed",
      "demo_requested",
      "replied",
      "replied_within_1_hour",
      "asked_switching_question",
      "asked_feature_question",
      "timeline_mentioned",
      "meeting_booked",
    ] as const;
    const result = scoreLead(mikeFacts(), every.map((t) => signal(t)), lossOf(9600), config);
    expect(result.intent).toBe(100);
    expect(result.tier).toBe("A");
  });

  it("does not disqualify a lead whose country is unknown, and asks about it instead", () => {
    const facts = makeFacts({ trade: "fencing", isContractorBusiness: true, crewCount: 6 });
    const result = scoreLead(facts, [], {}, config);
    expect(result.tier).not.toBe("no_fit");
    expect(result.unknownFacts).toContain("country");
  });

  it("ignores a calculator loss below the threshold and a missing metric", () => {
    const signals = [signal("calculator_completed")];
    expect(scoreLead(mikeFacts(), signals, lossOf(1999), config).intent).toBe(10);
    expect(scoreLead(mikeFacts(), signals, lossOf(2000), config).intent).toBe(20);
    expect(scoreLead(mikeFacts(), signals, {}, config).intent).toBe(10);
  });

  it("gives every reason at least one piece of evidence", () => {
    const result = scoreLead(mikeFacts(), [signal("calculator_completed"), signal("demo_requested")], lossOf(9600), config);
    for (const reason of result.reasons) expect(reason.evidence.length).toBeGreaterThan(0);
    expect(result.reasons.find((r) => r.ruleId === "crews_large")?.evidence).toEqual([{ kind: "form", ref: "crewCount" }]);
    expect(result.reasons.find((r) => r.ruleId === "big_calculated_loss")?.evidence).toEqual([
      { kind: "calculator", ref: "monthlyLossUsd" },
    ]);
  });
});

describe("scoreLead rules", () => {
  const custom = (body: string) =>
    parseScoringConfig(`
version: "test"
${body}
tiers:
  - { tier: A, fitMin: 70, intentMin: 40 }
  - { tier: B, fitMin: 50, intentMin: 0 }
  - { tier: C, fitMin: 0, intentMin: 0 }
`);

  it("keeps a disqualified lead no_fit even with fit 100, but still shows its fit and intent", () => {
    const cfg = custom(`
disqualify:
  - { id: homeowner, when: { fact: trade, op: in, values: [homeowner] }, reason: "Homeowner" }
fit:
  - { id: big, when: { fact: crewCount, op: gte, value: 1 }, points: 100, reason: "Big" }
intent:
  - { id: demo, signal: demo_requested, points: 50, reason: "Demo" }
`);
    const result = scoreLead(makeFacts({ trade: "homeowner", crewCount: 9 }), [signal("demo_requested")], {}, cfg);
    expect(result).toMatchObject({ fit: 100, intent: 50, tier: "no_fit" });
    expect(result.reasons[0]).toMatchObject({ ruleId: "homeowner", score: "disqualify", points: 0 });
  });

  it("picks the first tier that matches, top to bottom", () => {
    const cfg = custom(`
disqualify: []
fit:
  - { id: crews, when: { fact: crewCount, op: gte, value: 1 }, points: 80, reason: "Crews" }
intent:
  - { id: demo, signal: demo_requested, points: 40, reason: "Demo" }
`);
    const facts = makeFacts({ crewCount: 3 });
    expect(scoreLead(facts, [signal("demo_requested")], {}, cfg).tier).toBe("A");
    expect(scoreLead(facts, [], {}, cfg).tier).toBe("B");
  });

  it("caps fit at 100 and never lets negative points take it below 0", () => {
    const cfg = custom(`
disqualify: []
fit:
  - { id: a, when: { fact: crewCount, op: gte, value: 1 }, points: 80, reason: "A" }
  - { id: b, when: { fact: crewCount, op: gte, value: 2 }, points: 80, reason: "B" }
  - { id: penalty, when: { fact: isFranchise, op: eq, value: true }, points: -100, reason: "Penalty" }
intent:
  - { id: demo, signal: demo_requested, points: 30, reason: "Demo" }
`);
    expect(scoreLead(makeFacts({ crewCount: 5 }), [], {}, cfg).fit).toBe(100);
    expect(scoreLead(makeFacts({ crewCount: 1, isFranchise: true }), [], {}, cfg).fit).toBe(0);
  });

  it("counts a repeated signal once but keeps every occurrence as evidence", () => {
    const cfg = custom(`
disqualify: []
fit:
  - { id: crews, when: { fact: crewCount, op: gte, value: 1 }, points: 10, reason: "Crews" }
intent:
  - { id: replied, signal: replied, points: 10, reason: "Replied" }
`);
    const signals = [
      signal("replied", "2026-12-16T03:00:00Z", { kind: "conversation", ref: "msg_2" }),
      signal("replied", "2026-12-16T02:00:00Z", { kind: "conversation", ref: "msg_1" }),
      signal("replied", "2026-12-16T04:00:00Z", { kind: "conversation", ref: "msg_3" }),
    ];
    const result = scoreLead(makeFacts(), signals, {}, cfg);
    expect(result.intent).toBe(10);
    expect(result.reasons.find((r) => r.ruleId === "replied")?.evidence.map((e) => e.ref)).toEqual([
      "msg_1",
      "msg_2",
      "msg_3",
    ]);
  });

  it("ignores signals no rule asks about", () => {
    const result = scoreLead(mikeFacts(), [signal("pricing_page_viewed")], {}, config);
    expect(result.intent).toBe(0);
  });

  it("treats between as inclusive at both ends", () => {
    const at = (crewCount: number) => scoreLead(makeFacts({ crewCount }), [], {}, config).reasons.map((r) => r.ruleId);
    expect(at(1)).not.toContain("crews_small");
    expect(at(2)).toContain("crews_small");
    expect(at(5)).toContain("crews_small");
    expect(at(6)).not.toContain("crews_small");
    expect(at(6)).toContain("crews_large");
  });

  it("does not match a field rule when the field is missing", () => {
    const cfg = custom(`
disqualify: []
fit:
  - { id: named, when: { fact: currentTool, field: name, op: eq, value: "Leap" }, points: 10, reason: "Named" }
intent:
  - { id: demo, signal: demo_requested, points: 30, reason: "Demo" }
`);
    expect(scoreLead(makeFacts({ currentTool: { category: "competitor" } }), [], {}, cfg).fit).toBe(0);
    expect(scoreLead(makeFacts({ currentTool: { category: "competitor", name: "Leap" } }), [], {}, cfg).fit).toBe(10);
  });

  it("is deterministic: same input, same output, whatever order the signals arrive in", () => {
    const signals = [
      signal("demo_requested", "2026-12-16T02:20:00Z"),
      signal("calculator_completed", "2026-12-16T02:14:00Z"),
      signal("replied", "2026-12-16T03:00:00Z"),
      signal("replied", "2026-12-16T03:05:00Z"),
    ];
    const first = scoreLead(mikeFacts(), signals, lossOf(9600), config);
    const again = scoreLead(mikeFacts(), signals, lossOf(9600), config);
    const shuffled = scoreLead(mikeFacts(), [...signals].reverse(), lossOf(9600), config);
    expect(again).toEqual(first);
    expect(shuffled).toEqual(first);
  });

  it("does not change its inputs", () => {
    const facts = mikeFacts();
    const signals = [signal("replied", "2026-12-16T03:00:00Z"), signal("replied", "2026-12-16T02:00:00Z")];
    const before = JSON.stringify({ facts, signals });
    scoreLead(facts, signals, {}, config);
    expect(JSON.stringify({ facts, signals })).toBe(before);
  });
});
