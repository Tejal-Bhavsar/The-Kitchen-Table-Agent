# Build plan

Four phases, built inside out: the brain first (no outside services), then the plumbing, then the AI, then what people see. Every step ships with tests, safety checks, decision records and a green CI run on GitHub. One full lead works end to end at the end of step 7; everything after that deepens and polishes.

| Phase | Steps |
| --- | --- |
| A. Brain | 3 Scoring engine |
| B. Plumbing | 4 Webhooks and queue · 5 HubSpot MCP server |
| C. AI | 6 Fact extraction · 7 Reply and booking (first full lead) |
| D. Front and proof | 8 Profit calculator · 9 Red team and hardening · 10 Dashboard · 11 Demo package |

## Steps

| Step | What we build | Done when | Safety built in | Days |
| --- | --- | --- | --- | --- |
| 1 ✅ | Foundation | Skeleton, README, decision log | Env template with kill switch, approval mode, budget | — |
| 2 ✅ | Data model and config | Schemas, scoring.yaml, 7-table migration, 17 tests | Known facts need sources; YAML fails loudly | — |
| 3 ✅ | Scoring engine + calculator math | Mike scores A, homeowner no_fit, every rule tested | Eval suite 1; deterministic output | 1 |
| 4 ✅ | Webhooks and queue | A fake HubSpot event creates one lead row even if sent twice | Signature check, dedupe, input validation, dead-letter queue | 2 |
| 5 ✅ | HubSpot MCP server | Claude reads a test contact and writes a score; other fields blocked | Field allowlist, scoped permissions, every call logged | 1.5 |
| 6 ✅ | Fact extraction (Haiku) | ≥90% correct on 20+ companies, 0 invented facts | Safe fetching (SSRF blocked), untrusted-text wrapping, eval suite 2 | 2 |
| 7 ✅ | Reply and booking (Sonnet) | Test submission ends with an approved reply and a booked meeting | Claims check, handoff rules, message limits, approval inbox, suites 3–5 | 3 |
| 8 ✅ | Profit calculator | A real form fill goes end to end | Consent checkbox, form spam protection, input limits | 1.5 |
| 9 ✅ | Red team and hardening | Full red-team suite at 100%; cost and kill-switch tests pass | Attack our own system, fix what breaks, write it up | 1 |
| 10 ✅ | Dashboard | Real numbers from test runs | Shows eval pass rates, blocked messages, cost | 1 |
| 11 ✅ | Demo package | 3-minute live demo, README, video, signal-engine slide | Live "try to trick the agent" moment | 1.5 |

About 15 working days. If time runs short, the minimum strong demo is steps 3 to 7 plus a short red-team run.

## Accounts, only when needed

| Step | Account | Cost |
| --- | --- | --- |
| 4 | Neon (Postgres), Inngest, Vercel | Free tiers |
| 4–5 | HubSpot developer test account | Free |
| 6 | Anthropic API key | A few dollars for the project |
| 7 | Resend (email) | Free tier |

## Risks and fallbacks

| Risk | Fallback |
| --- | --- |
| HubSpot API cannot book meetings directly | Checked in step 5: it can, through meeting links (D-039). Cal.com no longer needed |
| Contractor websites block automated reading | Facts come back unknown; the agent asks the contractor |
| Email deliverability | Demo sends only to our own test inboxes |
