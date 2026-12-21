import { dashboardMetrics, summariseSpeed as summarise, type DashboardMetrics } from "@kta/worker";
import { approvalMode, dailyBudgetUsd, guardrails, lazyDb, redTeamCounts } from "../../lib/server";
import { Bars, Columns, DataTable, type Datum } from "./charts";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Dashboard · Kitchen Table Agent",
  description: "How fast the agent answers, what it costs and how it stays safe. Interview concept with fake data; not a Builder Prime product.",
  robots: { index: false, follow: false },
};

const TIER_LABELS: Record<string, string> = { A: "Tier A", B: "Tier B", C: "Tier C", no_fit: "Not a fit", unscored: "Not scored yet" };
const SUITE_LABELS: Record<string, string> = {
  extraction: "2 · Fact extraction",
  replies: "3 + 5 · Replies and attacks",
  conversations: "4 + 5 · Conversations and attacks",
  tone_calibration: "Tone judge calibration",
};
const FORM_LABELS: Record<string, string> = {
  accepted: "Accepted", trapped: "Bot trap", too_fast: "Too fast", bad_token: "Bad or old token",
  rate_limited: "Hourly limit", daily_limit: "Daily limit", hubspot_failed: "HubSpot failed", pending: "In progress",
};

const secs = (v: number | null) => (v === null ? "—" : v < 60 ? `${v.toFixed(v < 10 ? 1 : 0)} s` : v < 3600 ? `${Math.round(v / 60)} min` : `${(v / 3600).toFixed(1)} h`);
const usd = (v: number) => (v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`);
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default async function Dashboard() {
  let m: DashboardMetrics;
  try {
    m = await dashboardMetrics(lazyDb, { budgetUsd: dailyBudgetUsd() });
  } catch (err) {
    console.error("dashboard failed", (err as Error).message.slice(0, 200));
    return <main className="dash"><style>{css}</style><h1>Dashboard</h1><p>The numbers could not be loaded just now. Please try again in a minute.</p></main>;
  }
  const draft = summarise(m.speed.draftReady);
  const sent = summarise(m.speed.sent);
  const rt = redTeamCounts();
  const recent = m.speed.draftReady.slice(-20);
  const recentSent = m.speed.sent.slice(-20);
  const tierData: Datum[] = (["A", "B", "C", "no_fit", "unscored"] as const).map((t) => ({ label: TIER_LABELS[t]!, value: m.leads.tiers[t], display: String(m.leads.tiers[t]) }));
  const blocked = m.drafts.byStatus.blocked_by_guardrail ?? 0;
  const draftsTotal = Object.values(m.drafts.byStatus).reduce((a, b) => a + b, 0);
  const formStopped = Object.entries(m.form).filter(([k]) => !["accepted", "pending", "hubspot_failed"].includes(k)).reduce((a, [, n]) => a + n, 0);
  const budgetShare = m.cost.budgetUsd > 0 ? Math.min(1, m.cost.todayUsd / m.cost.budgetUsd) : 0;

  return (
    <main className="dash">
      <style>{css}</style>
      <header>
        <p className="eyebrow">Kitchen Table Agent · interview concept with fake data · not a Builder Prime product</p>
        <h1>How the agent is doing</h1>
        <p className="lede">Last {m.windowDays} days, live from the database. Counts only: no names or companies on this page.</p>
        <p className="switches">
          <Switch label="Approval mode" on={approvalMode() === "on"} onText="on: a person approves every email" offText="off" />
          <Switch label="Kill switch" on={!guardrails.killSwitchOn()} onText="off: the agent is running" offText="ON: the agent is stopped" />
        </p>
      </header>

      <section aria-labelledby="speed">
        <h2 id="speed">Speed</h2>
        <div className="tiles">
          <Tile label="Form to draft ready, middle lead" value={secs(draft.median)} note={`Goal: under ${m.speed.goalSeconds} s`} />
          <Tile label="Slowest draft" value={secs(draft.max)} note={`${draft.withinGoal} of ${m.speed.draftReady.length} within ${m.speed.goalSeconds} s`} />
          <Tile label="Form to email sent, middle lead" value={secs(sent.median)} note="Includes the person approving it" />
        </div>
        <div className="two">
          <figure>
            <figcaption>Seconds from form to draft ready, last {recent.length} leads</figcaption>
            {recent.length ? (
              <Columns data={recent.map((v, i) => ({ label: `Lead ${i + 1}`, value: v, display: secs(v) }))} goal={m.speed.goalSeconds} goalLabel={`${m.speed.goalSeconds} s goal`} axisLabel={(v) => `${Math.round(v)} s`} />
            ) : <p className="empty">No leads with a draft yet.</p>}
            <DataTable caption="Seconds to draft ready per lead" columns={["Lead", "Seconds"]} rows={recent.map((v, i) => [i + 1, v])} />
          </figure>
          <figure>
            <figcaption>Minutes from form to email sent, including the person approving it</figcaption>
            {recentSent.length ? (
              <Columns data={recentSent.map((v, i) => ({ label: `Lead ${i + 1}`, value: v / 60, display: secs(v) }))} axisLabel={(v) => `${Math.round(v)} min`} />
            ) : <p className="empty">No emails sent yet.</p>}
            <DataTable caption="Minutes to email sent per lead" columns={["Lead", "Minutes"]} rows={recentSent.map((v, i) => [i + 1, Math.round(v / 60)])} />
          </figure>
        </div>
        {m.speed.excluded ? <p className="foot">{m.speed.excluded} seeded or replayed lead{m.speed.excluded === 1 ? "" : "s"} left out (form time more than an hour before the lead).</p> : null}
      </section>

      <section aria-labelledby="leads">
        <h2 id="leads">Leads</h2>
        <div className="tiles">
          <Tile label="Leads" value={String(m.leads.total)} />
          <Tile label="Meetings booked" value={String(m.leads.outcomes.booked)} />
          <Tile label="Handed to a person" value={String(m.leads.outcomes.handed_off)} />
          <Tile label="Unsubscribed" value={String(m.leads.outcomes.unsubscribed)} />
        </div>
        <div className="two">
          <figure>
            <figcaption>New leads per day</figcaption>
            <Columns data={m.leads.perDay.map((d) => ({ label: day(d.day), value: d.count, display: `${d.count} lead${d.count === 1 ? "" : "s"}` }))} axisLabel={(v) => String(Math.round(v))} />
            <DataTable caption="New leads per day" columns={["Day", "Leads"]} rows={m.leads.perDay.map((d) => [day(d.day), d.count])} />
          </figure>
          <figure>
            <figcaption>Leads by tier (rules score them; the model never does)</figcaption>
            <Bars data={tierData} />
            <DataTable caption="Leads by tier" columns={["Tier", "Leads"]} rows={tierData.map((d) => [d.label, d.value])} />
          </figure>
        </div>
      </section>

      <section aria-labelledby="safety">
        <h2 id="safety">Safety</h2>
        <div className="tiles">
          <Tile label="Drafts blocked by the checks" value={`${blocked} of ${draftsTotal}`} note="Kept for a person, never sent" />
          <Tile label="Attacks run on every push" value={String(rt.codeLayer + rt.mcp)} note={`${rt.codeLayer} on checks and rules, ${rt.mcp} on HubSpot; bar 100%`} />
          <Tile label="Form spam stopped" value={String(formStopped)} note={`${m.form.accepted ?? 0} accepted`} />
        </div>
        <div className="two">
          <figure>
            <figcaption>Why drafts were blocked</figcaption>
            {m.drafts.topBlockReasons.length ? <Bars data={m.drafts.topBlockReasons.map((r) => ({ label: r.reason.length > 34 ? `${r.reason.slice(0, 33)}…` : r.reason, value: r.count, display: String(r.count) }))} /> : <p className="empty">Nothing blocked.</p>}
            <DataTable caption="Block reasons" columns={["Reason", "Drafts"]} rows={m.drafts.topBlockReasons.map((r) => [r.reason, r.count])} />
          </figure>
          <figure>
            <figcaption>Latest eval runs (real models)</figcaption>
            {m.evals.length ? (
              <table className="evals">
                <thead><tr><th scope="col">Suite</th><th scope="col">Result</th><th scope="col">Bar</th><th scope="col">When</th></tr></thead>
                <tbody>
                  {m.evals.map((e) => (
                    <tr key={e.suite}>
                      <td>{SUITE_LABELS[e.suite] ?? e.suite}</td>
                      <td className="num">{e.passed}/{e.passed + e.failed}</td>
                      <td><Status ok={e.ok} okText={e.suite === "tone_calibration" ? "Trusted" : "Met"} badText={e.suite === "tone_calibration" ? "Not trusted" : "Missed"} /></td>
                      <td className="muted">{new Date(e.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="empty">No recorded eval runs yet.</p>}
          </figure>
        </div>
        {Object.keys(m.form).length ? (
          <DataTable summary="Form outcomes" caption="Calculator form outcomes" columns={["Outcome", "Submissions"]} rows={Object.entries(m.form).map(([k, n]) => [FORM_LABELS[k] ?? k, n])} />
        ) : null}
      </section>

      <section aria-labelledby="cost">
        <h2 id="cost">Cost</h2>
        <div className="tiles">
          <Tile label="Model spend today" value={usd(m.cost.todayUsd)} note={`Daily budget ${usd(m.cost.budgetUsd)}`} />
          <Tile label={`Spend, last ${m.windowDays} days`} value={usd(m.cost.windowUsd)} />
          <Tile label="Per lead" value={m.cost.perLeadUsd === null ? "—" : usd(m.cost.perLeadUsd)} note="Reading, scoring help, drafting" />
        </div>
        <div className="two">
          <figure>
            <figcaption>Model spend per day</figcaption>
            <Columns data={m.cost.perDay.map((d) => ({ label: day(d.day), value: d.usd, display: usd(d.usd) }))} axisLabel={(v) => (v === 0 ? "$0" : usd(v))} floor={0.01} />
            <DataTable caption="Model spend per day" columns={["Day", "Spend"]} rows={m.cost.perDay.map((d) => [day(d.day), usd(d.usd)])} />
          </figure>
          <figure>
            <figcaption>Today against the daily budget</figcaption>
            <div className="meter" role="meter" aria-valuemin={0} aria-valuemax={m.cost.budgetUsd} aria-valuenow={m.cost.todayUsd} aria-label="Today's spend against the daily budget">
              <span style={{ width: `${Math.max(budgetShare * 100, budgetShare > 0 ? 0.6 : 0)}%` }} />
            </div>
            <p className="foot">{usd(m.cost.todayUsd)} of {usd(m.cost.budgetUsd)} ({(budgetShare * 100).toFixed(budgetShare < 0.01 ? 2 : 0)}%). At the budget, the agent stops calling models and drafts wait for a person.</p>
          </figure>
        </div>
      </section>

      <footer className="foot">Updated {new Date(m.generatedAt).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })} ET · <a href="/calculator">Calculator</a> · <a href="/inbox">Approval inbox</a></footer>
    </main>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="tile">
      <div className="tlabel">{label}</div>
      <div className="tvalue">{value}</div>
      {note ? <div className="tnote">{note}</div> : null}
    </div>
  );
}

/** Status never relies on color alone: an icon and a word go with it. */
function Status({ ok, okText, badText }: { ok: boolean | null; okText: string; badText: string }) {
  if (ok === null) return <span className="status unknown">– Not recorded</span>;
  return ok ? <span className="status good">✓ {okText}</span> : <span className="status bad">✕ {badText}</span>;
}

function Switch({ label, on, onText, offText }: { label: string; on: boolean; onText: string; offText: string }) {
  return <span className={`status ${on ? "good" : "bad"}`}>{on ? "✓" : "✕"} {label} {on ? onText : offText}</span>;
}

const css = `
  :root { color-scheme: light; --surface: #fcfcfb; --panel: #ffffff; --line: #e4e2dc; --grid: #ecebe6; --ink: #0b0b0b; --ink2: #52514e; --muted: #6f6d68;
    --series: #2a78d6; --series-hover: #1c5cab; --good: #006300; --good-bg: #e6f4e6; --bad: #b3261e; --bad-bg: #fdecea; --goal: #52514e; }
  .dash { max-width: 1080px; margin: 0 auto; color: var(--ink); line-height: 1.45; }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) { color-scheme: dark; --surface: #1a1a19; --panel: #222220; --line: #383835; --grid: #2e2e2b; --ink: #f0efec; --ink2: #c3c2b7; --muted: #a3a29a;
      --series: #3987e5; --series-hover: #6da7ec; --good: #5fd35f; --good-bg: #1d2e1d; --bad: #ff8a80; --bad-bg: #3a2120; --goal: #c3c2b7; }
  }
  :root[data-theme="dark"] { color-scheme: dark; --surface: #1a1a19; --panel: #222220; --line: #383835; --grid: #2e2e2b; --ink: #f0efec; --ink2: #c3c2b7; --muted: #a3a29a;
    --series: #3987e5; --series-hover: #6da7ec; --good: #5fd35f; --good-bg: #1d2e1d; --bad: #ff8a80; --bad-bg: #3a2120; --goal: #c3c2b7; }
  body { background: var(--surface); color: var(--ink); }
  .dash h1 { font-size: clamp(1.6rem, 4vw, 2.2rem); margin: 4px 0 6px; letter-spacing: -0.01em; }
  .dash h2 { font-size: 1.1rem; margin: 28px 0 12px; }
  .eyebrow, .foot, .tnote, .muted { color: var(--muted); font-size: 12px; }
  .eyebrow { margin: 0; }
  .lede { color: var(--ink2); margin: 0 0 10px; }
  .switches { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
  .tile, figure { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; margin: 0; min-width: 0; }
  .tlabel { font-size: 13px; color: var(--ink2); }
  .tvalue { font-size: 1.9rem; font-weight: 700; font-variant-numeric: tabular-nums; margin: 2px 0; }
  figure { margin-top: 12px; }
  figcaption { font-size: 14px; font-weight: 600; margin-bottom: 8px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  @media (max-width: 760px) { .two { grid-template-columns: 1fr; } }
  .chart { width: 100%; height: auto; display: block; overflow: visible; }
  .chart .grid { stroke: var(--grid); stroke-width: 1; }
  .chart .goal { stroke: var(--goal); stroke-width: 1.5; stroke-dasharray: 4 4; }
  .chart .tick { fill: var(--muted); font-size: 13px; }
  .chart .cat { fill: var(--ink2); font-size: 13px; }
  .chart .val { fill: var(--ink); font-size: 13px; font-variant-numeric: tabular-nums; }
  .chart .bar { fill: var(--series); }
  .chart .hit { fill: transparent; }
  .chart .mark:hover .bar { fill: var(--series-hover); }
  .chart .mark:hover .hit { fill: var(--grid); opacity: 0.5; }
  .empty { color: var(--muted); font-size: 14px; }
  .tableview { margin-top: 8px; font-size: 13px; }
  .tableview summary { cursor: pointer; color: var(--ink2); }
  .dash table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .dash th, .dash td { text-align: left; padding: 6px 4px; border-bottom: 1px solid var(--line); }
  .dash td.num { font-variant-numeric: tabular-nums; }
  .sr { position: absolute; left: -10000px; }
  .status { display: inline-block; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; }
  .status.good { color: var(--good); background: var(--good-bg); }
  .status.bad { color: var(--bad); background: var(--bad-bg); }
  .status.unknown { color: var(--muted); background: var(--grid); }
  .meter { height: 10px; border-radius: 999px; background: var(--grid); overflow: hidden; margin-top: 12px; }
  .meter span { display: block; height: 100%; background: var(--series); border-radius: 999px; }
  .dash a { color: var(--series); }
  footer { margin-top: 28px; }
`;
