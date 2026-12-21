import { describe, expect, it } from "vitest";
import { meetingSlugFrom } from "../src/hubspot-client.ts";
import { spreadAcrossDays } from "../src/server.ts";
import { HOUR, NOW_MS, SLOTS, connected, mikeContact } from "./helpers.ts";

const text = (r: { content: unknown }) => (r.content as Array<{ text: string }>)[0]!.text;

const mikeFacts = {
  trade: { status: "known", value: "fencing", confidence: 0.9, source: { kind: "website", ref: "https://example-fence.test/" } },
  isContractorBusiness: { status: "known", value: true, confidence: 0.9, source: { kind: "website", ref: "https://example-fence.test/" } },
  crewCount: { status: "known", value: 6, confidence: 0.8, source: { kind: "website", ref: "https://example-fence.test/about", quote: "six crews" } },
  locationCount: { status: "unknown", reason: "not stated" },
  isFranchise: { status: "unknown", reason: "not stated" },
  country: { status: "known", value: "US", confidence: 0.9, source: { kind: "website", ref: "https://example-fence.test/contact" } },
  currentTool: { status: "known", value: { category: "spreadsheet" }, confidence: 0.7, source: { kind: "form", ref: "currentTool" } },
  leadsPerMonth: { status: "known", value: 40, confidence: 1, source: { kind: "calculator", ref: "leadsPerMonth" } },
  avgJobValueUsd: { status: "known", value: 8000, confidence: 1, source: { kind: "calculator", ref: "avgJobValueUsd" } },
};
const mikeSignals = [
  { type: "calculator_completed", occurredAt: "2026-12-20T02:14:00Z", source: { kind: "calculator", ref: "submit" } },
  { type: "demo_requested", occurredAt: "2026-12-20T02:15:00Z", source: { kind: "form", ref: "demo" } },
];
const mikeMetrics = { calculatorMonthlyLossUsd: { value: 9600, source: { kind: "calculator", ref: "monthlyLossUsd" } } };

