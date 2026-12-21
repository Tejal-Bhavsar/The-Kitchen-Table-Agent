import type { Client } from "@modelcontextprotocol/client";
import type { MeetingDeps } from "../reply/lead-reply.ts";

/** Meeting and status calls through the MCP server: the only door into HubSpot (D-008). */
export function mcpMeetingDeps(client: () => Promise<Client>): MeetingDeps {
  const call = async (name: string, args: Record<string, unknown>) => {
    const res = await (await client()).callTool({ name, arguments: args });
    if (res.isError) throw new Error((res.content as Array<{ text?: string }>)[0]?.text ?? `${name} failed`);
    return res.structuredContent as Record<string, unknown>;
  };
  return {
    async slots(count) {
      const r = (await call("hubspot_meeting_slots", { count })) as { timezone: string; slots: Array<{ startMillisUtc: number; endMillisUtc: number }> };
      return { timezone: r.timezone, slots: r.slots };
    },
    async book(contactId, startMillisUtc) {
      const r = (await call("hubspot_book_meeting", { contactId, startMillisUtc })) as { booking: { start: string; isOffline: boolean; calendarEventId: string } };
      return r.booking;
    },
    async setAgentStatus(contactId, status) {
      await call("hubspot_set_agent_status", { contactId, status });
    },
  };
}
