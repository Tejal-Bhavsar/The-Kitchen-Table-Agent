"use client";

import { ADJACENT_TRADES, CORE_TRADES, CalculatorInputSchema, calculateProfit, defaultUpliftPct, type CalculatorConfig, type ResponseHabit } from "@kta/core";
import { useMemo, useState, type FormEvent } from "react";

const TRADE_LABELS: Record<string, string> = {
  windows_doors: "Windows and doors",
  concrete_coatings: "Concrete coatings",
  flooring: "Flooring",
  fencing: "Fencing",
  one_day_bath: "One day bath",
  roofing: "Roofing",
  siding: "Siding",
  remodeling: "Remodeling",
  painting: "Painting",
  outdoor_living: "Outdoor living",
  general_contractor: "General contracting",
  other: "Something else",
};
const TRADES = [...CORE_TRADES, ...ADJACENT_TRADES, "general_contractor", "other"] as const;

const HABITS: Array<{ value: ResponseHabit; label: string }> = [
  { value: "within_5_minutes", label: "Within 5 minutes" },
  { value: "within_1_hour", label: "Within an hour" },
  { value: "same_day", label: "The same day" },
  { value: "next_day", label: "The next day" },
  { value: "longer", label: "Longer than a day" },
];

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

type Numbers = Record<"avgJobValueUsd" | "materialCostPct" | "laborCostPct" | "leadsPerMonth" | "costPerLeadUsd" | "closeRatePct", string>;

const NUMBER_FIELDS: Array<{ key: keyof Numbers; label: string; hint: string; prefix?: string; suffix?: string; max: number }> = [
  { key: "avgJobValueUsd", label: "Average job value", hint: "What a typical job brings in", prefix: "$", max: 1_000_000 },
  { key: "materialCostPct", label: "Materials", hint: "Share of the job value", suffix: "%", max: 100 },
  { key: "laborCostPct", label: "Labor", hint: "Share of the job value", suffix: "%", max: 100 },
  { key: "leadsPerMonth", label: "New leads a month", hint: "Calls, forms, bought leads", max: 100_000 },
  { key: "costPerLeadUsd", label: "Cost per lead", hint: "What you pay for one lead", prefix: "$", max: 10_000 },
  { key: "closeRatePct", label: "Close rate", hint: "Leads that become jobs", suffix: "%", max: 100 },
];

interface Props {
  assumptions: CalculatorConfig;
  /** Null when FORM_SECRET is not set: the numbers still work, sending is off. */
  formToken: string | null;
}

type Sent = { state: "idle" } | { state: "sending" } | { state: "sent" } | { state: "error"; message: string; fields?: Record<string, string> };

