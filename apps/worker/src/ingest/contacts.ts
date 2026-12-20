/**
 * How the worker reads a contact's form answers (D-027).
 *
 * A HubSpot webhook only says "contact 101 was created". The answers live on
 * the contact, and the agent may reach HubSpot only through the MCP server
 * (D-008), which arrives in step 5. Until then this interface is the seam:
 * tests pass a fake, and step 5 plugs in the real reader.
 *
 * The returned value is untrusted: the worker validates it before use.
 */
export interface ContactReader {
  getLeadSubmission(hubspotContactId: string): Promise<unknown>;
}

/** Used until step 5 connects HubSpot. Fails as a retryable error, so nothing is lost. */
export const notConnectedContactReader: ContactReader = {
  async getLeadSubmission() {
    throw new Error("HubSpot contact reader is not connected yet (arrives in step 5)");
  },
};

/**
 * HubSpot answered 404 for the contact. Usually it means the key belongs to a
 * different HubSpot account than the one that sent the webhook. Retried a
 * couple of times (a brand-new contact can take a moment to be readable),
 * then the event is marked failed (see LEAD_NOT_FOUND_TRIES).
 */
export class ContactNotFoundError extends Error {
  override readonly name = "ContactNotFoundError";
  readonly request: string | null;
  constructor(message: string, request: string | null) {
    super(message);
    this.request = request;
  }
}
