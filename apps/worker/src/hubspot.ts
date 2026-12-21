import { readFileSync } from "node:fs";
import path from "node:path";
import { parseScoringConfig } from "@kta/core";
import { HubSpotClient, createHubSpotMcpServer, meetingSlugFrom, parseFieldConfig } from "@kta/mcp-hubspot";
import { dbCallLog } from "./call-log.ts";
import type { Db } from "./db.ts";

/**
 * Build the HubSpot MCP server from the repository's config files and the
 * environment. Used by the worker (in process) and the stdio entry (Claude).
 * Both config files are validated here, so a bad edit stops start-up (D-017).
 */
export function buildHubSpotServer(opts: { db: Db; repoRoot: string; env?: NodeJS.ProcessEnv }) {
  const env = opts.env ?? process.env;
  const token = env.HUBSPOT_SERVICE_KEY;
  if (!token) throw new Error("HUBSPOT_SERVICE_KEY is not set");
  const fields = parseFieldConfig(readFileSync(path.join(opts.repoRoot, "config/hubspot-fields.yaml"), "utf8"));
  const scoringConfig = parseScoringConfig(readFileSync(path.join(opts.repoRoot, "config/scoring.yaml"), "utf8"));
  // Booking stays off until a meeting link is configured (D-052).
  // Accepts the slug or the full meeting link as pasted (D-052).
  const slug = env.HUBSPOT_MEETING_SLUG?.trim() ? meetingSlugFrom(env.HUBSPOT_MEETING_SLUG) : undefined;
  return createHubSpotMcpServer({
    hubspot: new HubSpotClient({ token, fields }),
    scoringConfig,
    log: dbCallLog(opts.db),
    killSwitchOn: () => env.AGENT_KILL_SWITCH === "on",
    ...(slug ? { meetings: { slug, timezone: env.MEETING_TIMEZONE?.trim() || "America/New_York", durationMs: 30 * 60 * 1000 } } : {}),
  });
}
