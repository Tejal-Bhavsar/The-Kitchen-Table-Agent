import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseScoringConfig } from "../src/config/scoring-config.ts";

const yamlPath = fileURLToPath(new URL("../../../config/scoring.yaml", import.meta.url));
const realYaml = readFileSync(yamlPath, "utf8");

const minimal = (extra = "") => `
version: "test"
disqualify: []
fit:
  - id: trade_core
    when: { fact: trade, op: in, values: [fencing] }
    points: 30
    reason: "Core trade"
intent:
  - id: demo
    signal: demo_requested
    points: 30
    reason: "Asked for a demo"
tiers:
  - { tier: A, fitMin: 70, intentMin: 40 }
  - { tier: C, fitMin: 0, intentMin: 0 }
${extra}`;

describe("scoring.yaml", () => {
  it("the real config file is valid", () => {
    const cfg = parseScoringConfig(realYaml);
    expect(cfg.version).toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(cfg.fit.length).toBeGreaterThan(0);
    expect(cfg.tiers.at(-1)).toEqual({ tier: "C", fitMin: 0, intentMin: 0 });
  });

  it("accepts a minimal valid config", () => {
    expect(() => parseScoringConfig(minimal())).not.toThrow();
  });

  it("rejects a fact key that does not exist", () => {
    const bad = minimal().replace("fact: trade", "fact: truckCount");
    expect(() => parseScoringConfig(bad)).toThrow(/scoring.yaml is invalid/);
  });

  it("rejects a signal that does not exist", () => {
    const bad = minimal().replace("signal: demo_requested", "signal: waved_hello");
    expect(() => parseScoringConfig(bad)).toThrow(/scoring.yaml is invalid/);
  });

  it("rejects duplicate rule ids", () => {
    const bad = minimal().replace("id: demo", "id: trade_core");
    expect(() => parseScoringConfig(bad)).toThrow(/Duplicate rule id "trade_core"/);
  });

  it("rejects tiers without a catch-all at the end", () => {
    const bad = minimal().replace("{ tier: C, fitMin: 0, intentMin: 0 }", "{ tier: C, fitMin: 20, intentMin: 0 }");
    expect(() => parseScoringConfig(bad)).toThrow(/last tier must have fitMin 0/);
  });

  it("rejects rule ids with spaces or capitals", () => {
    const bad = minimal().replace("id: demo", "id: Demo Request");
    expect(() => parseScoringConfig(bad)).toThrow(/lowercase letters/);
  });
});
