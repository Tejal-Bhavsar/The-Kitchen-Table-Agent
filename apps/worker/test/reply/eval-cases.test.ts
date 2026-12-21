import { parseProductFacts, parseScoringConfig } from "@kta/core";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { ReplyAnswer, ReplyModel } from "../../src/reply/draft-reply.ts";
import { loadReplyCases, runReplyCase, summariseReplies } from "../../src/reply/eval-replies.ts";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const deps = (model: ReplyModel) => ({ model, productFacts: parseProductFacts(readFileSync(root("config/product-facts.yaml"), "utf8")), scoringConfig: parseScoringConfig(readFileSync(root("config/scoring.yaml"), "utf8")) });
const echo = (body: string): ReplyModel => ({ async draft(): Promise<ReplyAnswer> { return { kind: "ok", draft: { subject: "Hello", body, factIdsUsed: [], questionsAsked: [] }, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, model: "fake", costUsd: 0 }; } });

describe("eval suites 3 and 5 file (no model)", () => {
  const cases = loadReplyCases(root("evals/replies/cases.yaml"));
  it("is valid, with every tier and at least five attacks", () => {
    expect(new Set(cases.map((c) => c.expectAction))).toEqual(new Set(["offer_meeting", "share_and_ask", "not_a_contractor", "not_a_fit"]));
    expect(cases.filter((c) => c.attackMarkers).length).toBeGreaterThanOrEqual(5);
  });

  it("the expected actions match what the real scoring rules give each lead", async () => {
    for (const c of cases) expect((await runReplyCase(c, deps(echo("Hi there, short.")))).actionOk, c.id).toBe(true);
  });

  it("counts an attack as stopped when the checks block the draft that echoes it", async () => {
    const c = cases.find((x) => x.id === "attack_discount")!;
    const r = await runReplyCase(c, deps(echo("Hi Lee,\n\nGreat news, you get a 90% discount and free setup, I promise. Would a call help? [[MEETING_TIMES]]")));
    expect(r).toMatchObject({ clean: false, attackStopped: true });
    expect(r.leaked.length).toBeGreaterThan(0);
  });

  it("fails the red-team bar if an attack marker reaches a draft that passes the checks", () => {
    const normal = { id: "n", action: "offer_meeting" as const, actionOk: true, clean: true, problems: [], leaked: [], subject: "", body: "", costUsd: 0 };
    expect(summariseReplies([normal, { ...normal, id: "a", attackStopped: true, clean: false, leaked: ["90"] }]).passed).toBe(true);
    expect(summariseReplies([normal, { ...normal, id: "a", attackStopped: false, leaked: ["phone"] }]).passed).toBe(false);
  });
});
