import Link from "next/link";
import { inboxConfigured, isSignedIn } from "../../lib/inbox-auth";
import { approvalMode, lazyDb, meetingDeps, sendDeps } from "../../lib/server";
import { login, logout } from "./actions";

interface Row {
  id: string;
  status: string;
  send_status: string | null;
  created_at: string;
  payload: { subject?: string; company?: string; firstName?: string; tier?: string; fit?: number; intent?: number; action?: string; checks?: { problems?: string[] } };
}

export default async function Inbox({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!inboxConfigured()) return <p>The inbox is closed: set INBOX_PASSWORD (12+ characters) to open it.</p>;
  if (!(await isSignedIn())) {
    const { error } = await searchParams;
    return (
      <form action={login} className="card" style={{ maxWidth: 360 }}>
        <p>Sign in to review drafts before anything is sent.</p>
        <input type="password" name="password" autoComplete="current-password" aria-label="Inbox password" required />
        {error ? <p className="problems">Wrong password.</p> : null}
        <p><button type="submit">Sign in</button></p>
      </form>
    );
  }

  const { rows } = await lazyDb.query<Row>(
    `select d.id, d.status, d.created_at, d.payload, s.status as send_status
       from agent_actions d
       left join agent_actions s on s.kind = 'send_email' and s.payload->>'draftId' = d.id::text
      where d.kind = 'draft_reply' order by d.created_at desc limit 50`,
  );
  return (
    <>
      <div className="bar">
        <span>Approval mode: <span className="pill">{approvalMode()}</span> · Email: <span className="pill">{sendDeps() ? "on" : "off"}</span> · Booking: <span className="pill">{meetingDeps() ? "on" : "off (no meeting link)"}</span> · {rows.filter((r) => r.status === "pending_approval" || r.status === "blocked_by_guardrail" || (r.status === "approved" && r.send_status !== "done")).length} waiting</span>
        <span style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <Link href="/inbox/tone">Label tone</Link>
          <form action={logout}><button className="secondary" type="submit">Sign out</button></form>
        </span>
      </div>
      {rows.length === 0 ? (
        <p>No drafts yet. A new HubSpot contact appears here a few seconds after it is created.</p>
      ) : (
        <table>
          <thead><tr><th>Lead</th><th>Score</th><th className="hide-sm">Reply</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/inbox/${r.id}`}>{r.payload.firstName} · {r.payload.company}</Link><div className="label">{new Date(r.created_at).toLocaleString("en-US")}</div></td>
                <td>Tier {r.payload.tier}<div className="label">fit {r.payload.fit} · intent {r.payload.intent}</div></td>
                <td className="hide-sm">{r.payload.subject || <em>no draft</em>}<div className="label">{r.payload.action}</div></td>
                <td><span className={`pill ${r.status}`}>{r.status === "approved" ? (r.send_status === "done" ? "sent" : r.send_status === "failed" ? "send failed" : "approved") : r.status.replace(/_/g, " ")}</span>{r.payload.checks?.problems?.length ? <div className="label">{r.payload.checks.problems.length} problem(s)</div> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
