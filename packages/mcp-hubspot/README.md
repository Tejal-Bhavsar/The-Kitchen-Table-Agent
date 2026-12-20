# @kta/mcp-hubspot

The agent's only door into HubSpot (D-008). An MCP server with two tools:

| Tool | Does | Can change HubSpot? |
| --- | --- | --- |
| `hubspot_get_contact` | Reads the allowlisted fields of one contact, labelled as untrusted data | No |
| `score_and_write_lead` | Takes facts (each with a source), runs the scoring rules, writes the `kta_` score fields | Only the `kta_` score fields |

There is no tool that writes a value the caller chose (D-035). Fields come from `config/hubspot-fields.yaml` (D-034). Every call is logged to `mcp_tool_calls` (D-036), and `AGENT_KILL_SWITCH=on` stops every tool.

**Use it from Claude Code** (from the repository root, with `HUBSPOT_SERVICE_KEY` in `.env`):

```bash
claude mcp add kta-hubspot -- node --env-file=.env apps/worker/src/bin/hubspot-mcp.ts
```

**One-time HubSpot setup** (creates the `kta_` fields): `pnpm --filter @kta/worker setup-hubspot`
