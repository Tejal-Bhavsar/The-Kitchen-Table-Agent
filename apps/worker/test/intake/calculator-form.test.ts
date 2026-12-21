import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCalculatorConfig } from "@kta/core";
import { parseFieldConfig } from "@kta/mcp-hubspot";
import { describe, expect, it } from "vitest";
import {
  FORM_FIELDS,
  FORM_LIMITS,
  checkFormToken,
  createHubSpotFormContactWriter,
  issueFormToken,
  submitCalculatorForm,
  type FormContactProperties,
  type FormDeps,
} from "../../src/intake/calculator-form.ts";
import { migratedDb } from "../helpers.ts";

const repo = (p: string) => readFileSync(fileURLToPath(new URL(`../../../../${p}`, import.meta.url)), "utf8");
const calculatorConfig = parseCalculatorConfig(repo("config/calculator.yaml"));
const SECRET = "form-secret-for-tests";
const NOW = Date.parse("2026-12-21T12:00:00Z");
const OPENED = NOW - 30_000; // the page was opened 30 seconds ago

function fakeHubSpot(fail?: string) {
  const created: FormContactProperties[] = [];
  return {
    created,
    async createContact(p: FormContactProperties) {
      if (fail) throw new Error(fail);
      created.push(p);
      return String(9000 + created.length);
    },
  };
}

function form(over: Record<string, unknown> = {}) {
  return {
    firstName: "Dana",
    companyName: "Example Floors Co",
    companyWebsite: "example-floors.test",
    calculator: { trade: "flooring", avgJobValueUsd: 8000, materialCostPct: 40, laborCostPct: 30, leadsPerMonth: 30, costPerLeadUsd: 60, closeRatePct: 25, responseHabit: "next_day" },
    consent: true,
    wantsWalkthrough: true,
    formToken: issueFormToken(SECRET, OPENED),
    trap: "",
    ...over,
  };
}

async function setup(over: Partial<FormDeps> = {}) {
  const db = await migratedDb();
  const hubspot = fakeHubSpot();
  const deps: FormDeps = { db, secret: SECRET, demoInbox: "demo@mail.test", hubspot, calculatorConfig, ...over };
  const submit = (raw: unknown, ip = "203.0.113.7", nowMs = NOW) => submitCalculatorForm(raw, { ip, nowMs }, deps);
  const outcomes = async () =>
    (await db.query<{ outcome: string }>("select outcome from form_submissions order by created_at, outcome")).rows.map((r) => r.outcome);
  return { db, hubspot, deps, submit, outcomes };
}

