/**
 * Real-site eval (D-067). Two commands, both local only:
 *   node --env-file=.env apps/worker/src/bin/eval-real-sites.ts snapshot   # read each site once, save it
 *   node --env-file=.env apps/worker/src/bin/eval-real-sites.ts run        # extract from the saved pages and grade
 * Inputs and saved pages live in evals/real-sites/local/ (git-ignored).
 * Reading only: nothing goes to HubSpot, email or the leads table.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { summarise, type CaseResult } from "../extract/eval-extraction.ts";
import { createClaudeFactModel } from "../extract/fact-model.ts";
import {
  MIN_USABLE_CHARS,
  RealLabelsSchema,
  RealSiteListSchema,
  SnapshotSchema,
  robotsAllows,
  runRealSite,
  textChars,
  type Snapshot,
} from "../extract/real-sites.ts";
import { safeFetcher } from "../extract/safe-fetch.ts";
import { readWebsite } from "../extract/website.ts";

const DIR = fileURLToPath(new URL("../../../../evals/real-sites/local/", import.meta.url));
const SNAPS = `${DIR}snapshots/`;
const cmd = process.argv[2];

const { sites } = RealSiteListSchema.parse(parseYaml(readFileSync(`${DIR}sites.yaml`, "utf8")));

if (cmd === "snapshot") {
  mkdirSync(SNAPS, { recursive: true });
  for (const s of sites) {
    const file = `${SNAPS}${s.id}.json`;
    if (existsSync(file) && !process.argv.includes("--again")) {
      console.log(`- ${s.id}: already saved`);
      continue;
    }
    const origin = new URL(s.url).origin;
    let robots = "";
    try {
      const r = await safeFetcher.fetchPage(`${origin}/robots.txt`);
      if (r.status === 200) robots = r.body;
    } catch {
      // No readable robots.txt means no rules (the usual reading of the standard).
    }
    const snap: Snapshot = { id: s.id, url: s.url, readAt: new Date().toISOString(), site: { pages: [], problems: [] } };
    if (!robotsAllows(robots, new URL(s.url).pathname)) snap.skipped = "robots.txt asks bots not to read this page";
    else snap.site = await readWebsite(s.url, safeFetcher);
    writeFileSync(file, JSON.stringify(snap, null, 2));
    console.log(`${snap.skipped ? "✗" : "✓"} ${s.id}: ${snap.skipped ?? `${snap.site.pages.length} pages, ${textChars(snap)} chars${snap.site.problems.length ? `; ${snap.site.problems.join("; ")}` : ""}`}`);
  }
} else if (cmd === "run") {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("ANTHROPIC_API_KEY is not set.");
    process.exit(2);
  }
  const { labels } = RealLabelsSchema.parse(parseYaml(readFileSync(`${DIR}labels.yaml`, "utf8")));
  const model = createClaudeFactModel({ apiKey });
  const results: CaseResult[] = [];
  const unreadable: string[] = [];
  for (const s of sites) {
    const snap = SnapshotSchema.parse(JSON.parse(readFileSync(`${SNAPS}${s.id}.json`, "utf8")));
    if (snap.skipped || textChars(snap) < MIN_USABLE_CHARS) {
      unreadable.push(`${s.id} (${snap.skipped ?? `only ${textChars(snap)} chars of text`})`);
      continue;
    }
    const label = labels[s.id];
    if (!label) {
      console.log(`- ${s.id}: no hand label yet, skipped`);
      continue;
    }
    const r = await runRealSite(snap, label.expect, model);
    results.push(r);
    const bad = r.grades.filter((g) => g.verdict !== "correct");
    console.log(`${bad.length ? "✗" : "✓"} ${s.id.padEnd(22)} ${bad.map((g) => `${g.fact}: ${g.verdict} (expected ${JSON.stringify(g.expected)}, got ${JSON.stringify(g.got)})`).join("; ")}`);
    for (const rej of r.rejected) console.log(`    caught by code: ${rej.fact} (${rej.reason})`);
  }
  const sum = summarise(results);
  const knownLabels = results.flatMap((r) => r.grades).filter((g) => g.expected !== "unknown");
  const knownRight = knownLabels.filter((g) => g.verdict === "correct").length;
  const missed = results.flatMap((r) => r.grades).filter((g) => g.verdict === "missed").length;
  const report = {
    ranAt: new Date().toISOString(),
    sitesListed: sites.length,
    sitesGraded: results.length,
    unreadable: unreadable.length,
    ...sum,
    factsStatedOnPage: knownLabels.length,
    statedFactsFound: knownRight,
    missed,
  };
  writeFileSync(`${DIR}last-run.json`, JSON.stringify({ report, unreadable, results }, null, 2));
  console.log(`\nUnreadable: ${unreadable.length ? unreadable.join(", ") : "none"}`);
  console.log(
    `${sum.correct}/${sum.facts} facts correct (${(sum.accuracy * 100).toFixed(1)}%), invented ${sum.invented}, ` +
      `facts stated on the page found ${knownRight}/${knownLabels.length}, missed ${missed}, caught by code ${sum.caughtByCode}, cost $${sum.costUsd.toFixed(4)}`,
  );
  console.log(sum.passed ? "PASS (bar: 90% and 0 invented)" : "FAIL (bar: 90% and 0 invented)");
} else {
  console.error("Usage: eval-real-sites.ts snapshot [--again] | run");
  process.exit(2);
}
