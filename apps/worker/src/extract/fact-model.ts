import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { ExtractionOutputSchema, SYSTEM_PROMPT, type ExtractionOutput } from "./extract-facts.ts";

/** Haiku reads; Sonnet writes replies (D-011). */
export const EXTRACT_MODEL = "claude-haiku-5-5";

/**
 * Claude Haiku 5.5 prices, US dollars per million tokens, for prompts up to
 * 100K tokens (ours are far smaller). From the Claude API reference, checked
 * 2026-12-20. Cache reads bill at 10% of input, cache writes at 125%.
 */
export const HAIKU_PRICES = { inputPerM: 0.1, outputPerM: 0.5, cacheReadPerM: 0.01, cacheWritePerM: 0.125 } as const;

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface Prices {
  inputPerM: number;
  outputPerM: number;
  cacheReadPerM: number;
  cacheWritePerM: number;
}

export function costUsd(u: ModelUsage, prices: Prices = HAIKU_PRICES): number {
  const usd =
    (u.inputTokens * prices.inputPerM +
      u.outputTokens * prices.outputPerM +
      u.cacheReadTokens * prices.cacheReadPerM +
      u.cacheWriteTokens * prices.cacheWritePerM) /
    1_000_000;
  return Math.round(usd * 1e6) / 1e6; // to the millionth of a dollar, like agent_actions.cost_usd
}

export type ModelAnswer =
  | { kind: "ok"; output: ExtractionOutput; usage: ModelUsage; model: string }
  | { kind: "declined"; reason: string; usage: ModelUsage; model: string };

/** The model as the pipeline sees it. The real one calls Claude; tests use a fake. */
export interface FactModel {
  extract(userMessage: string): Promise<ModelAnswer>;
}

/** Problems that will not fix themselves on retry (bad key, bad request). */
export class ModelConfigError extends Error {
  override readonly name = "ModelConfigError";
}

export function createClaudeFactModel(opts: { apiKey: string; client?: Anthropic }): FactModel {
  const client = opts.client ?? new Anthropic({ apiKey: opts.apiKey, maxRetries: 2, timeout: 60_000 });
  return {
    async extract(userMessage) {
      let res;
      try {
        res = await client.messages.parse({
          model: EXTRACT_MODEL,
          max_tokens: 4000,
          // Fixed system prompt first, so a repeated prefix can be cached once it is long enough.
          system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: userMessage }],
          // Reading a few pages is simple work: low effort keeps thinking short and cheap.
          output_config: { effort: "low", format: zodOutputFormat(ExtractionOutputSchema) },
        });
      } catch (err) {
        if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
          throw new ModelConfigError("Anthropic API key was rejected");
        }
        if (err instanceof Anthropic.BadRequestError) throw new ModelConfigError(`Anthropic rejected the request: ${err.message.slice(0, 200)}`);
        throw err; // rate limits, timeouts, 5xx: the queue retries
      }

      const u = res.usage;
      const usage: ModelUsage = {
        inputTokens: u.input_tokens,
        outputTokens: u.output_tokens,
        cacheReadTokens: u.cache_read_input_tokens ?? 0,
        cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      };
      if (res.stop_reason === "refusal") {
        return { kind: "declined", reason: `Model declined (${res.stop_details?.category ?? "no category"})`, usage, model: res.model };
      }
      if (res.stop_reason === "max_tokens" || !res.parsed_output) {
        return { kind: "declined", reason: `No usable answer (stop: ${res.stop_reason})`, usage, model: res.model };
      }
      return { kind: "ok", output: res.parsed_output, usage, model: res.model };
    },
  };
}
