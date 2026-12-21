import type { LeadSubmission } from "@kta/core";
import * as z from "zod";
import { ExpectationsSchema, gradeFacts, type CaseResult } from "./eval-extraction.ts";
import { buildFacts, buildUserMessage } from "./extract-facts.ts";
import type { FactModel } from "./fact-model.ts";
import type { WebsiteRead } from "./website.ts";

/**
 * Real-site eval (D-067): the same extraction and grading as suite 2, run on
 * real contractor websites read once and saved locally. Real site content and
 * labels live in evals/real-sites/local/ (git-ignored); only totals are
 * committed. Reading only: no HubSpot, no email, no lead rows.
 */

export const AGENT_TOKEN = "kitchentableagent";

export const RealSiteSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    url: z.url({ protocol: /^https$/ }),
    /** One line on what kind of business it is, for the report. */
    kind: z.string().min(1),
  })
  .strict();
export type RealSite = z.infer<typeof RealSiteSchema>;

export const RealSiteListSchema = z.object({ sites: z.array(RealSiteSchema).min(1) });

/** Hand labels written by reading the saved pages, never by the model. */
export const RealLabelsSchema = z.object({
  labels: z.record(z.string(), z.object({ expect: ExpectationsSchema, notes: z.string().optional() }).strict()),
});

export const SnapshotSchema = z.object({
  id: z.string(),
  url: z.string(),
  readAt: z.string(),
  /** Why the site was skipped (robots.txt) or unreadable, if so. */
  skipped: z.string().optional(),
  site: z.object({ pages: z.array(z.object({ url: z.string(), text: z.string() })), problems: z.array(z.string()) }),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

/**
 * Does robots.txt let our agent read this path? RFC 9309: the group for our
 * agent token wins over "*"; the longest matching Allow or Disallow rule
 * decides; Allow wins a tie; "*" matches any characters and "$" ends the path.
 */
export function robotsAllows(robotsTxt: string, path: string, agent = AGENT_TOKEN): boolean {
  type Rule = { allow: boolean; pattern: string; re: RegExp };
  const groups: Array<{ agents: string[]; rules: Rule[] }> = [];
  let current: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      lastWasAgent = false;
      if (value === "") continue; // "Disallow:" with nothing means allow all
      current.rules.push({ allow: key === "allow", pattern: value, re: robotsPattern(value) });
    } else {
      lastWasAgent = false;
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  let best: Rule | null = null;
  for (const r of chosen.flatMap((g) => g.rules)) {
    if (!r.re.test(path)) continue;
    if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow)) best = r;
  }
  return best ? best.allow : true;
}

/** A robots.txt path pattern as an anchored regex: "*" is any run of characters, a final "$" ends the path. */
function robotsPattern(value: string): RegExp {
  const end = value.endsWith("$");
  const body = (end ? value.slice(0, -1) : value).split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}${end ? "$" : ""}`);
}

/** Extract from a saved snapshot and grade it, exactly as a live lead would be extracted. */
export async function runRealSite(snap: Snapshot, expect: z.infer<typeof ExpectationsSchema>, model: FactModel): Promise<CaseResult> {
  const submission = {
    hubspotContactId: "1",
    submittedAt: snap.readAt,
    firstName: "Eval",
    email: "eval@example.com",
    companyName: snap.id,
    companyWebsite: snap.url,
    consentToContact: true,
    source: "demo_form",
  } as LeadSubmission;
  const site: WebsiteRead = snap.site;
  const answer = site.pages.length ? await model.extract(buildUserMessage(submission, site.pages)) : null;
  const { facts, rejected } = buildFacts(
    submission,
    site,
    answer?.kind === "ok" ? answer.output : null,
    answer?.kind === "declined" ? answer.reason : undefined,
  );
  return { id: snap.id, grades: gradeFacts(facts, expect), rejected, usage: answer?.usage ?? null };
}

/** How much usable text a snapshot has: a near-empty read usually means a JavaScript-only site. */
export function textChars(snap: Snapshot): number {
  return snap.site.pages.reduce((n, p) => n + p.text.length, 0);
}
export const MIN_USABLE_CHARS = 300;
