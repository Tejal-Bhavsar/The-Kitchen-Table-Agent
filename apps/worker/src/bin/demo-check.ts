/**
 * Pre-demo check (step 11, D-065): run it the morning of the interview.
 * Every line is green or red; nothing secret is printed.
 *   pnpm --filter @kta/worker demo:check
 */
import { createPostgresDb } from "../postgres.ts";

const BASE = (process.env.PUBLIC_BASE_URL || "https://the-kitchen-table-agent.vercel.app").replace(/\/$/, "");
const results: Array<{ ok: boolean; what: string; detail: string }> = [];
const check = (ok: boolean, what: string, detail = "") => results.push({ ok, what, detail });

async function get(path: string): Promise<{ status: number; text: string }> {
  try {
    const r = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(15_000) });
    return { status: r.status, text: await r.text() };
  } catch (err) {
    return { status: 0, text: (err as Error).message };
  }
}

// 1. The live site and what it has switched on.
const status = await get("/api/status");
let s: Record<string, unknown> = {};
try {
  s = JSON.parse(status.text) as Record<string, unknown>;
} catch {}
check(status.status === 200, "Live site answers", `${BASE} → ${status.status}`);
for (const [key, label] of [
  ["database", "Database (Neon)"],
  ["webhooks", "HubSpot webhooks verified"],
  ["hubspot", "HubSpot key"],
  ["models", "Claude API key"],
  ["email", "Email to the demo inbox"],
  ["booking", "Booking (meeting link)"],
  ["form", "Calculator form"],
  ["inbox", "Approval inbox password"],
] as const) {
  check(s[key] === true, label, s[key] === true ? "on" : "off");
}
check(s.approvalMode === "on", "Approval mode on", String(s.approvalMode ?? "?"));
check(s.killSwitch === "off", "Kill switch off", String(s.killSwitch ?? "?"));

// 2. The pages the demo opens.
for (const [path, marker, label] of [
  ["/calculator", "Send my results", "Calculator page, sending on"],
  ["/demo-sites/buckeye-fence", "Our six install crews", "Fictional contractor site"],
  ["/dashboard", "How the agent is doing", "Dashboard"],
  ["/inbox", "Sign in", "Inbox login"],
] as const) {
  const r = await get(path);
  check(r.status === 200 && r.text.includes(marker), label, `${path} → ${r.status}`);
}

// 3. Open meeting times in the next days (the booking step needs them).
if (process.env.HUBSPOT_SERVICE_KEY && process.env.HUBSPOT_MEETING_SLUG) {
  const { meetingSlugFrom } = await import("@kta/mcp-hubspot");
  const slug = meetingSlugFrom(process.env.HUBSPOT_MEETING_SLUG);
  try {
    const r = await fetch(`https://api.hubapi.com/scheduler/v3/meetings/meeting-links/book/availability-page/${encodeURIComponent(slug)}?timezone=America%2FNew_York`, {
      headers: { authorization: `Bearer ${process.env.HUBSPOT_SERVICE_KEY}` },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await r.json()) as { linkAvailability?: { linkAvailabilityByDuration?: Record<string, { availabilities?: Array<{ startMillisUtc: number }> }> } };
    const soon = Object.values(body.linkAvailability?.linkAvailabilityByDuration ?? {})
      .flatMap((d) => d.availabilities ?? [])
      .filter((a) => a.startMillisUtc > Date.now() + 2 * 3600_000 && a.startMillisUtc < Date.now() + 8 * 86_400_000);
    check(r.ok && soon.length >= 3, "Open meeting times in the next week", `${soon.length} slots`);
  } catch (err) {
    check(false, "Open meeting times in the next week", (err as Error).message.slice(0, 80));
  }
} else {
  check(false, "Open meeting times in the next week", "HUBSPOT_SERVICE_KEY or HUBSPOT_MEETING_SLUG not in .env");
}

// 4. Today's spend and the latest evals.
if (process.env.DATABASE_URL) {
  const db = createPostgresDb(process.env.DATABASE_URL);
  const spend = await db.query<{ usd: string }>("select coalesce(sum(cost_usd), 0)::text usd from agent_actions where created_at >= date_trunc('day', now())");
  const budget = Number(process.env.DAILY_TOKEN_BUDGET_USD) || 5;
  const usd = Number(spend.rows[0]?.usd ?? 0);
  check(usd < budget * 0.5, "Plenty of today's model budget left", `$${usd.toFixed(2)} of $${budget}`);
  const evals = await db.query<{ suite: string; details: { summary?: { passed?: boolean } } }>(
    "select distinct on (suite) suite, details from eval_runs where suite in ('extraction', 'replies', 'conversations') order by suite, created_at desc",
  );
  for (const e of evals.rows) check(e.details?.summary?.passed === true, `Latest ${e.suite} eval met its bar`, "");
  await db.end();
}

// 5. The demo inbox must be set locally too, or the trick-the-agent step cannot be shown in email.
check(Boolean(process.env.DEMO_INBOX), "DEMO_INBOX in .env", "");

for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.what}${r.detail ? `  (${r.detail})` : ""}`);
const bad = results.filter((r) => !r.ok).length;
console.log(bad ? `\n${bad} to fix before the demo.` : "\nAll green. Good luck!");
process.exit(bad ? 1 : 0);
