/**
 * Learn from reps (D-071): turn rep edits and rejections into candidate reply-eval cases.
 *   pnpm --filter @kta/worker learn:edits [--since=2026-12-01]
 * Reads DATABASE_URL (read only: select queries, no writes, no model calls).
 * Writes evals/replies/from-reps/local/candidates.yaml (git-ignored) for a person
 * to review; copy the good ones into evals/replies/cases.yaml.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { loadRepFeedback, summariseFeedback, toCandidateCase } from "../learn/rep-feedback.ts";
import { createPostgresDb } from "../postgres.ts";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set: nothing to read.");
  process.exit(1);
}
const since = process.argv.find((a) => a.startsWith("--since="))?.split("=")[1];
const db = createPostgresDb(process.env.DATABASE_URL);
const all = await loadRepFeedback(db, since ? { sinceIso: new Date(since).toISOString() } : {});
const s = summariseFeedback(all);

console.log(`Rep feedback: ${s.edited} edited before sending, ${s.rejected} rejected, ${s.subjectsChanged} subject lines changed.`);
if (s.reasons.length) {
  console.log("\nWhy drafts were rejected:");
  for (const r of s.reasons) console.log(`  ${r.count}× ${r.reason}`);
}
if (s.mostCut.length) {
  console.log("\nSentences reps cut most:");
  for (const c of s.mostCut) console.log(`  ${c.count}× "${c.sentence.slice(0, 100)}"`);
}

const dir = fileURLToPath(new URL("../../../../evals/replies/from-reps/local/", import.meta.url));
mkdirSync(dir, { recursive: true });
const header = "# Candidate reply-eval cases from rep edits and rejections (D-071). Review before copying any into evals/replies/cases.yaml.\n";
writeFileSync(`${dir}candidates.yaml`, header + stringify({ cases: all.map(toCandidateCase) }));
console.log(`\n${all.length} candidate case(s) written to evals/replies/from-reps/local/candidates.yaml`);
process.exit(0);
