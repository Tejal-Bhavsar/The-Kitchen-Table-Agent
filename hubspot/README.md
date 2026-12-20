# hubspot

A tiny HubSpot developer-platform app whose only job is to send `contact.creation` webhooks to the agent (D-033). It has read-only contact access and makes no API calls of its own. The agent reads and writes HubSpot through the MCP server with a separate service key.

- Built in the HubSpot **developer** account (`HUBSPOT_ACCOUNT_ID`), installed into the **test** account.
- Webhook target: `https://the-kitchen-table-agent.vercel.app/api/webhooks/hubspot`
- Upload after a change (from this folder): `hs project upload` (HubSpot CLI 8.20.0, with `HUBSPOT_PERSONAL_ACCESS_KEY` and `HUBSPOT_ACCOUNT_ID` in the environment and `--use-env`)
