import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { CalculatorInputSchema, calculateProfit, type CalculatorConfig, type ProfitResult } from "@kta/core";
import * as z from "zod";
import type { Db } from "../db.ts";
import { demoContactEmail } from "../demo-email.ts";

/**
 * The job profit calculator form (step 8). A submission becomes a HubSpot
 * contact, and from there the normal pipeline runs: webhook, facts, score,
 * draft (D-055). This is the website form, not the agent: the agent still has
 * no tool that creates contacts (D-034).
 *
 * Checks, in order (D-057): input limits, a hidden bot trap, a signed form
 * token that must be at least a few seconds old, a per-address hourly limit
 * and a daily total. Demo privacy (D-056): no email is collected; the contact
 * gets a "+tag" alias of DEMO_INBOX.
 */

export const FORM_LIMITS = {
  /** A person needs at least this long to fill the form; bots post at once. */
  minFillMs: 3_000,
  /** A page left open longer than this must be reloaded. */
  maxTokenAgeMs: 2 * 60 * 60 * 1000,
  perAddressPerHour: 5,
  defaultDailyTotal: 50,
} as const;

const website = z
  .string()
  .trim()
  .max(200)
  .transform((s) => (s && !/^https?:\/\//i.test(s) ? `https://${s}` : s))
  .refine((s) => {
    if (!s) return true;
    try {
      const u = new URL(s);
      return u.protocol === "https:" && u.hostname.includes(".") && !u.username && !u.password;
    } catch {
      return false;
    }
  }, "Enter a website like yourcompany.com");

export const CalculatorFormSchema = z
  .object({
    firstName: z.string().trim().min(1, "Enter a first name").max(60),
    companyName: z.string().trim().min(1, "Enter a company name").max(120),
    companyWebsite: website.optional(),
    calculator: CalculatorInputSchema,
    consent: z.literal(true, "Tick the box to agree to be contacted"),
    wantsWalkthrough: z.boolean(),
    formToken: z.string().max(200),
    /** Hidden from people; a bot that fills every field fills this too. */
    trap: z.string().max(500),
  })
  .strict();
export type CalculatorForm = z.infer<typeof CalculatorFormSchema>;

/** The only HubSpot fields the form writes: the contact and form fields, never the agent's score fields. */
export const FORM_FIELDS = [
  "email",
  "firstname",
  "company",
  "website",
  "kta_consent_to_contact",
  "kta_lead_source",
  "kta_submitted_at",
  "kta_calculator_json",
  "kta_wants_walkthrough",
] as const;
export type FormContactProperties = Partial<Record<(typeof FORM_FIELDS)[number], string>>;

export interface FormContactWriter {
  /** Creates the contact and returns its HubSpot id. */
  createContact(properties: FormContactProperties): Promise<string>;
}

export function createHubSpotFormContactWriter(opts: { token: string; fetchImpl?: typeof fetch }): FormContactWriter {
  const f = opts.fetchImpl ?? fetch;
  return {
    async createContact(properties) {
      for (const k of Object.keys(properties)) {
        if (!(FORM_FIELDS as readonly string[]).includes(k)) throw new Error(`The form may not write ${k}`);
      }
      const res = await f("https://api.hubapi.com/crm/v3/objects/contacts", {
        method: "POST",
        headers: { authorization: `Bearer ${opts.token}`, "content-type": "application/json" },
        body: JSON.stringify({ properties }),
        signal: AbortSignal.timeout(10_000),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok || !body.id) throw new Error(`HubSpot ${res.status}: ${(body.message ?? "no id returned").slice(0, 200)}`);
      return body.id;
    },
  };
}

const sign = (secret: string, issuedAtMs: number) => createHmac("sha256", secret).update(`kta-form-v1:${issuedAtMs}`).digest("hex");

/** Put on the page when it is rendered; proves when the form was opened. */
export function issueFormToken(secret: string, nowMs: number): string {
  return `${nowMs}.${sign(secret, nowMs)}`;
}

export function checkFormToken(token: string, secret: string, nowMs: number): "ok" | "bad_token" | "too_fast" {
  const [ts, mac] = token.split(".");
  const issued = Number(ts);
  if (!ts || !mac || !Number.isSafeInteger(issued)) return "bad_token";
  const want = Buffer.from(sign(secret, issued));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return "bad_token";
  const age = nowMs - issued;
  if (age < 0 || age > FORM_LIMITS.maxTokenAgeMs) return "bad_token";
  if (age < FORM_LIMITS.minFillMs) return "too_fast";
  return "ok";
}

/** The address is kept only as a keyed hash: enough to count, useless to anyone else. */
export const hashAddress = (secret: string, ip: string) => createHash("sha256").update(`${secret}\n${ip}`).digest("hex");

export type FormOutcome =
  | { status: 200; body: { ok: true; result?: ProfitResult } }
  | { status: 400 | 429 | 502 | 503; body: { ok: false; error: string; fields?: Record<string, string> } };

export interface FormDeps {
  db: Db;
  /** FORM_SECRET: signs form tokens and keys the address hash. Missing: the form is closed. */
  secret: string | undefined;
  demoInbox: string | undefined;
  hubspot: FormContactWriter | undefined;
  calculatorConfig: CalculatorConfig;
  dailyTotal?: number;
  /** AGENT_KILL_SWITCH: "stop everything" includes new leads from the form (D-010). */
  killSwitchOn?: () => boolean;
}

const fail = (status: 400 | 429 | 502 | 503, error: string, fields?: Record<string, string>): FormOutcome => ({
  status,
  body: { ok: false, error, ...(fields ? { fields } : {}) },
});

export async function submitCalculatorForm(raw: unknown, ctx: { ip: string; nowMs: number }, deps: FormDeps): Promise<FormOutcome> {
  if (!deps.secret || !deps.demoInbox || !deps.hubspot) return fail(503, "The form is not switched on yet.");
  if (deps.killSwitchOn?.()) return fail(503, "The demo is paused right now. The numbers above still work.");
  const { db, secret } = deps;

  const parsed = CalculatorFormSchema.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const i of parsed.error.issues) fields[i.path.join(".") || "form"] ??= i.message;
    return fail(400, "Please check the highlighted answers.", fields);
  }
  const form = parsed.data;
  const ipHash = hashAddress(secret, ctx.ip || "unknown");
  const record = async (outcome: string, extra: { contactId?: string; error?: string } = {}) => {
    const { rows } = await db.query<{ id: string }>(
      "insert into form_submissions (ip_hash, outcome, hubspot_contact_id, error) values ($1, $2, $3, $4) returning id",
      [ipHash, outcome, extra.contactId ?? null, extra.error ?? null],
    );
    return rows[0]!.id;
  };

  // A bot that filled the hidden field is told it worked, so it learns nothing.
  if (form.trap !== "") {
    await record("trapped");
    return { status: 200, body: { ok: true } };
  }
  const token = checkFormToken(form.formToken, secret, ctx.nowMs);
  if (token !== "ok") {
    await record(token);
    return token === "too_fast"
      ? fail(400, "That was quick. Please check your answers and send again.")
      : fail(400, "This page is out of date. Reload it and try again.");
  }

  const recent = await db.query<{ n: number }>(
    "select count(*)::int n from form_submissions where ip_hash = $1 and created_at > now() - interval '1 hour'",
    [ipHash],
  );
  if ((recent.rows[0]?.n ?? 0) >= FORM_LIMITS.perAddressPerHour) {
    await record("rate_limited");
    return fail(429, "Too many tries from here. Please wait an hour.");
  }
  const today = await db.query<{ n: number }>(
    "select count(*)::int n from form_submissions where outcome in ('pending', 'accepted') and created_at > now() - interval '24 hours'",
  );
  if ((today.rows[0]?.n ?? 0) >= (deps.dailyTotal ?? FORM_LIMITS.defaultDailyTotal)) {
    await record("daily_limit");
    return fail(503, "The demo has had its fill for today. Please try tomorrow.");
  }

  // Claim the slot first, so parallel requests count against the limits too.
  const id = await record("pending");
  const result = calculateProfit(form.calculator, deps.calculatorConfig);
  const tag = `calc${randomBytes(4).toString("hex")}`;
  const properties: FormContactProperties = {
    email: demoContactEmail(deps.demoInbox, tag),
    firstname: form.firstName,
    company: form.companyName,
    ...(form.companyWebsite ? { website: form.companyWebsite } : {}),
    kta_consent_to_contact: "true",
    kta_lead_source: "profit_calculator",
    kta_submitted_at: new Date(ctx.nowMs).toISOString(),
    kta_calculator_json: JSON.stringify(form.calculator),
    kta_wants_walkthrough: form.wantsWalkthrough ? "true" : "false",
  };
  try {
    const contactId = await deps.hubspot.createContact(properties);
    await db.query("update form_submissions set outcome = 'accepted', hubspot_contact_id = $2 where id = $1", [id, contactId]);
  } catch (err) {
    await db.query("update form_submissions set outcome = 'hubspot_failed', error = $2 where id = $1", [id, (err as Error).message.slice(0, 300)]);
    console.error(JSON.stringify({ msg: "calculator form: HubSpot write failed", submission: id, error: (err as Error).message.slice(0, 200) }));
    return fail(502, "We could not save that just now. Please try again in a minute.");
  }
  return { status: 200, body: { ok: true, result } };
}
