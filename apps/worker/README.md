# apps/worker

Ingest and queued workflows. Built in steps 4, 6 and 7.

| File | What it does |
| --- | --- |
| `src/ingest/hubspot-signature.ts` | HubSpot v3 signature check with a 5-minute replay window |
| `src/ingest/receive-webhook.ts` | Verify, validate, store once, queue, answer fast |
| `src/ingest/process-lead.ts` | Queued work: read the contact, check consent, validate, create exactly one lead |
| `src/ingest/contacts.ts` | How contacts are read; a stand-in until the MCP server (step 5) |
| `src/inngest/functions.ts` | Inngest function: retries, no retry for bad data, dead-letter on failure |

Tests run on PGlite with the real migrations: `pnpm --filter @kta/worker test`.
