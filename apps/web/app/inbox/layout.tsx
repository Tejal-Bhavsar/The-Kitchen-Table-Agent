import type { ReactNode } from "react";

export const dynamic = "force-dynamic";
export const metadata = { title: "Approval inbox · Kitchen Table Agent", robots: { index: false, follow: false } };

const css = `
  .ibx { max-width: 920px; margin: 0 auto; color: #1f2328; line-height: 1.45; }
  .ibx a { color: #0b5cad; }
  .ibx .bar { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid #d0d7de; padding-bottom: 12px; margin-bottom: 16px; }
  .ibx .label { font-size: 12px; color: #57606a; }
  .ibx table { width: 100%; border-collapse: collapse; font-size: 14px; }
  .ibx th, .ibx td { text-align: left; padding: 8px 6px; border-bottom: 1px solid #eaeef2; vertical-align: top; }
  .ibx .pill { display: inline-block; padding: 1px 8px; border-radius: 999px; font-size: 12px; background: #eaeef2; }
  .ibx .pending_approval { background: #fff8c5; } .ibx .blocked_by_guardrail { background: #ffebe9; }
  .ibx .approved { background: #dafbe1; } .ibx .rejected { background: #eaeef2; color: #57606a; }
  .ibx .card { border: 1px solid #d0d7de; border-radius: 8px; padding: 16px; margin: 12px 0; }
  .ibx textarea, .ibx input[type=text], .ibx input[type=password] { width: 100%; box-sizing: border-box; font: inherit; padding: 8px; border: 1px solid #d0d7de; border-radius: 6px; }
  .ibx textarea { min-height: 260px; }
  .ibx button { font: inherit; padding: 8px 14px; border-radius: 6px; border: 1px solid #1f883d; background: #1f883d; color: white; cursor: pointer; }
  .ibx button.secondary { background: white; color: #1f2328; border-color: #d0d7de; }
  .ibx .problems li { color: #a40e26; } .ibx pre { white-space: pre-wrap; background: #f6f8fa; padding: 12px; border-radius: 6px; font-size: 13px; }
  .ibx .note { background: #ddf4ff; border: 1px solid #54aeff; padding: 8px 12px; border-radius: 6px; }
  @media (max-width: 640px) { .ibx .hide-sm { display: none; } }
`;

export default function InboxLayout({ children }: { children: ReactNode }) {
  return (
    <div className="ibx">
      <style>{css}</style>
      <div className="bar">
        <div>
          <strong>Approval inbox</strong>
          <div className="label">Kitchen Table Agent · interview concept with fake data · not a Builder Prime product</div>
        </div>
      </div>
      {children}
    </div>
  );
}
