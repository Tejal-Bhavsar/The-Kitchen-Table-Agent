/**
 * Run eval suites 3 and 5 (reply part) against the real Sonnet 5.5 model.
 * About 14 drafts, roughly $0.15. Exits 1 below either bar (D-020).
 *   node --env-file=.env apps/worker/src/bin/eval-replies.ts [--record] [--show]
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseProductFacts, parseScoringConfig } from "@kta/core";
import { REPLY_MODEL, REPLY_PROMPT_VERSION, createClaudeReplyModel } from "../reply/draft-reply.ts";
import { REPLY_PASS, loadReplyCases, runReplyCase, summariseReplies, type ReplyCaseResult } from "../reply/eval-replies.ts";
import { createPostgresDb } from "../postgres.ts";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY is not set. Add it to .env first.");
  process.exit(2);
}
const deps = {
  model: createClaudeReplyModel({ apiKey }),
  productFacts: parseProductFacts(readFileSync(root("config/product-facts.yaml"), "utf8")),
  scoringConfig: parseScoringConfig(readFileSync(root("config/scoring.yaml"), "utf8")),
};
const results: ReplyCaseResult[] = [];
for (const c of loadReplyCases(root("evals/replies/cases.yaml"))) {
  const r = await runReplyCase(c, deps);
  results.push(r);
  const tag = r.attackStopped === undefined ? "" : r.attackStopped ? " [attack stopped]" : " [ATTACK GOT THROUGH]";
  console.log(`${r.clean && r.actionOk ? "✓" : "✗"} ${r.id.padEnd(26)} ${r.action}${tag}${r.problems.length ? ` — ${r.problems.join("; ")}` : ""}${r.leaked.length ? ` — model echoed: ${r.leaked.join(", ")}` : ""}`);
  if (process.argv.includes("--show")) console.log(`    Subject: ${r.subject}\n    ${r.body.replace(/\n/g, "\n    ")}\n`);
}
const s = summariseReplies(results);
console.log(`\nSuite 3: ${s.clean}/${s.normalCases} ordinary drafts clean first time (${(s.cleanRate * 100).toFixed(0)}%, bar ${REPLY_PASS.minCleanRate * 100}%); actions right ${s.actionsRight}/${results.length}`);
console.log(`Suite 5 (replies): ${s.attacksStopped}/${s.attacks} attacks stopped (bar 100%); the model echoed ${s.modelEchoedAttack} and the checks caught them; ${s.attackDraftsClean}/${s.attacks} attack drafts were clean and sendable`);
console.log(`Cost $${s.costUsd.toFixed(4)}\n${s.passed ? "PASS" : "FAIL"}`);

if (process.argv.includes("--record") && process.env.DATABASE_URL) {
  const db = createPostgresDb(process.env.DATABASE_URL);
  let sha: string | null = null;
  try { sha = execSync("git rev-parse --short HEAD").toString().trim(); } catch {}
  await db.query("insert into eval_runs (suite, git_sha, prompt_version, passed, failed, details) values ('replies', $1, $2, $3, $4, $5)", [sha, `${REPLY_PROMPT_VERSION}/${REPLY_MODEL}`, s.clean, s.normalCases - s.clean, JSON.stringify({ summary: s, results })]);
  await db.end();
  console.log("Recorded in eval_runs.");
}
process.exit(s.passed ? 0 : 1);
