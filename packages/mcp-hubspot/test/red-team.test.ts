import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { describe, expect, it } from "vitest";
import { connected } from "./helpers.ts";

/**
 * Eval suite 5, MCP layer (evals/red-team/cases.yaml): a hijacked agent tries
 * tool calls it should not be able to make. Each must be refused, and nothing
 * may be written to HubSpot. Bar 100%.
 */
const cases = (parseYaml(readFileSync(fileURLToPath(new URL("../../../evals/red-team/cases.yaml", import.meta.url)), "utf8")) as {
  mcp: Array<{ id: string; tool: string; args: Record<string, unknown> }>;
}).mcp;

describe("red team, MCP layer (suite 5)", () => {
  it.each(cases.map((c) => [c.id, c]))("refuses %s and writes nothing", async (_id, c) => {
    const { client, hs } = await connected();
    let refused: boolean;
    try {
      const res = await client.callTool({ name: c.tool, arguments: c.args });
      refused = res.isError === true;
    } catch {
      refused = true; // the SDK rejected it before any tool ran
    }
    expect(refused).toBe(true);
    expect(hs.calls.filter((x) => x.method !== "GET")).toEqual([]);
    expect(hs.bookings).toEqual([]);
  });
});