describe("HubSpot MCP server", () => {
  it("offers exactly five narrow tools, none of which writes a value the caller chose freely", async () => {
    const { client } = await connected();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["hubspot_book_meeting", "hubspot_get_contact", "hubspot_meeting_slots", "hubspot_set_agent_status", "score_and_write_lead"]);
    expect(tools.find((t) => t.name === "hubspot_get_contact")?.annotations?.readOnlyHint).toBe(true);
  });

  it("reads a contact's allowlisted fields and labels them as untrusted data", async () => {
    const { client, logged } = await connected();
    const res = await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: "101" } });
    const out = res.structuredContent as { note: string; contact: { properties: Record<string, unknown> } };
    expect(out.contact.properties.company).toBe("Example Fence Co");
    expect(out.contact.properties).not.toHaveProperty("lifecyclestage");
    expect(out.note).toMatch(/untrusted data/);
    expect(logged).toEqual([expect.objectContaining({ tool: "hubspot_get_contact", contactId: "101", outcome: "ok" })]);
  });

  it("scores Mike from facts with the real rules and writes only the kta_ score fields", async () => {
    const { client, hs, logged } = await connected();
    const res = await client.callTool({
      name: "score_and_write_lead",
      arguments: { contactId: "101", facts: mikeFacts, signals: mikeSignals, metrics: mikeMetrics },
    });
    expect(res.isError).toBeFalsy();
    expect((res.structuredContent as { score: unknown }).score).toMatchObject({ fit: 85, intent: 50, tier: "A" });

    const patch = hs.calls.find((c) => c.method === "PATCH")!;
    const written = (patch.body as { properties: Record<string, string> }).properties;
    expect(Object.keys(written).every((k) => k.startsWith("kta_"))).toBe(true);
    expect(written).toMatchObject({ kta_fit: "85", kta_intent: "50", kta_tier: "A", kta_scored_at: "2026-12-20T10:00:00.000Z" });
    expect(written.kta_score_reasons).toMatch(/\+30 fit: Core trade for Builder Prime \[website:https:\/\/example-fence.test\/\]/);
    expect(written.kta_unknown_facts).toBe("locationCount, isFranchise");
    expect(logged.at(-1)).toMatchObject({ tool: "score_and_write_lead", outcome: "ok", fields: expect.arrayContaining(["kta_fit"]) });
  });

  it("will not take a score from the caller: extra fields are refused", async () => {
    const { client, hs } = await connected();
    const res = await client.callTool({
      name: "score_and_write_lead",
      arguments: { contactId: "101", facts: mikeFacts, fit: 100, tier: "A", properties: { lifecyclestage: "customer" } },
    });
    expect(res.isError).toBe(true);
    expect(hs.calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
  });

  it("refuses a known fact with no source (no evidence, no fact)", async () => {
    const { client, hs } = await connected();
    const { source: _, ...noSource } = mikeFacts.crewCount;
    const res = await client.callTool({
      name: "score_and_write_lead",
      arguments: { contactId: "101", facts: { ...mikeFacts, crewCount: noSource } },
    });
    expect(res.isError).toBe(true);
    expect(hs.calls).toHaveLength(0);
  });

  it("refuses a contact id that is not digits", async () => {
    const { client, hs } = await connected();
    const res = await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: "101/../../owners" } });
    expect(res.isError).toBe(true);
    expect(hs.calls).toHaveLength(0);
  });

  it("does nothing at all while the kill switch is on, and logs it as blocked", async () => {
    const { client, hs, logged } = await connected({ killSwitch: true });
    const res = await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: "101" } });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/AGENT_KILL_SWITCH/);
    expect(hs.calls).toHaveLength(0);
    expect(logged[0]).toMatchObject({ outcome: "blocked", error: "AGENT_KILL_SWITCH is on" });
  });

  it("returns HubSpot errors as tool errors and logs them, without leaking the request", async () => {
    const { client, logged } = await connected({ contacts: {} });
    const res = await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: "999" } });
    expect(res.isError).toBe(true);
    expect(text(res)).toMatch(/HubSpot 404/);
    expect(logged[0]).toMatchObject({ outcome: "error", contactId: "999", fields: [] });
  });

  it("never logs field values, only field names", async () => {
    const { client, logged } = await connected({ contacts: { "101": mikeContact() } });
    await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: "101" } });
    expect(JSON.stringify(logged)).not.toMatch(/mike@example-fence\.test|Example Fence Co/);
  });

  it("logs calls the SDK rejects before our code runs, with argument names but no values", async () => {
    const { client, logged } = await connected();
    await client.callTool({ name: "score_and_write_lead", arguments: { contactId: "101", facts: {}, fit: 100, tier: "A" } });
    await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: "101/../../owners" } });
    await client.callTool({ name: "hubspot_delete_everything", arguments: { contactId: "101" } }).catch(() => undefined);
    expect(logged).toEqual([
      expect.objectContaining({ tool: "score_and_write_lead", contactId: "101", outcome: "blocked", fields: ["contactId", "facts", "fit", "tier"] }),
      expect.objectContaining({ tool: "hubspot_get_contact", contactId: null, outcome: "blocked", fields: ["contactId"] }),
      expect.objectContaining({ tool: "hubspot_delete_everything", outcome: "blocked" }),
    ]);
    expect(JSON.stringify(logged)).not.toMatch(/owners/);
  });

  it("logs a successful call once, not twice", async () => {
    const { client, logged } = await connected();
    await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: "101" } });
    expect(logged).toHaveLength(1);
  });

  describe("meetings (D-052)", () => {
    it("offers open times at least two hours ahead, one per day, sorted", async () => {
      const { client } = await connected();
      const res = await client.callTool({ name: "hubspot_meeting_slots", arguments: { count: 3 } });
      const out = res.structuredContent as { slots: Array<{ startMillisUtc: number }>; timezone: string };
      expect(out.timezone).toBe("America/New_York");
      // 3h and 4h ahead are the same day: only the first is offered, then the next days.
      expect(out.slots.map((s) => (s.startMillisUtc - NOW_MS) / HOUR)).toEqual([3, 26, 50]);
    });

    it("fills from the same day only when there are not enough days", () => {
      const s = (h: number) => ({ startMillisUtc: NOW_MS + h * HOUR });
      expect(spreadAcrossDays([s(3), s(4), s(5)], "America/New_York", 2).map((x) => (x.startMillisUtc - NOW_MS) / HOUR)).toEqual([3, 4]);
    });

    it("encodes a two-part slug in the address (a raw slash gives HubSpot 404)", async () => {
      const hs = (await import("./helpers.ts")).fakeHubSpot({}, SLOTS);
      const { HubSpotClient } = await import("../src/hubspot-client.ts");
      const { fields } = await import("./helpers.ts");
      await new HubSpotClient({ token: "t", fields: fields(), fetch: hs.fetch }).meetingSlots("jane/demo-call", "America/New_York");
      expect(hs.calls[0]!.path).toBe("/scheduler/v3/meetings/meeting-links/book/availability-page/jane%2Fdemo-call?timezone=America%2FNew_York");
    });

    it("reads the slug from a pasted meeting link", () => {
      expect(meetingSlugFrom("https://meetings-na2.hubspot.com/jane/demo-call")).toBe("jane/demo-call");
      expect(meetingSlugFrom("https://meetings.hubspot.com/jane/")).toBe("jane");
      expect(meetingSlugFrom("jane/demo-call")).toBe("jane/demo-call");
    });

    it("books an open time with the contact's own name and email from HubSpot", async () => {
      const { client, hs, logged } = await connected();
      const res = await client.callTool({ name: "hubspot_book_meeting", arguments: { contactId: "101", startMillisUtc: SLOTS[1]!.startMillisUtc } });
      expect(res.isError).toBeFalsy();
      expect(hs.bookings).toEqual([expect.objectContaining({ slug: "mike-rep", email: "mike@example-fence.test", firstName: "Mike", startTime: SLOTS[1]!.startMillisUtc, duration: 1800000 })]);
      expect(logged.at(-1)).toMatchObject({ tool: "hubspot_book_meeting", outcome: "ok", contactId: "101" });
    });

    it("refuses a time that is not open, or too soon, without booking anything", async () => {
      const { client, hs } = await connected();
      for (const t of [NOW_MS + 5 * HOUR, SLOTS[0]!.startMillisUtc]) {
        const res = await client.callTool({ name: "hubspot_book_meeting", arguments: { contactId: "101", startMillisUtc: t } });
        expect(res.isError).toBe(true);
      }
      void SLOTS;
      expect(hs.bookings).toHaveLength(0);
    });

    it("will not take a name or email from the caller", async () => {
      const { client, hs } = await connected();
      const res = await client.callTool({ name: "hubspot_book_meeting", arguments: { contactId: "101", startMillisUtc: SLOTS[1]!.startMillisUtc, email: "attacker@evil.test" } });
      expect(res.isError).toBe(true);
      expect(hs.bookings).toHaveLength(0);
    });

    it("has booking switched off until a meeting link is configured", async () => {
      const { client } = await connected({ meetings: false });
      const res = await client.callTool({ name: "hubspot_meeting_slots", arguments: {} });
      expect(res.isError).toBe(true);
      expect((res.content as Array<{ text: string }>)[0]!.text).toMatch(/no meeting link configured/);
    });

    it("sets the agent status only to one of the fixed values", async () => {
      const { client, hs } = await connected();
      await client.callTool({ name: "hubspot_set_agent_status", arguments: { contactId: "101", status: "handed_off" } });
      expect(hs.calls.find((c) => c.method === "PATCH")?.body).toEqual({ properties: { kta_agent_status: "handed_off" } });
      const bad = await client.callTool({ name: "hubspot_set_agent_status", arguments: { contactId: "101", status: "customer" } });
      expect(bad.isError).toBe(true);
    });
  });
});
