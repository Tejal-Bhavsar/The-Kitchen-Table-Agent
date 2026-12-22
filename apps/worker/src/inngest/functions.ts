import type { CalculatorConfig } from "@kta/core";
import type { Client } from "@modelcontextprotocol/client";
import { Inngest, NonRetriableError } from "inngest";
import { alertRepForLead, type AlertDeps } from "../alert/rep-alert.ts";
import type { Db } from "../db.ts";
import { extractFactsForLead, scoreAndWrite, type ExtractDeps } from "../extract/enrich-lead.ts";
import { ModelConfigError } from "../extract/fact-model.ts";
import { draftReplyForLead, type ReplyDeps } from "../reply/lead-reply.ts";
import type { ContactReader } from "../ingest/contacts.ts";
import { ContactNotFoundError } from "../ingest/contacts.ts";
import { InvalidLeadError, markDeadLetter, markFailed, processLeadEvent } from "../ingest/process-lead.ts";
import { LEAD_RECEIVED, type EventQueue, type LeadReceivedData } from "../ingest/receive-webhook.ts";

export const inngest = new Inngest({ id: "kitchen-table-agent" });

/** Tries after the first attempt before an event goes to the dead-letter list. */
export const LEAD_RETRIES = 4;

/** A contact HubSpot still cannot find on this try is a permanent failure, not a blip. */
export const LEAD_NOT_FOUND_TRIES = 3;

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
/** What the worker needs after the lead exists: read the site, extract, score, write (step 6). */
export interface EnrichDeps extends Omit<ExtractDeps, "db"> {
  mcp: () => Promise<Client>;
  calculatorConfig: CalculatorConfig;
  /** Step 7a: draft the first reply and park it for approval. */
  reply?: Omit<ReplyDeps, "db" | "guardrails">;
  /** Tier A leads alert a rep at once (D-068). */
  alert?: Omit<AlertDeps, "db" | "guardrails">;
}

export function createFunctions(deps: { db: Db; contacts: ContactReader; enrich?: EnrichDeps }) {
  const createLead = inngest.createFunction(
    {
      id: "create-lead-from-hubspot",
      triggers: [{ event: LEAD_RECEIVED }],
      retries: LEAD_RETRIES,
      // After the last retry fails, park the event for a person to look at.
      onFailure: async ({ event, error }) => handleLeadFailure(deps.db, event.data.event.data, error),
    },
    async ({ event, step, attempt }) => {
      const data = event.data as LeadReceivedData;
      // Ids only, never the token or contact details: enough to spot a wrong-account key.
      const where = { webhookEventId: data.webhookEventId, portalId: data.portalId ?? null, hubspotContactId: data.hubspotContactId, attempt };
      console.info(JSON.stringify({ msg: "lead event", ...where }));
      const created = await step.run("create-lead", async () => {
        try {
          return await processLeadEvent(data, deps);
        } catch (err) {
          // Bad data will not fix itself: stop retrying and go straight to dead-letter.
          if (err instanceof InvalidLeadError) throw new NonRetriableError(err.message, { cause: err });
          if (err instanceof ContactNotFoundError) {
            console.warn(JSON.stringify({ msg: "contact not found", ...where, request: err.request }));
            if (attempt + 1 >= LEAD_NOT_FOUND_TRIES) {
              const reason = notFoundReason(data, attempt + 1);
              await markFailed(deps.db, data.webhookEventId, reason);
              throw new NonRetriableError(reason, { cause: err });
            }
          }
          throw err;
        }
      });

      const enrich = deps.enrich;
      if (!enrich || (created.outcome !== "created" && created.outcome !== "already_exists")) return created;
      const leadId = created.leadId;

      // Each step retries on its own: a scoring timeout does not pay for a second extraction.
      const facts = await step.run("extract-facts", async () => {
        try {
          return await extractFactsForLead(leadId, { db: deps.db, ...enrich });
        } catch (err) {
          if (err instanceof ModelConfigError) throw new NonRetriableError(err.message, { cause: err });
          throw err;
        }
      });

      const score = await step.run("score-and-write", async () =>
        scoreAndWrite(leadId, facts, { db: deps.db, mcp: await enrich.mcp(), calculatorConfig: enrich.calculatorConfig }),
      );
      console.info(JSON.stringify({ msg: "lead scored", leadId, tier: score.tier, fit: score.fit, intent: score.intent, reusedFacts: facts.reused }));

      // Before the draft, so a rep hears about a hot lead as soon as it is scored.
      const alert = enrich.alert;
      const alerted =
        alert && score.tier === "A"
          ? await step.run("alert-rep", async () =>
              alertRepForLead(leadId, facts.submission, score, { db: deps.db, guardrails: enrich.guardrails, ...alert }, { portalId: data.portalId }),
            )
          : undefined;
      if (alerted) console.info(JSON.stringify({ msg: "rep alert", leadId, status: alerted.status }));

      const reply = enrich.reply;
      const draft = reply
        ? await step.run("draft-reply", async () => draftReplyForLead(leadId, facts, score, { db: deps.db, guardrails: enrich.guardrails, ...reply }))
        : undefined;
      return { ...created, tier: score.tier, fit: score.fit, intent: score.intent, ...(draft ? { draftStatus: draft.status } : {}), ...(alerted ? { alertStatus: alerted.status } : {}) };
    },
  );

  return [createLead];
}

/** Names both accounts to check, so whoever reads it knows what to fix. */
export function notFoundReason(data: LeadReceivedData, tries: number): string {
  const portal = data.portalId ? `portal ${data.portalId}` : "an unknown portal";
  return (
    `Contact ${data.hubspotContactId} not found after ${tries} tries. The webhook came from ${portal}; ` +
    "check that HUBSPOT_SERVICE_KEY belongs to that same HubSpot account."
  );
}

/**
 * Runs once the queue has given up on a lead event, whether retries ran out
 * or the data was invalid. The event is marked dead_letter, never dropped.
 */
export async function handleLeadFailure(db: Db, originalData: unknown, error: { message: string }): Promise<void> {
  const webhookEventId = (originalData as Partial<LeadReceivedData> | undefined)?.webhookEventId;
  if (typeof webhookEventId === "string") await markDeadLetter(db, webhookEventId, error.message);
}
