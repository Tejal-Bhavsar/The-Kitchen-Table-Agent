import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * Approval inbox access (D-049). One shared password from INBOX_PASSWORD
 * (at least 12 characters). The cookie holds an HMAC of the password, so it
 * is useless elsewhere and changing the password signs everyone out.
 * Missing or short password: the inbox is closed, never open.
 */

export const COOKIE = "kta_inbox";
const MIN_PASSWORD = 12;

function password(): string | undefined {
  const p = process.env.INBOX_PASSWORD;
  return p && p.length >= MIN_PASSWORD ? p : undefined;
}

export const inboxConfigured = () => password() !== undefined;

function token(p: string): string {
  return createHmac("sha256", p).update("kta-inbox-v1").digest("hex");
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export async function isSignedIn(): Promise<boolean> {
  const p = password();
  if (!p) return false;
  const c = (await cookies()).get(COOKIE)?.value;
  return !!c && same(c, token(p));
}

/** Throws unless signed in. Every inbox action calls this itself. */
export async function requireInbox(): Promise<void> {
  if (!(await isSignedIn())) throw new Error("Not signed in to the approval inbox");
}

export async function signIn(given: string): Promise<boolean> {
  const p = password();
  // Constant-time compare of fixed-length digests, so length is not leaked either.
  const ok = !!p && same(token(given), token(p));
  if (!ok) {
    await new Promise((r) => setTimeout(r, 750)); // slow down guessing
    return false;
  }
  (await cookies()).set(COOKIE, token(p), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/inbox",
    maxAge: 8 * 60 * 60,
  });
  return true;
}

export async function signOut(): Promise<void> {
  (await cookies()).delete({ name: COOKIE, path: "/inbox" });
}
