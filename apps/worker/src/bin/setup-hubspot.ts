/**
 * One-time setup: create the Kitchen Table Agent property group and kta_
 * fields in the HubSpot account, from config/hubspot-fields.yaml. Safe to run
 * again: existing fields are left alone.
 *
 *   node --env-file=.env apps/worker/src/bin/setup-hubspot.ts
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HubSpotClient, parseFieldConfig } from "@kta/mcp-hubspot";

const yaml = readFileSync(fileURLToPath(new URL("../../../../config/hubspot-fields.yaml", import.meta.url)), "utf8");
const token = process.env.HUBSPOT_SERVICE_KEY;
if (!token) {
  console.error("HUBSPOT_SERVICE_KEY is not set. Add it to .env first.");
  process.exit(1);
}
const client = new HubSpotClient({ token, fields: parseFieldConfig(yaml) });
const { created, existing } = await client.ensureProperties();
console.log(`Created ${created.length} field(s): ${created.join(", ") || "none"}`);
console.log(`Already there: ${existing.length} field(s): ${existing.join(", ") || "none"}`);
