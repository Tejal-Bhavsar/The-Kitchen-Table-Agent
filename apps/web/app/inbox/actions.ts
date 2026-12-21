"use server";

import { ApprovalError, approveAndSend, handleInboundReply, rejectDraft } from "@kta/worker";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireInbox, signIn, signOut } from "../../lib/inbox-auth";
import { conversationDeps, guardrails, lazyDb, meetingDeps, productFacts, sendDeps, toneSamples } from "../../lib/server";

/** Inbox form actions. Next.js checks the request origin for these; each also checks the sign-in itself. */

export async function login(formData: FormData) {
  const ok = await signIn(String(formData.get("password") ?? ""));
  redirect(ok ? "/inbox" : "/inbox?error=1");
}

export async function logout() {
  await signOut();
  redirect("/inbox");
}

const ID = /^[0-9a-f-]{36}$/i;

export async function approve(formData: FormData) {
  await requireInbox();
  const id = String(formData.get("id") ?? "");
  if (!ID.test(id)) redirect("/inbox");
  const subject = String(formData.get("subject") ?? "").slice(0, 200);
  const body = String(formData.get("body") ?? "").slice(0, 5000);
  const send = sendDeps();
  let message: string;
  if (!send) message = "Sending is not set up (RESEND_API_KEY missing). Nothing was sent.";
  else {
    try {
      const meetings = meetingDeps();
      const r = await approveAndSend(id, { db: lazyDb, productFacts: productFacts(), guardrails, ...send, ...(meetings ? { meetings } : {}) }, { by: "inbox", edit: { subject, body } });
      message = r.status === "sent" ? "Sent to the demo inbox." : "Already sent earlier. Nothing new was sent.";
    } catch (err) {
      message = err instanceof ApprovalError ? err.message : `Not sent: ${(err as Error).message.slice(0, 200)}`;
    }
  }
  revalidatePath("/inbox");
  redirect(`/inbox/${id}?note=${encodeURIComponent(message)}`);
}

export async function reject(formData: FormData) {
  await requireInbox();
  const id = String(formData.get("id") ?? "");
  if (!ID.test(id)) redirect("/inbox");
  let message = "Rejected. It will never be sent.";
  try {
    await rejectDraft(lazyDb, id, "inbox", String(formData.get("reason") ?? "").slice(0, 300));
  } catch (err) {
    message = (err as Error).message.slice(0, 200);
  }
  revalidatePath("/inbox");
  redirect(`/inbox/${id}?note=${encodeURIComponent(message)}`);
}

const DECISION_TEXT: Record<string, string> = {
  unsubscribe: "They asked to stop. The agent will not email them again.",
  handoff: "Handed to a person. The agent has stopped on this lead.",
  needs_person: "Needs a person: the agent did not draft a reply.",
  close_not_contractor: "Not a contractor: a polite closing reply was drafted.",
  book: "They chose a time: a confirmation was drafted. Approving it books the meeting.",
  offer_new_times: "No offered time fitted: new times were drafted.",
  deflect_pricing: "Pricing question: a reply without prices was drafted.",
  answer_question: "Product question: an answer from approved facts was drafted.",
};

/** Demo inbound email: a person pastes the contractor's reply (D-051). */
export async function contractorReplied(formData: FormData) {
  await requireInbox();
  const leadId = String(formData.get("leadId") ?? "");
  const from = String(formData.get("from") ?? "");
  if (!ID.test(leadId)) redirect("/inbox");
  const text = String(formData.get("reply") ?? "").slice(0, 10_000);
  let message: string;
  let next = ID.test(from) ? `/inbox/${from}` : "/inbox";
  try {
    const out = await handleInboundReply(leadId, text, conversationDeps());
    const why = "reason" in out.decision ? ` (${out.decision.reason})` : "";
    message = out.duplicate ? "This reply was already processed a moment ago; nothing new was done." : `${DECISION_TEXT[out.decision.kind] ?? out.decision.kind}${why}`;
    if (out.draftId) next = `/inbox/${out.draftId}`;
  } catch (err) {
    message = `Not processed: ${(err as Error).message.slice(0, 200)}`;
  }
  revalidatePath("/inbox");
  redirect(`${next}?note=${encodeURIComponent(message)}`);
}

/** A person's tone label for one calibration draft (D-061). */
export async function labelTone(formData: FormData) {
  await requireInbox();
  const id = String(formData.get("id") ?? "");
  const label = String(formData.get("label") ?? "");
  if (!toneSamples().some((s) => s.id === id) || (label !== "good" && label !== "bad")) redirect("/inbox/tone");
  await lazyDb.query(
    `insert into tone_labels (sample_id, label, labelled_by) values ($1, $2, 'inbox')
     on conflict (sample_id) do update set label = excluded.label, labelled_at = now()`,
    [id, label],
  );
  revalidatePath("/inbox/tone");
  redirect(`/inbox/tone#${id}`);
}
