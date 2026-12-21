import Link from "next/link";
import { isSignedIn } from "../../../lib/inbox-auth";
import { lazyDb, toneSamples } from "../../../lib/server";
import { labelTone } from "../actions";

/**
 * Label the tone-judge calibration set (D-061). The person sees each draft
 * without knowing where it came from, and marks it good or bad. The judge is
 * then compared with these labels: `pnpm --filter @kta/worker eval:tone`.
 */
export default async function TonePage() {
  if (!(await isSignedIn())) return <p><Link href="/inbox">Sign in</Link> first.</p>;
  const samples = toneSamples();
  const { rows } = await lazyDb.query<{ sample_id: string; label: string }>("select sample_id, label from tone_labels");
  const labels = new Map(rows.map((r) => [r.sample_id, r.label]));
  const done = samples.filter((s) => labels.has(s.id)).length;

  return (
    <>
      <p><Link href="/inbox">← Inbox</Link></p>
      <h2>Label the tone of 20 drafts</h2>
      <div className="note">
        <p style={{ margin: 0 }}>
          Would you be happy if a Builder Prime rep sent this to a contractor? Judge only the <strong>tone</strong>: warm, plain, specific, short, not pushy.
          Facts and prices are checked by code already. <strong>{done} of {samples.length} labelled.</strong>
        </p>
      </div>
      {samples.map((s, i) => {
        const current = labels.get(s.id);
        return (
          <div className="card" id={s.id} key={s.id}>
            <div className="label">Draft {i + 1} of {samples.length} · {s.id}{current ? <> · labelled <span className={`pill ${current === "good" ? "approved" : "blocked_by_guardrail"}`}>{current}</span></> : null}</div>
            <p><strong>{s.subject}</strong></p>
            <pre>{s.body}</pre>
            <form action={labelTone} style={{ display: "flex", gap: 8 }}>
              <input type="hidden" name="id" value={s.id} />
              <button type="submit" name="label" value="good" className={current === "good" ? "" : "secondary"}>Good</button>
              <button type="submit" name="label" value="bad" className={current === "bad" ? "" : "secondary"}>Bad</button>
            </form>
          </div>
        );
      })}
    </>
  );
}
