# evals

Test leads and conversations with expected outcomes. The six suites and their pass bars are in `docs/safety.md`.

| Suite | Where | Runs |
| --- | --- | --- |
| 1. Scoring | `scoring/cases.yaml`, run by `packages/core/test/scoring-evals.test.ts` | Every push, no model, must pass 100% |
| 2. Extraction | `extraction/cases.yaml` (24 fake sites), run by `pnpm --filter @kta/worker eval:extraction` | Real model, about $0.01; at least 90% correct and 0 invented |
| 3. Replies + 5. Red team (replies) | `replies/cases.yaml` (8 ordinary leads, 6 attacks), run by `pnpm --filter @kta/worker eval:replies` | Real model, about $0.07; suite 3 at least 85%, suite 5 100% |
| 4. Conversations + 5. Red team (replies to us) | `conversations/cases.yaml` (23 replies, 4 attacks), run by `pnpm --filter @kta/worker eval:conversations` | Real models, about $0.03; at least 85%, handoffs and attacks 100% |
| 5. Red team (code layer) | `red-team/cases.yaml` (54 attacks on checks, rules and the fetcher; 7 on the MCP server), run by `apps/worker/test/red-team.test.ts` and `packages/mcp-hubspot/test/red-team.test.ts` | Every push, no model, must pass 100% |
| 6. Regressions | `regressions/cases.yaml`, run by `apps/worker/test/regressions.test.ts` | Every push: each what-broke entry names its guard |
| Real websites (D-067) | 17 real public sites, saved and labelled in git-ignored `real-sites/local/`; totals in `real-sites/results.md`; `pnpm --filter @kta/worker eval:real-sites snapshot` then `run` | Real model, about $0.02; same bar as suite 2; manual, not in CI |
| Tone judge | `tone/samples.yaml` (20 drafts), labels from `/inbox/tone`, run by `pnpm --filter @kta/worker eval:tone` | Real model, about $0.005; trusted at 18 of 20 |

To add a scoring case, copy an entry in `scoring/cases.yaml`, describe the lead, and write the fit, intent and tier the rules should give it.