describe("calculator form", () => {
  it("turns a good submission into one HubSpot contact with only form fields, and returns the numbers", async () => {
    const { hubspot, submit, outcomes, db } = await setup();
    const res = await submit(form());
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, result: { profitPerJobUsd: 2400, upliftChosenBy: "default" } });
    expect(hubspot.created).toHaveLength(1);
    const p = hubspot.created[0]!;
    expect(Object.keys(p).every((k) => (FORM_FIELDS as readonly string[]).includes(k))).toBe(true);
    expect(p).toMatchObject({
      firstname: "Dana",
      company: "Example Floors Co",
      website: "https://example-floors.test",
      kta_consent_to_contact: "true",
      kta_lead_source: "profit_calculator",
      kta_submitted_at: "2026-12-21T12:00:00.000Z",
      kta_wants_walkthrough: "true",
    });
    expect(JSON.parse(p.kta_calculator_json!)).toMatchObject({ trade: "flooring", responseHabit: "next_day" });
    expect(await outcomes()).toEqual(["accepted"]);
    const { rows } = await db.query<{ hubspot_contact_id: string; ip_hash: string }>("select hubspot_contact_id, ip_hash from form_submissions");
    expect(rows[0]!.hubspot_contact_id).toBe("9001");
    expect(rows[0]!.ip_hash).not.toContain("203.0.113.7"); // never the raw address
  });

  it("never stores a typed email: the contact gets a fresh +tag alias of the demo inbox (D-056)", async () => {
    const { hubspot, submit } = await setup();
    expect((await submit(form({ email: "real.person@gmail.com" }))).status).toBe(400); // no email field at all
    await submit(form());
    await submit(form());
    const [a, b] = hubspot.created.map((p) => p.email!);
    expect(a).toMatch(/^demo\+calc[0-9a-f]{8}@mail\.test$/);
    expect(b).not.toBe(a); // each submission is its own contact
  });

  it("requires consent", async () => {
    const { hubspot, submit } = await setup();
    const res = await submit(form({ consent: false }));
    expect(res).toMatchObject({ status: 400, body: { fields: { consent: "Tick the box to agree to be contacted" } } });
    expect(hubspot.created).toHaveLength(0);
  });

  it("enforces input limits and rejects impossible numbers", async () => {
    const { hubspot, submit } = await setup();
    for (const bad of [
      form({ firstName: "x".repeat(61) }),
      form({ companyName: "" }),
      form({ companyWebsite: "http://intranet" }),
      form({ companyWebsite: "javascript:alert(1)" }),
      form({ calculator: { ...form().calculator, materialCostPct: 80, laborCostPct: 30 } }),
      form({ calculator: { ...form().calculator, leadsPerMonth: 1e9 } }),
      form({ calculator: { ...form().calculator, fasterReplyUpliftPct: 900 } }),
      form({ extra: "field" }),
      "not an object",
    ]) {
      expect((await submit(bad)).status).toBe(400);
    }
    expect(hubspot.created).toHaveLength(0);
  });

  it("tells a bot that filled the hidden field it worked, and does nothing", async () => {
    const { hubspot, submit, outcomes } = await setup();
    const res = await submit(form({ trap: "https://spam.example" }));
    expect(res).toEqual({ status: 200, body: { ok: true } });
    expect(hubspot.created).toHaveLength(0);
    expect(await outcomes()).toEqual(["trapped"]);
  });

  it("refuses a form sent within 3 seconds of opening, or with a forged or stale token", async () => {
    const { hubspot, submit, outcomes } = await setup();
    expect((await submit(form({ formToken: issueFormToken(SECRET, NOW - 1_000) }))).status).toBe(400);
    expect((await submit(form({ formToken: issueFormToken("someone-else", OPENED) }))).status).toBe(400);
    expect((await submit(form({ formToken: `${OPENED}.deadbeef` }))).status).toBe(400);
    expect((await submit(form({ formToken: issueFormToken(SECRET, NOW - FORM_LIMITS.maxTokenAgeMs - 1) }))).status).toBe(400);
    expect(hubspot.created).toHaveLength(0);
    expect((await outcomes()).sort()).toEqual(["bad_token", "bad_token", "bad_token", "too_fast"]);
  });

  it("allows 5 tries an hour from one address; others are unaffected", async () => {
    const { hubspot, submit } = await setup();
    for (let i = 0; i < FORM_LIMITS.perAddressPerHour; i++) expect((await submit(form())).status).toBe(200);
    expect((await submit(form())).status).toBe(429);
    expect((await submit(form(), "198.51.100.9")).status).toBe(200);
    expect(hubspot.created).toHaveLength(6);
  });

  it("counts failed tries against the hourly limit too, so guessing is capped", async () => {
    const { submit } = await setup();
    for (let i = 0; i < FORM_LIMITS.perAddressPerHour; i++) await submit(form({ formToken: "1.bad" }));
    expect((await submit(form())).status).toBe(429);
  });

  it("stops at the daily total across all addresses", async () => {
    const { hubspot, submit } = await setup({ dailyTotal: 2 });
    expect((await submit(form(), "192.0.2.1")).status).toBe(200);
    expect((await submit(form(), "192.0.2.2")).status).toBe(200);
    expect((await submit(form(), "192.0.2.3")).status).toBe(503);
    expect(hubspot.created).toHaveLength(2);
  });

  it("is closed, not open, without its secret, demo inbox or HubSpot key", async () => {
    for (const over of [{ secret: undefined }, { demoInbox: undefined }, { hubspot: undefined }]) {
      const { submit } = await setup(over);
      expect((await submit(form())).status).toBe(503);
    }
  });

  it("records a failed HubSpot write and says so, without the HubSpot details", async () => {
    const { submit, outcomes, db } = await setup({ hubspot: fakeHubSpot("HubSpot 500: boom") });
    const res = await submit(form());
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toContain("boom");
    expect(await outcomes()).toEqual(["hubspot_failed"]);
    expect((await db.query<{ error: string }>("select error from form_submissions")).rows[0]!.error).toContain("boom");
  });

  it("keeps the contractor's own slider assumption with their answers (D-058)", async () => {
    const { hubspot, submit } = await setup();
    const res = await submit(form({ calculator: { ...form().calculator, fasterReplyUpliftPct: 10 } }));
    expect(res.body).toMatchObject({ result: { upliftPct: 10, upliftChosenBy: "contractor" } });
    expect(JSON.parse(hubspot.created[0]!.kta_calculator_json!).fasterReplyUpliftPct).toBe(10);
  });
});

