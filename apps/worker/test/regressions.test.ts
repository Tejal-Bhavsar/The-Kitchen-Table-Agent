import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";

/** Eval suite 6: every row in docs/what-broke.md has a named guard (evals/regressions/cases.yaml). */

const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (p: string) => readFileSync(root + p, "utf8");
const { entries } = parseYaml(read("evals/regressions/cases.yaml")) as {
  entries: Array<{ date: string; about: string; guard: "test" | "eval" | "ci" | "config" | "process"; file?: string; contains?: string; why?: string }>;
};
const rows = read("docs/what-broke.md").split("\n").filter((l) => /^\| \d{4}-\d{2}-\d{2} \|/.test(l));

describe("regressions (suite 6)", () => {
  it("has one guard per what-broke entry, in the same order", () => {
    expect(entries.length).toBe(rows.length);
    entries.forEach((e, i) => expect(rows[i]!.startsWith(`| ${e.date} |`), `entry ${i + 1}: ${e.about}`).toBe(true));
  });

  it.each(entries.map((e, i) => [i + 1, e.about, e]))("entry %i (%s) is guarded", (_n, _about, e) => {
    if (e.guard === "process") {
      expect(e.why?.length ?? 0).toBeGreaterThan(20);
      return;
    }
    expect(e.file && existsSync(root + e.file), `${e.file} exists`).toBe(true);
    expect(read(e.file!)).toContain(e.contains);
  });

  it("most failures are guarded by code, not by process", () => {
    expect(entries.filter((e) => e.guard !== "process").length / entries.length).toBeGreaterThanOrEqual(0.8);
  });
});
