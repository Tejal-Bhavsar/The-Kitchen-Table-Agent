# Kitchen Table Agent

Answers, scores and books every contractor who asks Builder Prime for help, within 60 seconds, day or night.

> **Interview concept.** Built for Builder Prime's AI GTM Engineer role. It uses fake contractor data and a HubSpot developer test account. It is not a Builder Prime product.

## The problem

Contractors fill in forms in the evening, when the sales team is offline. Slow replies lose demos, and reps start calls with no context.

## How it works

1. A contractor uses the **job profit calculator** on the website and asks for a walkthrough.
2. **HubSpot** creates the contact and sends a webhook.
3. **Webhook ingest** verifies the signature, replies fast, drops duplicates and queues the work.
4. **Fact extraction** (Claude Haiku) reads the form and the company website and returns facts, each with its source. "Unknown" is allowed; guessing is not.
5. **Scoring rules** (YAML) turn facts into a **fit score** and an **intent score**, then a **tier**.
6. **Reply and booking** (Claude Sonnet) acts by tier, inside guardrails, with human approval mode on by default.
7. The **HubSpot MCP server** is the only way the agent touches HubSpot: allowlisted reads and writes, plus booking.
8. **HubSpot** ends up with the meeting, scores, reasons, source and response time. A **Postgres audit store** keeps every fact, action, approval and token cost, and feeds the **ops dashboard**.

| Tier | What happens |
| --- | --- |
| A | Fast personal reply, booking with the right rep, instant rep alert |
| B | Helpful reply, answers questions, offers a time |
| C | Useful nurture email, no rep time yet |
| No fit | Polite reply (for example a homeowner), no sales follow-up |

## Repository layout

| Path | What lives there |
| --- | --- |
| `apps/web` | Next.js: profit calculator, webhook endpoint, approval inbox, dashboard |
| `apps/worker` | Queued workflows: extract, score, reply, book |
| `packages/core` | Shared Zod schemas and the scoring engine (no model calls) |
| `packages/mcp-hubspot` | MCP server wrapping HubSpot with an allowlist |
| `config` | `scoring.yaml` and routing rules, editable by Revenue Operations |
| `evals` | Test leads and conversations with expected outcomes |
| `db` | Postgres migrations and their tests |
| `docs` | Architecture notes and the "what broke" log |

## Documentation

| Doc | What it covers |
| --- | --- |
| [docs/context.md](docs/context.md) | Why this exists: Builder Prime, the role, the two kinds of leads |
| [docs/plan.md](docs/plan.md) | The 11 build steps and what "done" means |
| [docs/safety.md](docs/safety.md) | Risks, four guardrail layers, six eval suites |
| [docs/decisions.md](docs/decisions.md) | Every decision with reasons, trade-offs and rejected options |
| [docs/what-broke.md](docs/what-broke.md) | Real failures and how they were fixed |

## Decisions

Key ones from the decision log:

- **D-003:** the model extracts facts; rules compute the score. Explainable, consistent, testable, cheap.
- **D-007:** webhooks are verified, answered fast, queued and deduplicated.
- **D-008:** the agent reaches HubSpot only through our MCP server.
- **D-010:** human approval mode is on by default.
- **D-019:** four layers of guardrails before any message is sent.
- **D-020:** six eval suites; safety must pass at 100% or the merge is blocked.

## Getting started

```bash
pnpm install
cp .env.example .env   # fill in keys
pnpm test
```

## Status

Step 2 of 11 done: schemas, scoring rules file and database schema, with 17 passing tests. See the build steps in the decision log.
