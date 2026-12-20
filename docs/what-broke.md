# What broke

A running log of failures, what caused them and how we fixed them. Interviewers ask for this, so every entry is real.

| Date | What broke | Cause | Fix |
| --- | --- | --- | --- |
| 2026-12-20 | The web app would not build: Next.js said `@kta/worker` "has no exports at all" (Turbopack) and "Can't resolve './ingest/contacts.js'" (webpack). Unit tests and typecheck were all green. | Workspace packages ship TypeScript source and imported each other as `./x.js` (the NodeNext style). Vitest and tsc map `.js` to `.ts`; Next.js does not do that inside workspace packages. | Import with real `.ts` file names, with TypeScript's `allowImportingTsExtensions` and `rewriteRelativeImportExtensions` on (D-031). CI now runs `next build`, so this cannot come back unseen. |
| 2026-12-20 | The first real run of the webhook returned 500 for every request, including retries after the cause was gone. | Two bugs in the local database start-up: PGlite does not create the parent `.data` folder, and the failed connection promise was cached, so one bad start broke every later request. | Create the folder before opening, and forget a failed connection attempt so the next request tries again. Found by sending real signed HTTP requests, not by unit tests. |
| 2026-12-20 | The Inngest dev server started two runs for the same event id (`hubspot-4242:77:5001`), sent twice 10 ms apart. Inngest's docs say a repeated id within 24 hours triggers nothing. | Not confirmed. Seen on the local dev server (inngest-cli 1.58.0); not yet checked on Inngest Cloud. | Nothing duplicated: the worker's own checks (event status, unique `hubspot_contact_id`) still produced one lead. Confirms D-029: never rely on the queue alone for idempotency. Re-test on Inngest Cloud when accounts are connected. |
