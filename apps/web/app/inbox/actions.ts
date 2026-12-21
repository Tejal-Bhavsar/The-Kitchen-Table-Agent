"use server";

import { ApprovalError, approveAndSend, rejectDraft } from "@kta/worker";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireInbox, signIn, signOut } from "../../lib/inbox-auth";
import { guardrails, lazyDb, productFacts, sendDeps } from "../../lib/server";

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
      const r = await approveAndSend(id, { db: lazyDb, productFacts: productFacts(), guardrails, ...send }, { by: "inbox", edit: { subject, body } });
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
