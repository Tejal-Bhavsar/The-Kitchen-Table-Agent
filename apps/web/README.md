# apps/web

Next.js app: webhook endpoint now; profit calculator, approval inbox and dashboard in steps 7, 8 and 10.

| Route | What it does |
| --- | --- |
| `POST /api/webhooks/hubspot` | Receives HubSpot webhooks: verifies the v3 signature, stores each event once, queues lead events (D-007, D-029, D-032) |
| `/api/inngest` | Inngest calls this to run queued workflows |

Run locally (no accounts needed, D-027):

```bash
HUBSPOT_CLIENT_SECRET=dev INNGEST_DEV=1 pnpm --filter @kta/web dev
npx inngest-cli dev -u http://localhost:3000/api/inngest   # in a second terminal
```

The local database lives in `apps/web/.data` (ignored by git). The logic is in `@kta/worker`, where it is tested; the routes only wire it up.
