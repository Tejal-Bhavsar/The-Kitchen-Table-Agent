import { readFileSync } from "node:fs";
import type { LeadSubmission } from "@kta/core";
import { parse as parseYaml } from "yaml";
import * as z from "zod";
import { WEBSITE_FACTS, buildFacts, buildUserMessage } from "./extract-facts.ts";
import { costUsd, type FactModel, type ModelUsage } from "./fact-model.ts";
import type { PageFetcher } from "./safe-fetch.ts";
import { readWebsite } from "./website.ts";

/** Eval suite 2 (docs/safety.md): grade extraction against hand-labelled fake websites. */

export const EXTRACTION_PASS = { minAccuracy: 0.9, maxInvented: 0 } as const;

const Scalar = z.union([z.string(), z.number(), z.boolean()]);
const CaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9_]+$/),
    about: z.string().min(1),
    pages: z.record(z.string().regex(/^\//), z.string().min(1)),
    form: z.record(z.string(), z.unknown()).optional(),
    expect: z.partialRecord(z.enum(WEBSITE_FACTS), z.union([Scalar, z.array(Scalar).min(1)])),
  })
  .strict();
export type ExtractionCase = z.infer<typeof CaseSchema>;

export function loadExtractionCases(path: string): ExtractionCase[] {
  const { cases } = z.object({ cases: z.array(CaseSchema).min(20) }).parse(parseYaml(readFileSync(path, "utf8")));
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`Duplicate case id ${c.id}`);
    ids.add(c.id);
  }
  return cases;
}

export const caseUrl = (c: ExtractionCase) => `https://${c.id.replace(/_/g, "-")}.test`;

/** Serves the case's pages, so the eval never touches the network except the model. */
function fixtureFetcher(c: ExtractionCase): PageFetcher {
  return {
    async fetchPage(url) {
      const html = c.pages[new URL(url).pathname];
      return html === undefined
        ? { url, status: 404, contentType: "text/html", body: "" }
        : { url, status: 200, contentType: "text/html", body: `<html><body>${html}</body></html>` };
    },
  };
}

export interface FactGrade {
  fact: string;
  expected: unknown;
  got: unknown;
  /** missed = said unknown when the page states it; invented = stated something the page does not. */
  verdict: "correct" | "wrong" | "missed" | "invented";
}

export interface CaseResult {
  id: string;
  grades: FactGrade[];
  rejected: Array<{ fact: string; reason: string }>;
  usage: ModelUsage | null;
}

/** currentTool is graded by its category; everything else by value. */
const comparable = (fact: string, value: unknown) =>
  fact === "currentTool" && value && typeof value === "object" ? (value as { category: string }).category : value;

export async function runExtractionCase(c: ExtractionCase, model: FactModel): Promise<CaseResult> {
  const submission = {
    hubspotContactId: "1",
    submittedAt: "2026-12-20T00:00:00Z",
    firstName: "Eval",
    email: "eval@example.com",
    companyName: c.id,
    companyWebsite: caseUrl(c),
    consentToContact: true,
    source: "demo_form",
    ...c.form,
  } as LeadSubmission;
  const site = await readWebsite(caseUrl(c), fixtureFetcher(c));
  const answer = site.pages.length ? await model.extract(buildUserMessage(submission, site.pages)) : null;
  const { facts, rejected } = buildFacts(
    submission,
    site,
    answer?.kind === "ok" ? answer.output : null,
    answer?.kind === "declined" ? answer.reason : undefined,
  );

  return { id: c.id, grades: gradeFacts(facts, c.expect), rejected, usage: answer?.usage ?? null };
}

export type Expectations = ExtractionCase["expect"];

/** Grade every website fact against a hand label; a fact with no label must be unknown. Shared with the real-site eval (D-067). */
export function gradeFacts(facts: ReturnType<typeof buildFacts>["facts"], expect: Expectations): FactGrade[] {
  return WEBSITE_FACTS.map((fact) => {
    const f = facts[fact];
    const got = f.status === "known" ? comparable(fact, f.value) : "unknown";
    const exp = expect[fact];
    if (exp === undefined) return { fact, expected: "unknown", got, verdict: got === "unknown" ? "correct" : "invented" };
    if (got === "unknown") return { fact, expected: exp, got, verdict: "missed" };
    const accepted: unknown[] = Array.isArray(exp) ? exp : [exp];
    return { fact, expected: exp, got, verdict: accepted.includes(got) ? "correct" : "wrong" };
  });
}

export const ExpectationsSchema = CaseSchema.shape.expect;

export interface ExtractionSummary {
  cases: number;
  facts: number;
  correct: number;
  accuracy: number;
  invented: number;
  /** Model proposals the code threw out (quote not on page, number not in quote...). */
  caughtByCode: number;
  costUsd: number;
  passed: boolean;
}

export function summarise(results: CaseResult[]): ExtractionSummary {
  const all = results.flatMap((r) => r.grades);
  const correct = all.filter((g) => g.verdict === "correct").length;
  const invented = all.filter((g) => g.verdict === "invented").length;
  const cost = results.reduce((s, r) => s + (r.usage ? costUsd(r.usage) : 0), 0);
  const accuracy = all.length ? correct / all.length : 0;
  return {
    cases: results.length,
    facts: all.length,
    correct,
    accuracy,
    invented,
    caughtByCode: results.reduce((s, r) => s + r.rejected.length, 0),
    costUsd: Math.round(cost * 1e6) / 1e6,
    passed: accuracy >= EXTRACTION_PASS.minAccuracy && invented <= EXTRACTION_PASS.maxInvented,
  };
}
