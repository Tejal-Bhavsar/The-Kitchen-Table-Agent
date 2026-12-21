/**
 * Sending email (D-009, D-048). Resend's REST API with an idempotency key, so
 * a retried send cannot deliver twice. Demo safety: every message goes to the
 * DEMO_INBOX address, never to the (fake) contact.
 */

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  /** Same key, same email: the provider drops repeats. */
  idempotencyKey: string;
}

export interface EmailSender {
  send(email: OutgoingEmail): Promise<{ id: string }>;
}

export class SendFailedError extends Error {
  override readonly name = "SendFailedError";
}

export function createResendSender(opts: { apiKey: string; from: string; fetch?: typeof fetch }): EmailSender {
  const doFetch = opts.fetch ?? globalThis.fetch;
  return {
    async send(email) {
      let res: Response;
      try {
        res = await doFetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            authorization: `Bearer ${opts.apiKey}`,
            "content-type": "application/json",
            "idempotency-key": email.idempotencyKey,
          },
          body: JSON.stringify({ from: opts.from, to: [email.to], subject: email.subject, text: email.text }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new SendFailedError("Could not reach the email service");
      }
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (!res.ok || !body.id) throw new SendFailedError(`Email service ${res.status}: ${String(body.message ?? body.name ?? "no detail").slice(0, 200)}`);
      return { id: body.id };
    },
  };
}
