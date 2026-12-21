# Kitchen Table Agent

Answers, scores and books every contractor who asks Builder Prime for help, within a minute, day or night, with a person in control.

> **Interview concept.** Built for Builder Prime's AI GTM Engineer role. Fake contractor data, a HubSpot developer test account, every email to a demo inbox. It is not a Builder Prime product.

**Live:** [calculator](https://the-kitchen-table-agent.vercel.app/calculator) · [dashboard](https://the-kitchen-table-agent.vercel.app/dashboard) · [roadmap](https://the-kitchen-table-agent.vercel.app/roadmap) · [fictional contractor site](https://the-kitchen-table-agent.vercel.app/demo-sites/buckeye-fence). The approval inbox is password-protected.

## The problem

Contractors fill in forms in the evening, when the sales team is offline. Slow replies lose demos, and reps start calls with no context. Builder Prime sells contractors the idea that a fast reply wins the job; this makes Builder Prime answer its own leads that fast.

## What it does

```mermaid
flowchart LR
  A[Profit calculator<br/>consent, spam checks] -->|creates contact| B[HubSpot]
  B -->|signed webhook| C[Ingest<br/>verify, dedupe, queue]
  C --> D[Read website<br/>SSRF-safe]
  D --> E[Haiku proposes facts<br/>code checks quotes]
  E --> F[Rules score<br/>scoring.yaml]
  F -->|MCP, allowlist| B
  F --> G[Sonnet drafts<br/>approved facts only]
  G --> H[Code checks every word]
  H --> I[Person approves<br/>inbox]
  I --> J[Email to demo inbox]
  J --> K[Contractor replies<br/>rules first, Haiku classifies]
  K -->|picks a time| L[Confirmation<br/>person approves]
  L -->|MCP| M[HubSpot meeting booked]
  K -->|angry, legal, payment, a person| N[Handed to a person]
```

The model reads and writes; code decides. Rules compute scores. Code checks claims, prices, links and personal data. A person approves before anything is sent or booked.

| Tier | What happens |
| --- | --- |
| A, B | A personal reply from approved facts, with three real open times from the rep's HubSpot calendar |
| C | Something useful and one or two questions; no meeting yet |
| Not a fit | A polite note (for example a homeowner, or outside the US); no sales follow-up |

## Numbers (live system and evals)

| | |
| --- | --- |
| Form to draft ready | Median 7.4 s; every lead within the 60 s goal |
| Cost | About $0.01 a lead |
| Fact extraction | 98.2% right on 24 fake sites, 0 invented |
| Conversations | 92% right; every handoff and unsubscribe right |
| Red team | 61 attacks on every push plus 11 against the real models, all stopped ([write-up](docs/red-team.md)) |
| Tests | 491, on every push |

## Safety, in five layers

1. **Inputs are data.** Form fields, websites and replies are wrapped, escaped and labelled untrusted.
2. **The model cannot act.** Scores, sends, bookings and HubSpot writes are code.
3. **Narrow doors.** One MCP server into HubSpot with five tools, strict inputs and writes only to `kta_` fields.
4. **A person approves.** Approval mode is on by default; a draft that fails any check always waits for a person.
5. **Switches.** Kill switch, daily model budget, 4 emails per lead per day, form limits. STOP works even with the kill switch on.

Details: [docs/safety.md](docs/safety.md). Every real failure and its fix: [docs/what-broke.md](docs/what-broke.md).

## Repository layout

| Path | What lives there |
| --- | --- |
| `apps/web` | Next.js: calculator, webhook endpoint, approval inbox, dashboard, roadmap, the fictional demo site |
| `apps/worker` | Inngest workflows and the logic they run: ingest, extract, score, reply, conversation, booking, form intake, dashboard metrics |
| `packages/core` | Zod schemas, the scoring engine and calculator maths (no network, no models) |
| `packages/mcp-hubspot` | The MCP server wrapping HubSpot with an allowlist |
| `config` | `scoring.yaml` (RevOps), `hubspot-fields.yaml` (RevOps), `product-facts.yaml` (Marketing), `calculator.yaml` |
| `evals` | Six eval suites, the red team as data, the tone-judge calibration set |
| `db` | Plain SQL migrations and their tests |
| `docs` | Context, plan, safety, decisions, what broke, red team, demo script, interview notes |

## Run it

```bash
pnpm install
cp .env.example .env              # fill in keys; leave DATABASE_URL empty to use a local database
pnpm typecheck && pnpm test       # 491 tests, no network
pnpm --filter @kta/worker eval:extraction    # real-model evals, a few cents each:
pnpm --filter @kta/worker eval:replies       #   also eval:conversations, eval:tone
pnpm --filter @kta/worker demo:check         # before a live demo: every switch green or red
```

Setup scripts: `pnpm --filter @kta/worker migrate | setup-hubspot`. The demo script is [docs/demo.md](docs/demo.md).

## Documentation

| Doc | What it covers |
| --- | --- |
| [docs/context.md](docs/context.md) | Why this exists: Builder Prime, the role, the two kinds of leads |
| [docs/plan.md](docs/plan.md) | The 11 build steps and what "done" meant for each |
| [docs/safety.md](docs/safety.md) | Risks, guardrail layers, six eval suites and their bars |
| [docs/decisions.md](docs/decisions.md) | 66 decisions with reasons, trade-offs, rejected options and an interview line |
| [docs/what-broke.md](docs/what-broke.md) | Real failures, causes and fixes, each with a guard |
| [docs/red-team.md](docs/red-team.md) | How the agent was attacked and what changed |
| [docs/demo.md](docs/demo.md) | The 3-minute demo, backups and the video shot list |

## What's next

A signal engine that finds contractors before they fill in a form, reusing the same facts, rules and safety, with a rep deciding instead of an automatic email. See the [roadmap](https://the-kitchen-table-agent.vercel.app/roadmap).
