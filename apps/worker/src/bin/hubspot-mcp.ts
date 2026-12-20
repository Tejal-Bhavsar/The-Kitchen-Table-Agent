/**
 * The HubSpot MCP server over stdio, for Claude Code or Claude Desktop (D-008).
 *
 *   claude mcp add kta-hubspot -- node --env-file=.env apps/worker/src/bin/hubspot-mcp.ts
 *
 * Calls are logged to Postgres when DATABASE_URL is set; otherwise to stderr
 * (never stdout, which carries the MCP protocol).
 */
import { fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import type { Db } from "../db.ts";
import { buildHubSpotServer } from "../hubspot.ts";
import { createPostgresDb } from "../postgres.ts";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

const stderrDb: Db = {
  async query(_text, params) {
    process.stderr.write(`${JSON.stringify({ mcp_tool_call: params })}\n`);
    return { rows: [] };
  },
};

const db = process.env.DATABASE_URL ? createPostgresDb(process.env.DATABASE_URL) : stderrDb;
const server = buildHubSpotServer({ db, repoRoot });
await server.connect(new StdioServerTransport());
process.stderr.write("kta-hubspot MCP server ready\n");
