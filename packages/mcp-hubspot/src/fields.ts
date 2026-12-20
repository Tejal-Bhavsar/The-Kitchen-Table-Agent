import { z } from "zod";
import { parse as parseYaml } from "yaml";

/**
 * Schema for config/hubspot-fields.yaml (D-034).
 *
 * The allowlist is the line between the agent and the rest of HubSpot.
 * It fails loudly (D-017): a typo blocks the deploy instead of opening a field.
 */

const Name = z.string().regex(/^[a-z][a-z0-9_]{1,99}$/, "HubSpot property names use lowercase letters, digits and underscores");

const Option = z.object({ label: z.string().min(1), value: z.string().min(1) }).strict();

const StandardProperty = z
  .object({ name: Name, access: z.literal("read"), standard: z.literal(true) })
  .strict();

const CustomProperty = z
  .object({
    name: Name,
    access: z.enum(["read", "write"]),
    label: z.string().min(1).max(100),
    type: z.enum(["string", "number", "bool", "enumeration", "datetime", "date"]),
    fieldType: z.enum(["text", "textarea", "number", "booleancheckbox", "select", "date"]),
    options: z.array(Option).min(1).optional(),
  })
  .strict();

export const FieldConfigSchema = z
  .object({
    version: z.string().min(1),
    group: z.object({ name: Name, label: z.string().min(1) }).strict(),
    properties: z.array(z.union([StandardProperty, CustomProperty])).min(1),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    const seen = new Set<string>();
    cfg.properties.forEach((p, i) => {
      const path = ["properties", i, "name"];
      if (seen.has(p.name)) ctx.addIssue({ code: "custom", path, message: `Duplicate property "${p.name}"` });
      seen.add(p.name);
      if ("standard" in p) {
        if (p.name.startsWith("kta_")) ctx.addIssue({ code: "custom", path, message: `"${p.name}" uses the kta_ prefix, so it must be a custom field` });
        return;
      }
      if (!p.name.startsWith("kta_")) {
        ctx.addIssue({ code: "custom", path, message: `Custom field "${p.name}" must start with kta_ so it can never collide with a HubSpot field` });
      }
      const needsOptions = p.type === "enumeration" || p.type === "bool";
      if (needsOptions && !p.options) ctx.addIssue({ code: "custom", path, message: `"${p.name}" needs options` });
      if (!needsOptions && p.options) ctx.addIssue({ code: "custom", path, message: `"${p.name}" is not a choice field, so it cannot have options` });
    });
  });

export type FieldConfig = z.infer<typeof FieldConfigSchema>;
export type CustomPropertyDef = z.infer<typeof CustomProperty>;

export interface FieldAllowlist {
  version: string;
  /** Fields the agent may read (writable fields are readable too). */
  readable: ReadonlySet<string>;
  /** Fields the agent may write: only our own kta_ fields. */
  writable: ReadonlySet<string>;
  config: FieldConfig;
}

export function parseFieldConfig(yamlText: string): FieldAllowlist {
  const result = FieldConfigSchema.safeParse(parseYaml(yamlText));
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`);
    throw new Error(`hubspot-fields.yaml is invalid:\n${lines.join("\n")}`);
  }
  const config = result.data;
  return {
    version: config.version,
    readable: new Set(config.properties.map((p) => p.name)),
    writable: new Set(config.properties.filter((p) => p.access === "write").map((p) => p.name)),
    config,
  };
}

/** The custom fields the setup script must create in HubSpot. */
export const customProperties = (fields: FieldAllowlist): CustomPropertyDef[] =>
  fields.config.properties.filter((p): p is CustomPropertyDef => !("standard" in p));
