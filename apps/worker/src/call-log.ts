import type { CallLog, ToolCallRecord } from "@kta/mcp-hubspot";
import type { Db } from "./db.ts";

/** Stores every MCP tool call in mcp_tool_calls (D-036). Field names only, never values. */
export function dbCallLog(db: Db): CallLog {
  return {
    async record(c: ToolCallRecord) {
      await db.query(
        `insert into mcp_tool_calls (tool, contact_id, outcome, fields, error, duration_ms)
         values ($1, $2, $3, $4, $5, $6)`,
        [c.tool, c.contactId, c.outcome, c.fields, c.error?.slice(0, 500) ?? null, c.durationMs],
      );
    },
  };
}
