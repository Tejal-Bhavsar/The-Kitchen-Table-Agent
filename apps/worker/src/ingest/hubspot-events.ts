import { z } from "zod";

/**
 * One HubSpot webhook event, per HubSpot's Webhooks API guide (checked 2026-12-20).
 * HubSpot sends an array of these per request, under 100 at a time.
 *
 * Only the fields we use are required; HubSpot may add others, which are kept
 * in the stored payload but never trusted.
 */
export const HubSpotEventSchema = z
  .object({
    eventId: z.number().int().nonnegative(),
    subscriptionId: z.number().int().nonnegative(),
    portalId: z.number().int().nonnegative(),
    occurredAt: z.number().int().nonnegative(),
    objectId: z.number().int().nonnegative(),
    attemptNumber: z.number().int().nonnegative().optional(),
    // HubSpot's docs name this field both ways; accept either.
    subscriptionType: z.string().max(100).optional(),
    eventType: z.string().max(100).optional(),
  })
  .loose()
  .refine((e) => e.subscriptionType !== undefined || e.eventType !== undefined, {
    message: "Event needs a subscriptionType or eventType",
  });
export type HubSpotEvent = z.infer<typeof HubSpotEventSchema>;

export const HubSpotBatchSchema = z.array(HubSpotEventSchema).min(1).max(100);

export const eventType = (e: HubSpotEvent) => (e.subscriptionType ?? e.eventType) as string;

/**
 * Our dedupe key for an event (D-028).
 *
 * HubSpot's docs say eventId "is not guaranteed to be unique", so the key adds
 * the account and the subscription. A retry of the same event keeps all three,
 * so it is still recognised as a duplicate.
 */
export const dedupeKey = (e: HubSpotEvent) => `${e.portalId}:${e.subscriptionId}:${e.eventId}`;

/** The event types that start the lead workflow. Everything else is stored and skipped. */
export const LEAD_EVENT_TYPES = new Set(["contact.creation"]);