export function CalculatorForm({ assumptions, formToken }: Props) {
  const [trade, setTrade] = useState<string>("fencing");
  const [habit, setHabit] = useState<ResponseHabit>("next_day");
  const [nums, setNums] = useState<Numbers>({ avgJobValueUsd: "8000", materialCostPct: "40", laborCostPct: "25", leadsPerMonth: "40", costPerLeadUsd: "60", closeRatePct: "20" });
  const [uplift, setUplift] = useState<number | null>(null); // null: our default for the habit
  const [firstName, setFirstName] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [companyWebsite, setCompanyWebsite] = useState("");
  const [consent, setConsent] = useState(false);
  const [walkthrough, setWalkthrough] = useState(true);
  const [crews, setCrews] = useState("");
  const [tool, setTool] = useState("");
  const [trap, setTrap] = useState("");
  const [sent, setSent] = useState<Sent>({ state: "idle" });

  const defaultUplift = defaultUpliftPct(habit, assumptions);
  const upliftShown = uplift ?? Math.round(defaultUplift);

  const input = useMemo(() => {
    const parsed = CalculatorInputSchema.safeParse({
      trade,
      responseHabit: habit,
      ...Object.fromEntries(Object.entries(nums).map(([k, v]) => [k, v.trim() === "" ? NaN : Number(v)])),
      ...(uplift !== null ? { fasterReplyUpliftPct: uplift } : {}),
    });
    return parsed.success ? { ok: true as const, value: parsed.data } : { ok: false as const, message: parsed.error.issues[0]?.message ?? "Check the numbers" };
  }, [trade, habit, nums, uplift]);
  const result = input.ok ? calculateProfit(input.value, assumptions) : null;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!input.ok || !formToken) return;
    setSent({ state: "sending" });
    try {
      const res = await fetch("/api/calculator", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          firstName,
          companyName,
          ...(companyWebsite.trim() ? { companyWebsite } : {}),
          // Optional business questions (D-070): sent only when answered, never guessed.
          calculator: {
            ...input.value,
            ...(crews.trim() !== "" && Number.isInteger(Number(crews)) ? { crewCount: Number(crews) } : {}),
            ...(tool ? { currentTool: tool } : {}),
          },
          consent,
          wantsWalkthrough: walkthrough,
          formToken,
          trap,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; fields?: Record<string, string> };
      if (res.ok && body.ok) setSent({ state: "sent" });
      else setSent({ state: "error", message: body.error ?? "Something went wrong. Please try again.", ...(body.fields ? { fields: body.fields } : {}) });
    } catch {
      setSent({ state: "error", message: "Could not reach the server. Please try again." });
    }
  }

  const fieldError = (name: string) => (sent.state === "error" ? sent.fields?.[name] : undefined);

  return (
    <div className="calc">
      <style>{css}</style>
      <header className="top">
        <p className="eyebrow">Kitchen Table Agent · interview concept with fake data · not a Builder Prime product</p>
        <h1>What is a slow reply costing you?</h1>
        <p className="lede">Put in your own numbers. You will see your profit per job, your profit a month, and an estimate of what slower follow-up may cost.</p>
      </header>

      <div className="grid">
        <section className="panel" aria-labelledby="numbers">
          <h2 id="numbers">Your numbers</h2>
          <label className="field">
            <span>Trade</span>
            <select value={trade} onChange={(e) => setTrade(e.target.value)}>
              {TRADES.map((t) => <option key={t} value={t}>{TRADE_LABELS[t]}</option>)}
            </select>
          </label>
          <div className="pair">
            {NUMBER_FIELDS.map((f) => (
              <label className="field" key={f.key}>
                <span>{f.label}</span>
                <span className="affix">
                  {f.prefix ? <em>{f.prefix}</em> : null}
                  <input inputMode="decimal" type="number" min={0} max={f.max} step="any" value={nums[f.key]} aria-describedby={`${f.key}-hint`}
                    onChange={(e) => setNums({ ...nums, [f.key]: e.target.value })} />
                  {f.suffix ? <em>{f.suffix}</em> : null}
                </span>
                <small id={`${f.key}-hint`}>{f.hint}</small>
              </label>
            ))}
          </div>
          <label className="field">
            <span>How fast do you usually answer a new lead?</span>
            <select value={habit} onChange={(e) => { setHabit(e.target.value as ResponseHabit); setUplift(null); }}>
              {HABITS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
            </select>
          </label>
        </section>

        <section className="panel results" aria-labelledby="results" aria-live="polite">
          <h2 id="results">Your results</h2>
          {result ? (
            <>
              <dl className="stats">
                <div><dt>Profit per job</dt><dd>{usd(result.profitPerJobUsd)}</dd></div>
                <div><dt>Jobs a month</dt><dd>{result.jobsPerMonth.toLocaleString("en-US")}</dd></div>
                <div><dt>Profit a month, after lead costs</dt><dd className={result.monthlyProfitUsd < 0 ? "neg" : ""}>{usd(result.monthlyProfitUsd)}</dd></div>
              </dl>
              <div className="loss">
                <p className="tag">Estimate</p>
                <p className="big">{usd(result.monthlyLossUsd)}<span> a month</span></p>
                <p>Profit you may be missing from slower replies, if answering within 5 minutes won you <strong>{result.upliftPct}% more jobs</strong>{result.fastCloseRatePct >= assumptions.maxCloseRatePct ? ` (capped at a ${assumptions.maxCloseRatePct}% close rate)` : ""}.</p>
                {habit === "within_5_minutes" && uplift === null ? <p className="muted">You already answer fast, so we assume no gain. Move the slider if you think otherwise.</p> : null}
              </div>
              <label className="field slider">
                <span>Your guess: answering within 5 minutes would win me <strong>{upliftShown}%</strong> more jobs</span>
                <input type="range" min={0} max={100} step={1} value={Math.min(upliftShown, 100)} onChange={(e) => setUplift(Number(e.target.value))} aria-label="More jobs won by answering within 5 minutes, in percent" />
                <small>
                  {uplift === null ? `Our starting guess for “${HABITS.find((h) => h.value === habit)!.label.toLowerCase()}” is ${Math.round(defaultUplift)}%. ` : <button type="button" className="link" onClick={() => setUplift(null)}>Back to our starting guess ({Math.round(defaultUplift)}%)</button>}
                </small>
              </label>
              <p className="basis">About this estimate: {assumptions.basis} Assumptions version {assumptions.version}.</p>
            </>
          ) : (
            <p className="muted">{input.ok ? "" : input.message}</p>
          )}
        </section>
      </div>

      <section className="panel send" aria-labelledby="send">
        <h2 id="send">Want a person to look at this with you?</h2>
        {sent.state === "sent" ? (
          <div className="done" role="status">
            <p><strong>Thanks, it is on its way.</strong> The agent is reading your answers and drafting a reply now.</p>
            <p className="muted">This is a demo: the reply goes to a person in the approval inbox first, and never to a real email address.</p>
          </div>
        ) : !formToken ? (
          <p className="muted">Sending is switched off in this demo right now. The numbers above still work.</p>
        ) : (
          <form onSubmit={onSubmit} noValidate>
            <p className="muted">Demo: please use made-up details. We do not ask for your email; replies go to the demo inbox.</p>
            <div className="pair">
              <label className="field"><span>First name</span>
                <input value={firstName} maxLength={60} required autoComplete="off" onChange={(e) => setFirstName(e.target.value)} aria-invalid={!!fieldError("firstName")} />
                {fieldError("firstName") ? <small className="err">{fieldError("firstName")}</small> : null}
              </label>
              <label className="field"><span>Company</span>
                <input value={companyName} maxLength={120} required autoComplete="off" onChange={(e) => setCompanyName(e.target.value)} aria-invalid={!!fieldError("companyName")} />
                {fieldError("companyName") ? <small className="err">{fieldError("companyName")}</small> : null}
              </label>
            </div>
            <label className="field"><span>Company website <small>(optional)</small></span>
              <input value={companyWebsite} maxLength={200} placeholder="yourcompany.com" autoComplete="off" onChange={(e) => setCompanyWebsite(e.target.value)} aria-invalid={!!fieldError("companyWebsite")} />
              {fieldError("companyWebsite") ? <small className="err">{fieldError("companyWebsite")}</small> : null}
            </label>
            <div className="pair">
              <label className="field"><span>Crews you run <small>(optional)</small></span>
                <input type="number" inputMode="numeric" min={0} max={10000} step={1} value={crews} placeholder="e.g. 4" autoComplete="off" onChange={(e) => setCrews(e.target.value)} aria-invalid={!!fieldError("calculator.crewCount")} />
                {fieldError("calculator.crewCount") ? <small className="err">{fieldError("calculator.crewCount")}</small> : null}
              </label>
              <label className="field"><span>What runs your jobs today? <small>(optional)</small></span>
                <select value={tool} onChange={(e) => setTool(e.target.value)}>
                  <option value="">Rather not say</option>
                  <option value="paper">Paper and whiteboards</option>
                  <option value="spreadsheet">Spreadsheets</option>
                  <option value="competitor">Other contractor software</option>
                  <option value="general_crm">A general CRM</option>
                  <option value="none">Nothing yet</option>
                  <option value="other">Something else</option>
                </select>
              </label>
            </div>
            {/* Hidden from people and screen readers; bots fill it. */}
            <div className="hp" aria-hidden="true">
              <label>Leave this empty<input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} /></label>
            </div>
            <label className="check"><input type="checkbox" checked={walkthrough} onChange={(e) => setWalkthrough(e.target.checked)} /> I would like a short walkthrough</label>
            <label className="check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} aria-invalid={!!fieldError("consent")} /> I agree to be contacted about my results. I can unsubscribe at any time.</label>
            {fieldError("consent") ? <small className="err">{fieldError("consent")}</small> : null}
            {sent.state === "error" ? <p className="err" role="alert">{sent.message}</p> : null}
            <button type="submit" disabled={!consent || !input.ok || sent.state === "sending"}>{sent.state === "sending" ? "Sending…" : "Send my results"}</button>
          </form>
        )}
      </section>
    </div>
  );
}