describe("form token", () => {
  it("is ok after 3 seconds and before 2 hours", () => {
    const t = issueFormToken(SECRET, OPENED);
    expect(checkFormToken(t, SECRET, OPENED + 2_999)).toBe("too_fast");
    expect(checkFormToken(t, SECRET, OPENED + 3_000)).toBe("ok");
    expect(checkFormToken(t, SECRET, OPENED + FORM_LIMITS.maxTokenAgeMs + 1)).toBe("bad_token");
    expect(checkFormToken("", SECRET, NOW)).toBe("bad_token");
    expect(checkFormToken("abc.def", SECRET, NOW)).toBe("bad_token");
  });
});

describe("HubSpot form writer", () => {
  it("writes only fields RevOps listed as form fields, never the agent's score fields", () => {
    const fields = parseFieldConfig(repo("config/hubspot-fields.yaml"));
    for (const f of FORM_FIELDS) {
      expect(fields.readable.has(f), `${f} is in hubspot-fields.yaml`).toBe(true);
      expect(fields.writable.has(f), `${f} is not an agent-writable field`).toBe(false);
    }
  });

  it("refuses any other field before calling HubSpot", async () => {
    let called = false;
    const w = createHubSpotFormContactWriter({ token: "t", fetchImpl: (async () => { called = true; return new Response("{}"); }) as typeof fetch });
    await expect(w.createContact({ kta_fit: "100" } as never)).rejects.toThrow(/may not write kta_fit/);
    expect(called).toBe(false);
  });

  it("posts the contact and returns its id; a HubSpot error names the status", async () => {
    const calls: Array<{ url: string; body: string; auth: string }> = [];
    const ok = createHubSpotFormContactWriter({
      token: "pat-test",
      fetchImpl: (async (url: string, init: RequestInit) => {
        calls.push({ url, body: String(init.body), auth: new Headers(init.headers).get("authorization")! });
        return Response.json({ id: "123" }, { status: 201 });
      }) as unknown as typeof fetch,
    });
    expect(await ok.createContact({ firstname: "Dana" })).toBe("123");
    expect(calls[0]).toEqual({ url: "https://api.hubapi.com/crm/v3/objects/contacts", body: '{"properties":{"firstname":"Dana"}}', auth: "Bearer pat-test" });

    const bad = createHubSpotFormContactWriter({ token: "t", fetchImpl: (async () => Response.json({ message: "Property values were not valid" }, { status: 400 })) as unknown as typeof fetch });
    await expect(bad.createContact({ firstname: "Dana" })).rejects.toThrow("HubSpot 400: Property values were not valid");
  });
});
