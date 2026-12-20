import { describe, expect, it } from "vitest";
import { HubSpotClient, HubSpotError } from "../src/hubspot-client.ts";
import { fakeHubSpot, fields, mikeContact } from "./helpers.ts";

const client = (hs: ReturnType<typeof fakeHubSpot>) => new HubSpotClient({ token: "pat-na1-test", fields: fields(), fetch: hs.fetch });

describe("HubSpotClient", () => {
  it("reads only allowlisted fields, dropping anything else HubSpot sends", async () => {
    const hs = fakeHubSpot({ "101": mikeContact() });
    const c = await client(hs).getContact("101");
    expect(c.id).toBe("101");
    expect(c.properties.email).toBe("mike@example-fence.test");
    expect(c.properties).not.toHaveProperty("lifecyclestage");
    expect(c.properties).not.toHaveProperty("hs_secret_internal_note");
    expect(Object.keys(c.properties).sort()).toEqual([...fields().readable].sort());
  });

  it("sends the service key as a Bearer token and asks only for allowlisted fields", async () => {
    const hs = fakeHubSpot({ "101": mikeContact() });
    await client(hs).getContact("101");
    expect(hs.calls[0]!.auth).toBe("Bearer pat-na1-test");
    const asked = new URL(`https://x${hs.calls[0]!.path}`).searchParams.get("properties")!.split(",");
    expect(asked.sort()).toEqual([...fields().readable].sort());
  });

  it("refuses to write a field outside the allowlist, without calling HubSpot", async () => {
    const hs = fakeHubSpot({ "101": mikeContact() });
    const write = client(hs).updateContact("101", { kta_fit: "90", lifecyclestage: "customer", email: "x@evil.test" });
    await expect(write).rejects.toMatchObject({ kind: "blocked", message: "Not allowed to write: email, lifecyclestage" });
    expect(hs.calls).toHaveLength(0);
  });

  it("writes allowlisted fields", async () => {
    const hs = fakeHubSpot({ "101": mikeContact() });
    await client(hs).updateContact("101", { kta_fit: "85" });
    expect(hs.calls[0]).toMatchObject({ method: "PATCH", path: "/crm/v3/objects/contacts/101", body: { properties: { kta_fit: "85" } } });
  });

  it("refuses a contact id that is not digits, so nothing can be smuggled into the URL", async () => {
    const hs = fakeHubSpot();
    for (const bad of ["101/../../properties", "101?x=1", "", "abc", "1".repeat(21)]) {
      await expect(client(hs).getContact(bad)).rejects.toMatchObject({ kind: "invalid" });
    }
    expect(hs.calls).toHaveLength(0);
  });

  it("turns HubSpot errors into kinds, retrying only busy or down", async () => {
    const cases: Array<[number, string, boolean]> = [
      [404, "not_found", false],
      [401, "unauthorized", false],
      [403, "unauthorized", false],
      [400, "invalid", false],
      [429, "rate_limited", true],
      [502, "unavailable", true],
    ];
    for (const [status, kind, retryable] of cases) {
      const hs = fakeHubSpot({ "101": mikeContact() });
      hs.respond(status);
      const err = await client(hs).getContact("101").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HubSpotError);
      expect(err).toMatchObject({ kind, status });
      expect((err as HubSpotError).retryable).toBe(retryable);
    }
  });

  it("reports an unreachable HubSpot as unavailable", async () => {
    const c = new HubSpotClient({ token: "t", fields: fields(), fetch: async () => { throw new TypeError("fetch failed"); } });
    await expect(c.getContact("101")).rejects.toMatchObject({ kind: "unavailable", message: "Could not reach HubSpot" });
  });

  it("creates only missing custom fields, and is safe to run again", async () => {
    const existing = new Set(["kta_fit"]);
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      const method = init?.method ?? "GET";
      calls.push(`${method} ${path}`);
      if (method === "POST" && path.endsWith("/groups")) return new Response("{}", { status: 409 });
      if (method === "GET") return new Response("{}", { status: existing.has(path.split("/").pop()!) ? 200 : 404 });
      if (method === "POST") {
        existing.add((JSON.parse(String(init!.body)) as { name: string }).name);
        return new Response("{}", { status: 201 });
      }
      return new Response("{}", { status: 500 });
    };
    const c = new HubSpotClient({ token: "t", fields: fields(), fetch: fetchImpl });
    const first = await c.ensureProperties();
    expect(first.existing).toEqual(["kta_fit"]);
    expect(first.created).toContain("kta_tier");
    expect(first.created).not.toContain("email");
    const second = await c.ensureProperties();
    expect(second.created).toEqual([]);
  });
});
