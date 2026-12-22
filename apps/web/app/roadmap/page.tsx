export const metadata = {
  title: "Roadmap · Kitchen Table Agent",
  description: "What comes next: a signal engine that feeds new accounts into the same facts, scoring and agent. Interview concept; not a Builder Prime product.",
  robots: { index: false, follow: false },
};

/**
 * The roadmap slide (step 11, D-066). It owns the known weak spot openly: the
 * agent converts demand that already exists; a signal engine would create new
 * pipeline by reusing the same parts.
 */
export default function Roadmap() {
  return (
    <main className="rm">
      <style>{css}</style>
      <p className="eyebrow">Kitchen Table Agent · interview concept · not a Builder Prime product</p>
      <section className="slide" aria-labelledby="t">
        <h1 id="t">Next: find contractors before they fill in a form</h1>
        <p className="sub">Today the agent converts demand that already exists. A signal engine creates new pipeline by reusing every part that is already tested.</p>

        <ol className="flow" aria-label="How signal-found accounts flow through the same system">
          <li className="new">
            <span className="k">New</span>
            <strong>Signals</strong>
            <span>Public, licensed sources: new business and permit filings, review volume jumping on Angi or Google, hiring for estimators or office staff, a new location.</span>
          </li>
          <li>
            <span className="k">Reused</span>
            <strong>Facts with sources</strong>
            <span>The same safe website reader and Haiku extraction. Unknown is allowed; guessing is not.</span>
          </li>
          <li>
            <span className="k">Reused</span>
            <strong>Rules score</strong>
            <span>The same fit rules in <code>scoring.yaml</code>, plus signal rules RevOps owns (a new location: +10 intent).</span>
          </li>
          <li className="new">
            <span className="k">Changed</span>
            <strong>A rep decides</strong>
            <span>Nobody asked to hear from us, so no automatic email. Tier A accounts become a one-page brief for a rep, in HubSpot, with every fact&apos;s source.</span>
          </li>
        </ol>

        <div className="cols">
          <div>
            <h2>Also next, smaller</h2>
            <ul>
              <li><strong>Rep alert in Slack:</strong> Tier A leads already email a rep with the score reasons (D-068); Slack and routing by trade or region are next.</li>
              <li><strong>Learn from edits:</strong> built (D-071): rep edits and rejections become reply-eval cases; next, run it weekly and review with sales.</li>
              <li><strong>Real calculator numbers:</strong> replace the placeholder assumption with Builder Prime&apos;s own close-rate data by response time.</li>
              <li><strong>A second tone labeller</strong> from sales, then re-calibrate the judge.</li>
            </ul>
          </div>
          <div>
            <h2>What I would not build</h2>
            <ul>
              <li>Cold email at scale from scraped lists: consent and brand risk, and reps lose trust in the leads.</li>
              <li>An AI that sets prices or discounts: pricing stays with people.</li>
              <li>A homeowner-facing agent: that is a product feature, not GTM.</li>
            </ul>
          </div>
        </div>
      </section>
      <p className="foot"><a href="/dashboard">Dashboard</a> · <a href="/calculator">Calculator</a></p>
    </main>
  );
}

const css = `
  :root { color-scheme: light; --bg: #f7f5f0; --panel: #ffffff; --ink: #1d232a; --muted: #5b6570; --line: #dcd8cf; --accent: #2a78d6; --new: #fff4e0; --new-line: #e8b765; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { color-scheme: dark; --bg: #15181b; --panel: #1e2226; --ink: #e8e6e1; --muted: #a3abb3; --line: #353b41; --accent: #3987e5; --new: #2d2516; --new-line: #8a6a2c; } }
  :root[data-theme="dark"] { color-scheme: dark; --bg: #15181b; --panel: #1e2226; --ink: #e8e6e1; --muted: #a3abb3; --line: #353b41; --accent: #3987e5; --new: #2d2516; --new-line: #8a6a2c; }
  body { background: var(--bg); color: var(--ink); }
  .rm { max-width: 1100px; margin: 0 auto; line-height: 1.45; }
  .eyebrow, .foot { font-size: 12px; color: var(--muted); }
  .slide { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: clamp(18px, 4vw, 40px); aspect-ratio: 16 / 9; display: flex; flex-direction: column; gap: 18px; }
  @media (max-width: 900px) { .slide { aspect-ratio: auto; } }
  .slide h1 { font-size: clamp(1.4rem, 3.2vw, 2.2rem); margin: 0; letter-spacing: -0.01em; }
  .sub { color: var(--muted); margin: 0; max-width: 820px; }
  .flow { list-style: none; padding: 0; margin: 0; display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; counter-reset: s; }
  @media (max-width: 760px) { .flow { grid-template-columns: 1fr; } }
  .flow li { border: 1px solid var(--line); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 4px; font-size: 14px; position: relative; }
  .flow li.new { background: var(--new); border-color: var(--new-line); }
  .flow strong { font-size: 16px; }
  .k { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; font-size: 14px; }
  @media (max-width: 760px) { .cols { grid-template-columns: 1fr; } }
  .cols h2 { font-size: 15px; margin: 0 0 6px; }
  .cols ul { margin: 0; padding-left: 18px; }
  .rm a { color: var(--accent); }
  code { font-size: 13px; }
`;
