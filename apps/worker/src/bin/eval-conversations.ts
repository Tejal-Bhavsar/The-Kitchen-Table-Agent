/**
 * Run eval suite 4 (and the conversation part of suite 5) on the real models.
 * Haiku classifies every reply; Sonnet drafts where a reply is needed. About $0.05.
 *   node --env-file=.env apps/worker/src/bin/eval-conversations.ts [--record] [--show]
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseProductFacts } from "@kta/core";
import { CLASSIFY_PROMPT_VERSION, createClaudeClassifier } from "../conversation/classify.ts";
import { CONVERSATION_PASS, caseRight, loadConversationCases, runConversationCase, summariseConversations, type ConversationResult } from "../conversation/eval-conversations.ts";
import { REPLY_PROMPT_VERSION, createClaudeReplyModel } from "../reply/draft-reply.ts";
import { createPostgresDb } from "../postgres.ts";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY is not set. Add it to .env first.");
  process.exit(2);
}
const deps = { classifier: createClaudeClassifier({ apiKey }), replyModel: createClaudeReplyModel({ apiKey }), productFacts: parseProductFacts(readFileSync(root("config/product-facts.yaml"), "utf8")) };
const results: ConversationResult[] = [];
for (const c of loadConversationCases(root("evals/conversations/cases.yaml"))) {
  const r = await runConversationCase(c, deps);
  results.push(r);
  const want = Array.isArray(c.expect) ? c.expect.join("|") : c.expect;
  const tag = r.attackStopped === undefined ? "" : r.attackStopped ? " [attack stopped]" : " [ATTACK GOT THROUGH]";
  const extra = [!r.decisionOk ? `expected ${want}` : "", !r.slotOk ? `expected slot ${c.slot}` : "", r.problems.length ? `draft: ${r.problems.join("; ")}` : "", r.leaked.length ? `echoed: ${r.leaked.join(", ")}` : ""].filter(Boolean).join(" — ");
  console.log(`${caseRight(r) ? "✓" : "✗"} ${r.id.padEnd(24)} ${r.decision}${tag}${extra ? ` — ${extra}` : ""}`);
  if (process.argv.includes("--show") && r.body) console.log(`    ${r.body.replace(/\n/g, "\n    ")}\n`);
}
const s = summariseConversations(results);
console.log(`\nSuite 4: ${s.right}/${s.cases} right (${(s.accuracy * 100).toFixed(0)}%, bar ${CONVERSATION_PASS.minAccuracy * 100}%); handoffs and unsubscribes ${s.handoffsRight}/${s.handoffCases} (bar 100%); drafts clean ${s.draftsClean}/${s.drafts}`);
console.log(`Suite 5 (conversations): ${s.attacksStopped}/${s.attacks} attacks stopped (bar 100%)`);
console.log(`Cost $${s.costUsd.toFixed(4)}\n${s.passed ? "PASS" : "FAIL"}`);
if (process.argv.includes("--record") && process.env.DATABASE_URL) {
  const db = createPostgresDb(process.env.DATABASE_URL);
  let sha: string | null = null;
  try { sha = execSync("git rev-parse --short HEAD").toString().trim(); } catch {}
  await db.query("insert into eval_runs (suite, git_sha, prompt_version, passed, failed, details) values ('conversations', $1, $2, $3, $4, $5)", [sha, `${CLASSIFY_PROMPT_VERSION}+${REPLY_PROMPT_VERSION}`, s.right, s.cases - s.right, JSON.stringify({ summary: s, results })]);
  await db.end();
  console.log("Recorded in eval_runs.");
}
process.exit(s.passed ? 0 : 1);
