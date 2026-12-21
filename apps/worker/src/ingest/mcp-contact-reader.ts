import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, type McpServer } from "@modelcontextprotocol/server";
import { ContactNotFoundError, type ContactReader } from "./contacts.ts";

/**
 * Reads contacts through the HubSpot MCP server, in the same process (D-008).
 * The worker gets no HubSpot token of its own: it goes through the same door,
 * allowlist and call log as any other client.
 */
/** Connect an in-process MCP client to the server (D-008). One per worker. */
export async function connectMcpClient(server: McpServer): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "kta-worker", version: "0.1.0" });
  await client.connect(clientSide);
  return client;
}

export async function createMcpContactReader(serverOrClient: McpServer | Client): Promise<ContactReader> {
  const client = serverOrClient instanceof Client ? serverOrClient : await connectMcpClient(serverOrClient);

  return {
    async getLeadSubmission(hubspotContactId) {
      const res = await client.callTool({ name: "hubspot_get_contact", arguments: { contactId: hubspotContactId } });
      if (res.isError) {
        const text = (res.content as Array<{ type: string; text?: string }>)[0]?.text ?? "HubSpot read failed";
        const error = (res.structuredContent as { error?: { kind?: string; request?: string | null } } | undefined)?.error;
        if (error?.kind === "not_found") throw new ContactNotFoundError(text, error.request ?? null);
        throw new Error(text); // retried by the queue
      }
      const contact = (res.structuredContent as { contact?: { id: string; properties: Record<string, string | null> } })?.contact;
      if (!contact) throw new Error("MCP server returned no contact");
      return contactToSubmission(contact.id, contact.properties);
    },
  };
}

/**
 * Map HubSpot fields to the shape LeadSubmissionSchema expects. No checks here:
 * the worker validates the result, so a bad value is rejected, not repaired.
 */
export function contactToSubmission(id: string, p: Record<string, string | null>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    hubspotContactId: id,
    submittedAt: p.kta_submitted_at ?? undefined,
    firstName: p.firstname ?? undefined,
    email: p.email ?? undefined,
    companyName: p.company ?? undefined,
    consentToContact: p.kta_consent_to_contact === "true",
    source: p.kta_lead_source ?? undefined,
  };
  if (p.lastname) out.lastName = p.lastname;
  if (p.phone) out.phone = p.phone;
  // HubSpot often stores websites without a scheme ("example.com").
  if (p.website) out.companyWebsite = /^https?:\/\//i.test(p.website) ? p.website : `https://${p.website}`;
  if (p.kta_wants_walkthrough === "true") out.wantsWalkthrough = true;
  if (p.kta_calculator_json) {
    try {
      out.calculator = JSON.parse(p.kta_calculator_json);
    } catch {
      out.calculator = "invalid JSON"; // fails validation on purpose
    }
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}
