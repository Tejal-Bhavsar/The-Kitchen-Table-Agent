/**
 * The smallest database interface the worker needs.
 *
 * PGlite (tests and local runs) and Neon's Postgres client (production,
 * connected later) both fit it, so the ingest code never cares which one it
 * talks to. Every query uses $1-style parameters; nothing is concatenated.
 */
export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
