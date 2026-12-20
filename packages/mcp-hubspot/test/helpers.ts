import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseScoringConfig } from "@kta/core";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { parseFieldConfig } from "../src/fields.ts";
import { HubSpotClient } from "../src/hubspot-client.ts";
import { createHubSpotMcpServer, type ToolCallRecord } from "../src/server.ts";

const repo = (p: string) => readFileSync(fileURLToPath(new URL(`../../../${p}`, import.meta.url)), "utf8");
export const fieldsYaml = repo("config/hubspot-fields.yaml");
export const fields = () => parseFieldConfig(fieldsYaml);
export const scoringConfig = () => parseScoringConfig(repo("config/scoring.yaml"));

export interface FakeCall { method: string; path: string; body: unknown; auth: string | null }

/**
 * A fake HubSpot API. Contacts live in a map; every request is recorded.
 * `respond` lets a test force a status for the next request.
 */
export function fakeHubSpot(contacts: Record<string, Record<string, string | null>> = {}) {
  const calls: FakeCall[] = [];
  const forced: Array<{ status: number; body?: unknown }> = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path: url.pathname + url.search, body, auth: new Headers(init?.headers).get("authorization") });
    const f = forced.shift();
    if (f) return json(f.status, f.body ?? { status: "error", message: "forced", category: "TEST" });

    const m = url.pathname.match(/^\/crm\/v3\/objects\/contacts\/(\d+)$/);
    if (m) {
      const c = contacts[m[1]!];
      if (!c) return json(404, { status: "error", message: "resource not found", category: "OBJECT_NOT_FOUND" });
      if (method === "GET") {
        // Like HubSpot: return what was asked for, plus a few system fields it always adds.
        const asked = (url.searchParams.get("properties") ?? "").split(",");
        const properties: Record<string, string | null> = { hs_object_id: m[1]!, createdate: "2026-12-20T02:14:00Z", lifecyclestage: "lead" };
        for (const k of asked) if (k in c) properties[k] = c[k] ?? null;
        properties.hs_secret_internal_note = "should never reach the agent";
        return json(200, { id: m[1], properties, archived: false });
      }
      if (method === "PATCH") {
        Object.assign(c, (body as { properties: Record<string, string> }).properties);
        return json(200, { id: m[1], properties: c });
      }
    }
    return json(404, { status: "error", message: "no route" });
  };
  return { fetch: fetchImpl, calls, contacts, respond: (status: number, body?: unknown) => forced.push({ status, ...(body ? { body } : {}) }) };
}

export const mikeContact = () => ({
  firstname: "Mike",
  lastname: "Example",
  email: "mike@example-fence.test",
  phone: null,
  company: "Example Fence Co",
  website: "example-fence.test",
  kta_consent_to_contact: "true",
  kta_lead_source: "profit_calculator",
  kta_submitted_at: "2026-12-20T02:14:00.000Z",
  kta_calculator_json: null,
});

/** A connected MCP client and server, with a fake HubSpot behind it. */
export async function connected(opts: { contacts?: Record<string, Record<string, string | null>>; killSwitch?: boolean } = {}) {
  const hs = fakeHubSpot(opts.contacts ?? { "101": mikeContact() });
  const logged: ToolCallRecord[] = [];
  let kill = opts.killSwitch ?? false;
  const server = createHubSpotMcpServer({
    hubspot: new HubSpotClient({ token: "pat-na1-test", fields: fields(), fetch: hs.fetch }),
    scoringConfig: scoringConfig(),
    log: { record: async (c) => void logged.push(c) },
    killSwitchOn: () => kill,
    now: () => new Date("2026-12-20T10:00:00Z"),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return { client, hs, logged, setKill: (v: boolean) => (kill = v) };
}
