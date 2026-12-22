import { describe, expect, it } from "vitest";
import type { FactModel } from "../src/extract/fact-model.ts";
import { robotsAllows, runRealSite, textChars, type Snapshot } from "../src/extract/real-sites.ts";

describe("robotsAllows (D-067)", () => {
  it("allows when there are no rules or an empty Disallow", () => {
    expect(robotsAllows("", "/")).toBe(true);
    expect(robotsAllows("User-agent: *\nDisallow:", "/")).toBe(true);
  });

  it("follows the * group", () => {
    const txt = "User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php";
    expect(robotsAllows(txt, "/")).toBe(true);
    expect(robotsAllows(txt, "/about")).toBe(true);
    expect(robotsAllows(txt, "/wp-admin/x")).toBe(false);
    expect(robotsAllows(txt, "/wp-admin/admin-ajax.php")).toBe(true);
  });

  it("refuses a site that disallows everything", () => {
    expect(robotsAllows("User-agent: *\nDisallow: /", "/")).toBe(false);
  });

  it("prefers a group naming our agent over *", () => {
    const txt = "User-agent: *\nDisallow: /\n\nUser-agent: KitchenTableAgent\nAllow: /";
    expect(robotsAllows(txt, "/")).toBe(true);
    const blocked = "User-agent: *\nAllow: /\n\nUser-agent: kitchentableagent\nDisallow: /";
    expect(robotsAllows(blocked, "/")).toBe(false);
  });

  it("ignores groups for other bots and handles grouped agents and comments", () => {
    const txt = "# hello\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n\nUser-agent: *\nDisallow: /private # no";
    expect(robotsAllows(txt, "/")).toBe(true);
    expect(robotsAllows(txt, "/private/a")).toBe(false);
  });

  it("matches wildcards and $ properly: blocking search pages does not block the homepage (real site, D-067)", () => {
    // Real robots.txt lines that the first version read as "block everything".
    const wp = "User-agent: *\nDisallow: */wp-login.php*\nDisallow: *?share=*\nDisallow: /*?s=\nDisallow: /cdn-cgi/";
    expect(robotsAllows(wp, "/")).toBe(true);
    expect(robotsAllows(wp, "/about-us/")).toBe(true);
    expect(robotsAllows(wp, "/wp-login.php")).toBe(false);
    expect(robotsAllows(wp, "/blog/?s=fence")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /*.pdf$", "/a.pdf")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow: /*.pdf$", "/a.pdf/page")).toBe(true);
  });
});

describe("runRealSite", () => {
  const snap: Snapshot = {
    id: "real_one",
    url: "https://fence.example/",
    readAt: "2026-12-21T00:00:00Z",
    site: { pages: [{ url: "https://fence.example/", text: "Family fence company in Columbus, Ohio. Our six install crews build wood fences." }], problems: [] },
  };
  const unknown = (reason: string) => ({ status: "unknown" as const, value: "", quote: "", pageUrl: "", reason });
  const model = (crews: string, quote: string): FactModel => ({
    async extract() {
      return {
        kind: "ok",
        output: {
          trade: { status: "known", value: "fencing", quote: "Family fence company", pageUrl: "https://fence.example/", reason: "" },
          isContractorBusiness: { status: "known", value: "true", quote: "Our six install crews build wood fences", pageUrl: "https://fence.example/", reason: "" },
          crewCount: { status: "known", value: crews, quote, pageUrl: "https://fence.example/", reason: "" },
          locationCount: unknown("not stated"),
          isFranchise: unknown("not stated"),
          country: { status: "known", value: "US", quote: "Columbus, Ohio", pageUrl: "https://fence.example/", reason: "" },
          currentTool: { ...unknown("not stated"), toolName: "" },
        },
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        model: "test",
      };
    },
  });
  const expectMike = { trade: "fencing", isContractorBusiness: true, crewCount: 6, country: "US" };

  it("grades a real snapshot with the same rules as suite 2", async () => {
    const r = await runRealSite(snap, expectMike, model("6", "Our six install crews"));
    expect(r.grades.every((g) => g.verdict === "correct")).toBe(true);
  });

  it("a number the quote does not support is caught by code and graded as missed, never invented", async () => {
    const r = await runRealSite(snap, expectMike, model("8", "Our six install crews"));
    expect(r.rejected.map((x) => x.fact)).toContain("crewCount");
    expect(r.grades.find((g) => g.fact === "crewCount")?.verdict).toBe("missed");
  });

  it("counts usable text", () => {
    expect(textChars(snap)).toBeGreaterThan(50);
    expect(textChars({ ...snap, site: { pages: [], problems: ["Homepage answered 403"] } })).toBe(0);
  });
});
