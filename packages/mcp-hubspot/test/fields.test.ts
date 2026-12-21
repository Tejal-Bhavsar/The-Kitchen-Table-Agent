import { describe, expect, it } from "vitest";
import { parseFieldConfig } from "../src/fields.ts";
import { fieldsYaml } from "./helpers.ts";

describe("hubspot-fields.yaml", () => {
  it("the real allowlist is valid", () => {
    const f = parseFieldConfig(fieldsYaml);
    expect(f.readable.has("email")).toBe(true);
    expect([...f.writable].sort()).toEqual([
      "kta_agent_status",
      "kta_fit",
      "kta_intent",
      "kta_rules_version",
      "kta_score_reasons",
      "kta_scored_at",
      "kta_tier",
      "kta_unknown_facts",
    ]);
  });

  it("only ever lets the agent write its own kta_ fields", () => {
    const f = parseFieldConfig(fieldsYaml);
    for (const name of f.writable) expect(name.startsWith("kta_")).toBe(true);
    for (const standard of ["email", "lifecyclestage", "hubspot_owner_id", "firstname"]) expect(f.writable.has(standard)).toBe(false);
  });

  it("rejects making a HubSpot standard field writable", () => {
    const bad = fieldsYaml.replace("{ name: email, access: read, standard: true }", "{ name: email, access: write, standard: true }");
    expect(() => parseFieldConfig(bad)).toThrow(/hubspot-fields.yaml is invalid/);
  });

  it("rejects a custom field without the kta_ prefix", () => {
    const bad = fieldsYaml.replace("name: kta_fit\n", "name: lead_fit\n");
    expect(() => parseFieldConfig(bad)).toThrow(/must start with kta_/);
  });

  it("rejects duplicates, a choice field without options, and unknown keys", () => {
    expect(() => parseFieldConfig(fieldsYaml.replace("name: kta_intent\n", "name: kta_fit\n"))).toThrow(/Duplicate property "kta_fit"/);
    expect(() =>
      parseFieldConfig(fieldsYaml.replace(/(name: kta_tier[\s\S]*?fieldType: select\n)    options:\n(      - .*\n){4}/, "$1")),
    ).toThrow(/needs options/);
    expect(() => parseFieldConfig(fieldsYaml.replace("version:", "secret_backdoor: true\nversion:"))).toThrow(/invalid/);
  });
});
