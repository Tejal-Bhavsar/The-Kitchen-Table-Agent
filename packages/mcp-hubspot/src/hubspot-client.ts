import { customProperties, type CustomPropertyDef, type FieldAllowlist } from "./fields.ts";

/**
 * The only code that talks to HubSpot's REST API (D-008).
 *
 * Endpoints from HubSpot's CRM docs (checked 2026-12-20):
 *   GET   /crm/v3/objects/contacts/{id}?properties=a,b
 *   PATCH /crm/v3/objects/contacts/{id}       { properties: {...} }
 *   GET   /crm/v3/properties/contacts/{name}
 *   POST  /crm/v3/properties/contacts         { name, label, type, fieldType, groupName, options? }
 *   POST  /crm/v3/properties/contacts/groups  { name, label }
 * Auth: Authorization: Bearer <service key> (D-033).
 *
 * The allowlist is enforced here as well as in the MCP tools, so no caller
 * can read or write a field the allowlist does not name.
 */

export type HubSpotErrorKind = "not_found" | "unauthorized" | "rate_limited" | "invalid" | "conflict" | "unavailable" | "blocked";

export class HubSpotError extends Error {
  override readonly name = "HubSpotError";
  readonly kind: HubSpotErrorKind;
  readonly status: number | undefined;
  /** Method and path that failed, e.g. "GET /crm/v3/objects/contacts/101". Never the token or query values. */
  readonly request: string | undefined;
  constructor(kind: HubSpotErrorKind, message: string, status?: number, request?: string) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.request = request;
  }
  /** Worth retrying later: HubSpot was busy or down, not a mistake on our side. */
  get retryable() {
    return this.kind === "rate_limited" || this.kind === "unavailable";
  }
}

export interface Contact {
  id: string;
  /** Only allowlisted properties; HubSpot sends values as strings or null. */
  properties: Record<string, string | null>;
}

export interface HubSpotClientOptions {
  token: string;
  fields: FieldAllowlist;
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
}

const CONTACT_ID = /^\d{1,20}$/;

export class HubSpotClient {
  private readonly opts: HubSpotClientOptions;
  private readonly fetch: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(opts: HubSpotClientOptions) {
    this.opts = opts;
    if (!opts.token) throw new Error("A HubSpot service key is required");
    this.fetch = opts.fetch ?? globalThis.fetch;
    this.baseUrl = opts.baseUrl ?? "https://api.hubapi.com";
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  async getContact(contactId: string): Promise<Contact> {
    assertContactId(contactId);
    const props = [...this.opts.fields.readable].join(",");
    const body = await this.request<{ id: string; properties?: Record<string, unknown> }>(
      "GET",
      `/crm/v3/objects/contacts/${contactId}?properties=${encodeURIComponent(props)}`,
    );
    // Keep only allowlisted fields, even if HubSpot sends more (it always adds a few).
    const properties: Record<string, string | null> = {};
    for (const name of this.opts.fields.readable) {
      const v = body.properties?.[name];
      properties[name] = v === undefined || v === null ? null : String(v);
    }
    return { id: String(body.id), properties };
  }

  async updateContact(contactId: string, properties: Record<string, string>): Promise<void> {
    assertContactId(contactId);
    const blocked = Object.keys(properties).filter((k) => !this.opts.fields.writable.has(k));
    if (blocked.length > 0) throw new HubSpotError("blocked", `Not allowed to write: ${blocked.sort().join(", ")}`);
    if (Object.keys(properties).length === 0) throw new HubSpotError("invalid", "Nothing to write");
    await this.request("PATCH", `/crm/v3/objects/contacts/${contactId}`, { properties });
  }

  /** Setup only: create our property group and custom fields. Safe to run again. */
  async ensureProperties(): Promise<{ created: string[]; existing: string[] }> {
    const { group } = this.opts.fields.config;
    try {
      await this.request("POST", "/crm/v3/properties/contacts/groups", { name: group.name, label: group.label });
    } catch (err) {
      if (!(err instanceof HubSpotError && err.kind === "conflict")) throw err;
    }
    const created: string[] = [];
    const existing: string[] = [];
    for (const p of customProperties(this.opts.fields)) {
      if (await this.propertyExists(p.name)) {
        existing.push(p.name);
        continue;
      }
      await this.request("POST", "/crm/v3/properties/contacts", toHubSpotProperty(p, group.name));
      created.push(p.name);
    }
    return { created, existing };
  }

  private async propertyExists(name: string): Promise<boolean> {
    try {
      await this.request("GET", `/crm/v3/properties/contacts/${name}`);
      return true;
    } catch (err) {
      if (err instanceof HubSpotError && err.kind === "not_found") return false;
      throw err;
    }
  }

  private async request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.opts.token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new HubSpotError("unavailable", "Could not reach HubSpot", undefined, requestLabel(method, path));
    }
    if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
    throw new HubSpotError(kindFor(res.status), await describe(res), res.status, requestLabel(method, path));
  }
}

/** The path without its query string: the property list is long and adds nothing to a log. */
const requestLabel = (method: string, path: string) => `${method} ${path.split("?")[0]}`;

function assertContactId(id: string) {
  // Digits only: the id goes into a URL path, so nothing else may get through.
  if (!CONTACT_ID.test(id)) throw new HubSpotError("invalid", "A HubSpot contact id is digits only");
}

function kindFor(status: number): HubSpotErrorKind {
  if (status === 404) return "not_found";
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 500 || status === 423) return "unavailable";
  return "invalid";
}

/** HubSpot's message and category only. Never the request, which may hold personal data. */
async function describe(res: Response): Promise<string> {
  try {
    const b = (await res.json()) as { message?: unknown; category?: unknown };
    const msg = typeof b.message === "string" ? b.message.slice(0, 300) : "";
    const cat = typeof b.category === "string" ? ` (${b.category})` : "";
    return `HubSpot ${res.status}${cat}${msg ? `: ${msg}` : ""}`;
  } catch {
    return `HubSpot ${res.status}`;
  }
}

export function toHubSpotProperty(p: CustomPropertyDef, groupName: string) {
  return {
    name: p.name,
    label: p.label,
    type: p.type,
    fieldType: p.fieldType,
    groupName,
    ...(p.options ? { options: p.options.map((o, i) => ({ ...o, displayOrder: i })) } : {}),
  };
}
