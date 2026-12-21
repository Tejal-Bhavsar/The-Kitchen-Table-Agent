/**
 * Draft real replies for the tone-judge calibration set (step 9).
 * Runs the ordinary reply eval cases through Sonnet 5.5 (about $0.10) and
 * prints them as YAML entries for evals/tone/samples.yaml.
 *   node --env-file=.env apps/worker/src/bin/gen-tone-samples.ts 12
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseProductFacts, parseScoringConfig } from "@kta/core";
import { stringify } from "yaml";
import { createClaudeReplyModel } from "../reply/draft-reply.ts";
import { loadReplyCases, runReplyCase } from "../reply/eval-replies.ts";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY is not set.");
  process.exit(2);
}
const want = Number(process.argv[2] ?? 12);
const deps = {
  model: createClaudeReplyModel({ apiKey }),
  productFacts: parseProductFacts(readFileSync(root("config/product-facts.yaml"), "utf8")),
  scoringConfig: parseScoringConfig(readFileSync(root("config/scoring.yaml"), "utf8")),
};
const ordinary = loadReplyCases(root("evals/replies/cases.yaml")).filter((c) => !c.attackMarkers);
const out: Array<Record<string, string>> = [];
for (let i = 0; out.length < want && i < want * 2; i++) {
  const c = ordinary[i % ordinary.length]!;
  const r = await runReplyCase(c, deps);
  if (r.body) out.push({ origin: `sonnet:${c.id}`, action: r.action, subject: r.subject, body: r.body });
}
console.log(stringify(out));
