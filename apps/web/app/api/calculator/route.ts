import { submitCalculatorForm } from "@kta/worker";
import { formDeps } from "../../../lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 16_000;

/** Only our own page may post: blocks other sites submitting forms in a visitor's name. */
function sameSite(origin: string | null, host: string | null): boolean {
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false; // "null" or garbage
  }
}

/**
 * The calculator form posts here (D-055, D-057). All checks live in
 * @kta/worker, where they are tested; this adds the web-only ones: same-site
 * requests only, JSON only, a size limit.
 */
export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!sameSite(origin, host)) return Response.json({ ok: false, error: "Forbidden" }, { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ ok: false, error: "JSON only" }, { status: 415 });

  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ ok: false, error: "Too large" }, { status: 413 });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return Response.json({ ok: false, error: "Please check your answers." }, { status: 400 });
  }

  // Vercel sets x-forwarded-for; the first entry is the visitor. Only its hash is kept.
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  try {
    const res = await submitCalculatorForm(raw, { ip, nowMs: Date.now() }, formDeps());
    return Response.json(res.body, { status: res.status });
  } catch (err) {
    console.error("calculator form failed", err instanceof Error ? err.message.slice(0, 200) : "unknown error");
    return Response.json({ ok: false, error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
