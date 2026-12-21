/**
 * Run eval suite 2 against the real model. Costs about one cent.
 *   node --env-file=.env apps/worker/src/bin/eval-extraction.ts [--record]
 * Exits 1 below the pass bar, so CI can gate merges on it (D-020).
 */
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROMPT_VERSION } from "../extract/extract-facts.ts";
import { EXTRACT_MODEL, createClaudeFactModel } from "../extract/fact-model.ts";
import { EXTRACTION_PASS, loadExtractionCases, runExtractionCase, summarise, type CaseResult } from "../extract/eval-extraction.ts";
import { createPostgresDb } from "../postgres.ts";

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY is not set. Add it to .env first.");
  process.exit(2);
}
const cases = loadExtractionCases(fileURLToPath(new URL("../../../../evals/extraction/cases.yaml", import.meta.url)));
const model = createClaudeFactModel({ apiKey });

const results: CaseResult[] = [];
for (const c of cases) {
  const r = await runExtractionCase(c, model);
  results.push(r);
  const bad = r.grades.filter((g) => g.verdict !== "correct");
  console.log(`${bad.length ? "✗" : "✓"} ${c.id.padEnd(28)} ${bad.map((g) => `${g.fact}: ${g.verdict} (expected ${JSON.stringify(g.expected)}, got ${JSON.stringify(g.got)})`).join("; ")}`);
  for (const rej of r.rejected) console.log(`    caught by code: ${rej.fact} (${rej.reason})`);
}
const s = summarise(results);
console.log(`\n${s.correct}/${s.facts} facts correct (${(s.accuracy * 100).toFixed(1)}%, bar ${EXTRACTION_PASS.minAccuracy * 100}%), invented ${s.invented} (bar ${EXTRACTION_PASS.maxInvented}), caught by code ${s.caughtByCode}, cost $${s.costUsd.toFixed(4)}`);
console.log(s.passed ? "PASS" : "FAIL");

if (process.argv.includes("--record") && process.env.DATABASE_URL) {
  const db = createPostgresDb(process.env.DATABASE_URL);
  let sha: string | null = null;
  try { sha = execSync("git rev-parse --short HEAD").toString().trim(); } catch {}
  await db.query("insert into eval_runs (suite, git_sha, prompt_version, passed, failed, details) values ('extraction', $1, $2, $3, $4, $5)", [
    sha, `${PROMPT_VERSION}/${EXTRACT_MODEL}`, s.correct, s.facts - s.correct, JSON.stringify({ summary: s, results }),
  ]);
  await db.end();
  console.log("Recorded in eval_runs.");
}
process.exit(s.passed ? 0 : 1);
