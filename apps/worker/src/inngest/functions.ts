import { Inngest, NonRetriableError } from "inngest";
import type { Db } from "../db.ts";
import type { ContactReader } from "../ingest/contacts.ts";
import { InvalidLeadError, markDeadLetter, processLeadEvent } from "../ingest/process-lead.ts";
import { LEAD_RECEIVED, type EventQueue, type LeadReceivedData } from "../ingest/receive-webhook.ts";

export const inngest = new Inngest({ id: "kitchen-table-agent" });

/** Tries after the first attempt before an event goes to the dead-letter list. */
export const LEAD_RETRIES = 4;

/** The webhook's queue, backed by Inngest. Event ids make repeated sends harmless. */
export const inngestQueue: EventQueue = {
  async send(events) {
    await inngest.send(events);
  },
};

/**
 * Build the worker functions with their dependencies, so the same code runs
 * against PGlite in tests and Postgres in production.
 */
export function createFunctions(deps: { db: Db; contacts: ContactReader }) {
  const createLead = inngest.createFunction(
    {
      id: "create-lead-from-hubspot",
      triggers: [{ event: LEAD_RECEIVED }],
      retries: LEAD_RETRIES,
      // After the last retry fails, park the event for a person to look at.
      onFailure: async ({ event, error }) => handleLeadFailure(deps.db, event.data.event.data, error),
    },
    async ({ event, step }) => {
      const data = event.data as LeadReceivedData;
      return step.run("create-lead", async () => {
        try {
          return await processLeadEvent(data, deps);
        } catch (err) {
          // Bad data will not fix itself: stop retrying and go straight to dead-letter.
          if (err instanceof InvalidLeadError) throw new NonRetriableError(err.message, { cause: err });
          throw err;
        }
      });
    },
  );

  return [createLead];
}

/**
 * Runs once the queue has given up on a lead event, whether retries ran out
 * or the data was invalid. The event is marked dead_letter, never dropped.
 */
export async function handleLeadFailure(db: Db, originalData: unknown, error: { message: string }): Promise<void> {
  const webhookEventId = (originalData as Partial<LeadReceivedData> | undefined)?.webhookEventId;
  if (typeof webhookEventId === "string") await markDeadLetter(db, webhookEventId, error.message);
}
