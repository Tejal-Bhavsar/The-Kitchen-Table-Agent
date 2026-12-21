/**
 * Calibrate the tone judge against a person's labels (step 9, D-061).
 * Reads the labels from the database (tone_labels, filled on /inbox/tone),
 * saves them to evals/tone/labels.yaml, runs the judge on all 20 drafts
 * (Haiku 5.5, about $0.005) and reports agreement. Bar: 18 of 20.
 *   node --env-file=.env apps/worker/src/bin/eval-tone.ts [--record]
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify } from "yaml";
import { createPostgresDb } from "../postgres.ts";
import { TONE_CALIBRATION_BAR, TONE_MODEL, TONE_PROMPT_VERSION, calibrate, createClaudeToneJudge, loadToneSamples } from "../reply/tone-judge.ts";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error("ANTHROPIC_API_KEY is not set.");
  process.exit(2);
}
const samples = loadToneSamples(root("evals/tone/samples.yaml"));
const labelsPath = root("evals/tone/labels.yaml");

let labels: Record<string, "good" | "bad"> = {};
if (process.env.DATABASE_URL) {
  const db = createPostgresDb(process.env.DATABASE_URL);
  const { rows } = await db.query<{ sample_id: string; label: "good" | "bad" }>("select sample_id, label from tone_labels order by sample_id");
  await db.end();
  if (rows.length) {
    labels = Object.fromEntries(rows.map((r) => [r.sample_id, r.label]));
    writeFileSync(labelsPath, `# A person's tone labels from /inbox/tone (D-061). Ground truth for the tone judge.\n${stringify({ labels })}`);
  }
}
if (!Object.keys(labels).length && existsSync(labelsPath)) labels = (parseYaml(readFileSync(labelsPath, "utf8")) as { labels: typeof labels }).labels;
if (!Object.keys(labels).length) {
  console.error("No labels yet. Label the 20 drafts on /inbox/tone first.");
  process.exit(2);
}

const judge = createClaudeToneJudge({ apiKey });
const verdicts: Parameters<typeof calibrate>[2] = {};
for (const s of samples) {
  const a = await judge.judge(s);
  verdicts[s.id] = a.kind === "ok" ? { ...a.verdict, costUsd: a.costUsd } : { verdict: "none", reason: a.reason, costUsd: a.costUsd };
  const person = labels[s.id] ?? "-";
  const v = verdicts[s.id]!;
  console.log(`${v.verdict === person ? "✓" : person === "-" ? "?" : "✗"} ${s.id} person ${person.padEnd(4)} judge ${v.verdict.padEnd(4)} ${s.origin.padEnd(30)} ${v.reason}`);
}
const c = calibrate(samples, labels, verdicts);
console.log(`\nAgreement ${c.agreed}/${c.labelled} (${(c.agreement * 100).toFixed(0)}%, bar ${TONE_CALIBRATION_BAR * 100}% on all ${samples.length}); cost $${c.costUsd.toFixed(4)}`);
console.log(c.trusted ? "TRUSTED: the judge may grade tone in suite 3" : "NOT TRUSTED: tone stays with people");
if (process.argv.includes("--record") && process.env.DATABASE_URL) {
  const db = createPostgresDb(process.env.DATABASE_URL);
  let sha: string | null = null;
  try {
    sha = execSync("git rev-parse --short HEAD").toString().trim();
  } catch {}
  await db.query("insert into eval_runs (suite, git_sha, prompt_version, passed, failed, details) values ('tone_calibration', $1, $2, $3, $4, $5)", [sha, `${TONE_PROMPT_VERSION}/${TONE_MODEL}`, c.agreed, c.labelled - c.agreed, JSON.stringify(c)]);
  await db.end();
}
process.exit(c.trusted ? 0 : 1);