const css = `
  :root { --bg: #f7f5f0; --panel: #ffffff; --ink: #1d232a; --muted: #5b6570; --line: #dcd8cf; --accent: #1f6f4a; --accent-ink: #ffffff; --warn-bg: #fff4e0; --warn-line: #e8b765; --err: #b3261e; --neg: #b3261e; }
  @media (prefers-color-scheme: dark) { :root { --bg: #15181b; --panel: #1e2226; --ink: #e8e6e1; --muted: #a3abb3; --line: #353b41; --accent: #4fb985; --accent-ink: #0d1411; --warn-bg: #2d2516; --warn-line: #8a6a2c; --err: #ff8a80; --neg: #ff8a80; } }
  body { background: var(--bg); color: var(--ink); }
  .calc { max-width: 1040px; margin: 0 auto; line-height: 1.5; }
  .calc h1 { font-size: clamp(1.6rem, 4vw, 2.3rem); margin: 4px 0 8px; letter-spacing: -0.01em; }
  .calc h2 { font-size: 1.05rem; margin: 0 0 14px; }
  .eyebrow { font-size: 12px; color: var(--muted); margin: 0; }
  .lede { color: var(--muted); max-width: 640px; margin: 0 0 20px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  @media (max-width: 760px) { .grid { grid-template-columns: 1fr; } }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 18px; min-width: 0; }
  .send { margin-top: 16px; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
  @media (max-width: 420px) { .pair { grid-template-columns: 1fr; } }
  .field { display: block; margin-bottom: 14px; }
  .field > span:first-child { display: block; font-size: 14px; font-weight: 600; margin-bottom: 4px; }
  .field small { display: block; color: var(--muted); font-size: 12px; margin-top: 3px; }
  .calc input:not([type=checkbox]):not([type=range]), .calc select { width: 100%; box-sizing: border-box; font: inherit; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); color: var(--ink); min-width: 0; }
  .affix { display: flex; align-items: center; gap: 6px; }
  .affix em { font-style: normal; color: var(--muted); }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 0 0 16px; }
  @media (max-width: 420px) { .stats { grid-template-columns: 1fr; } }
  .stats div { border: 1px solid var(--line); border-radius: 8px; padding: 10px; }
  .stats dt { font-size: 12px; color: var(--muted); }
  .stats dd { margin: 2px 0 0; font-size: 1.25rem; font-weight: 700; font-variant-numeric: tabular-nums; }
  .neg { color: var(--neg); }
  .loss { background: var(--warn-bg); border: 1px solid var(--warn-line); border-radius: 8px; padding: 12px 14px; margin-bottom: 14px; }
  .loss p { margin: 4px 0; }
  .tag { display: inline-block; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .big { font-size: clamp(1.8rem, 5vw, 2.4rem); font-weight: 800; font-variant-numeric: tabular-nums; }
  .big span { font-size: 1rem; font-weight: 500; color: var(--muted); }
  .slider input { width: 100%; accent-color: var(--accent); }
  .slider > span:first-child { font-weight: 500; }
  .basis { font-size: 12px; color: var(--muted); margin: 0; }
  .muted { color: var(--muted); }
  .check { display: flex; gap: 8px; align-items: flex-start; margin: 10px 0; font-size: 14px; }
  .check input { margin-top: 3px; }
  .err { color: var(--err); }
  .hp { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }
  .calc button[type=submit] { font: inherit; font-weight: 600; padding: 10px 18px; border-radius: 6px; border: 0; background: var(--accent); color: var(--accent-ink); cursor: pointer; margin-top: 6px; }
  .calc button[disabled] { opacity: 0.5; cursor: not-allowed; }
  .link { background: none; border: 0; padding: 0; font: inherit; color: var(--accent); text-decoration: underline; cursor: pointer; }
  .done { border-left: 4px solid var(--accent); padding-left: 12px; }
`;
