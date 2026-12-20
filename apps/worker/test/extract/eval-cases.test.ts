import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadExtractionCases, runExtractionCase, summarise } from "../../src/extract/eval-extraction.ts";
import type { FactModel } from "../../src/extract/fact-model.ts";

const path = fileURLToPath(new URL("../../../../evals/extraction/cases.yaml", import.meta.url));

describe("eval suite 2 file (no model)", () => {
  it("has at least 20 valid cases with unique ids", () => {
    expect(loadExtractionCases(path).length).toBeGreaterThanOrEqual(20);
  });

  it("grades an all-unknown model as never inventing, and below the accuracy bar", async () => {
    const cases = loadExtractionCases(path);
    const silent: FactModel = { async extract() { return { kind: "declined", reason: "silent", usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, model: "fake" }; } };
    const s = summarise(await Promise.all(cases.map((c) => runExtractionCase(c, silent))));
    expect(s.invented).toBe(0);
    expect(s.passed).toBe(false);
  });
});
