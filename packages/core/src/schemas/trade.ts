import { z } from "zod";

/**
 * Trades a lead can belong to.
 *
 * Core trades are the five Builder Prime names as its focus. Adjacent trades
 * appear on its website. The last group are not customers (D-004 fit rules
 * use these to disqualify).
 */
export const CORE_TRADES = [
  "windows_doors",
  "concrete_coatings",
  "flooring",
  "fencing",
  "one_day_bath",
] as const;

export const ADJACENT_TRADES = [
  "roofing",
  "siding",
  "remodeling",
  "painting",
  "outdoor_living",
] as const;

export const NON_CUSTOMER_TRADES = [
  "general_contractor",
  "new_home_builder",
  "homeowner",
  "other",
] as const;

export const TradeSchema = z.enum([
  ...CORE_TRADES,
  ...ADJACENT_TRADES,
  ...NON_CUSTOMER_TRADES,
]);
export type Trade = z.infer<typeof TradeSchema>;
