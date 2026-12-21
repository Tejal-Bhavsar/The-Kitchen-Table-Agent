import { approvalMode, formSecret, guardrails, hubspotClientSecret, lazyDb, meetingDeps, sendDeps } from "../../../lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What is switched on, for the pre-demo check (step 11, D-065). Booleans and
 * modes only: never a key, an address or a count of anything private.
 */
export async function GET(): Promise<Response> {
  let database = false;
  try {
    await lazyDb.query("select 1");
    database = true;
  } catch {
    database = false;
  }
  return Response.json(
    {
      database,
      webhooks: hubspotClientSecret() !== undefined,
      hubspot: Boolean(process.env.HUBSPOT_SERVICE_KEY),
      models: Boolean(process.env.ANTHROPIC_API_KEY),
      email: sendDeps()?.demoInbox !== undefined,
      booking: meetingDeps() !== undefined,
      form: formSecret() !== undefined,
      inbox: (process.env.INBOX_PASSWORD?.length ?? 0) >= 12,
      approvalMode: approvalMode(),
      killSwitch: guardrails.killSwitchOn() ? "on" : "off",
    },
    { headers: { "cache-control": "no-store" } },
  );
}
