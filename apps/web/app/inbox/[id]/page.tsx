import Link from "next/link";
import { redirect } from "next/navigation";
import { FOOTER, MEETING_TOKEN, formatSlot, meetingTimesText, sendStatusOf, type DraftPayload } from "@kta/worker";
import { isSignedIn } from "../../../lib/inbox-auth";
import { lazyDb, sendDeps } from "../../../lib/server";
import { approve, contractorReplied, reject } from "../actions";

export default async function DraftPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ note?: string }> }) {
  if (!(await isSignedIn())) redirect("/inbox");
  const { id } = await params;
  const { note } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/inbox");
  const { rows } = await lazyDb.query<{ lead_id: string; status: string; payload: DraftPayload; error: string | null; cost_usd: string | null; model: string | null; conversation_state: string; conversation_reason: string | null }>(
    `select a.lead_id, a.status, a.payload, a.error, a.cost_usd::text, a.model, l.conversation_state, l.conversation_reason
       from agent_actions a join leads l on l.id = a.lead_id where a.id = $1 and a.kind = 'draft_reply'`,
    [id],
  );
  const d = rows[0];
  if (!d) redirect("/inbox");
  const p = d.payload;
  const send = sendDeps();
  const sendStatus = await sendStatusOf(lazyDb, id);
  const waiting = d.status === "pending_approval" || d.status === "blocked_by_guardrail";
  // Approved but the email did not go out (for example a bad email key): offer a retry.
  const retry = d.status === "approved" && sendStatus.state !== "sent";
  const open = waiting || retry;
  const body = p.edits?.body ?? p.body;
  const times = p.offeredSlots && p.timezone ? meetingTimesText(p.offeredSlots, p.timezone) : undefined;
  const thread = (await lazyDb.query<{ direction: string; body: string; occurred_at: string }>(
    "select direction, body, occurred_at from messages where lead_id = $1 order by occurred_at",
    [d.lead_id],
  )).rows;

  return (
    <>
      <p><Link href="/inbox">← All drafts</Link></p>
      {note ? <p className="note">{note}</p> : null}
      <h2 style={{ marginBottom: 4 }}>{p.firstName} · {p.company}</h2>
      <div className="label">Conversation: {d.conversation_state.replace("_", " ")}{d.conversation_reason ? ` (${d.conversation_reason})` : ""} · Tier {p.tier} · fit {p.fit} · intent {p.intent} · reply type: {p.action} · draft: {d.status.replace(/_/g, " ")}{d.model ? ` · ${d.model}, $${Number(d.cost_usd ?? 0).toFixed(4)}` : ""}</div>

      <div className="card">
        <strong>Why this score</strong>
        <ul>{p.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        <div className="label">Ask about: {p.unknownFacts.join(", ") || "nothing"}</div>
      </div>

      {p.checks.problems.length ? (
        <div className="card">
          <strong>Blocked by the checks. Fix these before sending:</strong>
          <ul className="problems">{p.checks.problems.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
      ) : null}

      {d.status === "approved" ? (
        <p className={sendStatus.state === "sent" ? "note" : "note problems"}>
          {sendStatus.state === "sent" ? "Approved and sent." : sendStatus.state === "failed" ? `Approved, but the email did not go out: ${sendStatus.error ?? "unknown error"}. Fix the cause and retry below; it will still be sent only once.` : "Approved, not sent yet."}
        </p>
      ) : null}

      {open ? (
        <form action={approve} className="card">
          <input type="hidden" name="id" value={id} />
          <label>Subject<input type="text" name="subject" defaultValue={p.subject} maxLength={200} /></label>
          <p className="label">The email goes to the demo inbox, never to {p.contactEmail}. {MEETING_TOKEN} becomes the meeting-time line. The footer below is added automatically. Your edits are checked again and kept as eval data.</p>
          <label>Body<textarea name="body" defaultValue={body} /></label>
          {times ? <><div className="label">{MEETING_TOKEN} becomes:</div><pre>{times}</pre></> : null}
          {!times && body.includes(MEETING_TOKEN) ? <p className="note problems">No real times on this draft{p.slotsProblem ? `: ${p.slotsProblem}` : " (booking is off)"}. Sent as is, {MEETING_TOKEN} becomes a line asking them to name a day and time.</p> : null}
          {p.booking ? <p className="note">Approving this books {formatSlot(p.booking.startMillisUtc, p.timezone ?? "America/New_York")} on the rep&apos;s HubSpot calendar first. If the time has gone, nothing is sent.</p> : null}
          <pre>{FOOTER}</pre>
          <p><button type="submit" disabled={!send}>{retry ? "Retry send" : "Approve and send"}</button>{!send ? <span className="label"> Sending is not set up yet.</span> : null}</p>
        </form>
      ) : (
        <div className="card"><strong>{p.edits?.subject ?? p.subject}</strong><pre>{body}</pre></div>
      )}

      <div className="card">
        <strong>Conversation</strong>
        {thread.length === 0 ? <p className="label">Nothing sent or received yet.</p> : null}
        {thread.map((m, i) => (
          <div key={i} style={{ margin: "8px 0" }}>
            <div className="label">{m.direction === "outbound" ? "We sent" : "They replied"} · {new Date(m.occurred_at).toLocaleString("en-US")}</div>
            <pre>{m.body}</pre>
          </div>
        ))}
        {thread.some((m) => m.direction === "outbound") ? (
          <form action={contractorReplied}>
            <input type="hidden" name="leadId" value={d.lead_id} />
            <input type="hidden" name="from" value={id} />
            <label>The contractor replied (demo: paste their email here)<textarea name="reply" style={{ minHeight: 100 }} required maxLength={10000} /></label>
            <p><button className="secondary" type="submit">Process reply</button> <span className="label">Takes a few seconds. Clicking twice is safe: the same reply is processed once.</span></p>
          </form>
        ) : null}
      </div>

      {waiting ? (
        <form action={reject} className="card">
          <input type="hidden" name="id" value={id} />
          <label>Reject with a reason (kept as eval data)<input type="text" name="reason" maxLength={300} /></label>
          <p><button className="secondary" type="submit">Reject</button></p>
        </form>
      ) : null}
    </>
  );
}
