/**
 * Create (or refresh) the demo contact "Mike" in the HubSpot TEST account.
 * Fake data only. The address is a "+mike" alias of DEMO_INBOX: HubSpot will
 * not book a meeting for example.com, and any invite then reaches only us.
 * This is a setup script, not the agent: it calls HubSpot directly, and the
 * agent itself still has no tool that creates contacts (D-008, D-034).
 *
 *   node --env-file=.env apps/worker/src/bin/seed-demo-contact.ts
 */
import { demoContactEmail } from "../demo-email.ts";

const token = process.env.HUBSPOT_SERVICE_KEY;
if (!token) {
  console.error("HUBSPOT_SERVICE_KEY is not set. Add it to .env first.");
  process.exit(1);
}

const email = demoContactEmail(process.env.DEMO_INBOX, "mike"); // what-broke 2026-12-21
const properties = {
  email,
  firstname: "Mike",
  lastname: "Demo",
  company: "Example Fence Co (demo)",
  website: "example-fence.test",
  kta_consent_to_contact: "true",
  kta_lead_source: "profit_calculator",
  kta_submitted_at: new Date().toISOString(),
};

const api = (path: string, init: RequestInit = {}) =>
  fetch(`https://api.hubapi.com${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(10_000),
  });

// Update by email if Mike exists, otherwise create him. (An older Mike with an
// example.com address is a separate contact; delete it in HubSpot if unwanted.)
let res = await api(`/crm/v3/objects/contacts/${encodeURIComponent(email)}?idProperty=email`, {
  method: "PATCH",
  body: JSON.stringify({ properties }),
});
if (res.status === 404) res = await api("/crm/v3/objects/contacts", { method: "POST", body: JSON.stringify({ properties }) });
const body = (await res.json()) as { id?: string; message?: string };
if (!res.ok) {
  console.error(`HubSpot ${res.status}: ${body.message ?? "unknown error"}`);
  process.exit(1);
}
console.log(`Demo contact ready: id ${body.id} (a +mike alias of DEMO_INBOX)`);
