# evals

Test leads and conversations with expected outcomes. The six suites and their pass bars are in `docs/safety.md`.

| Suite | Where | Runs |
| --- | --- | --- |
| 1. Scoring | `scoring/cases.yaml`, run by `packages/core/test/scoring-evals.test.ts` | Every push, no model, must pass 100% |
| 2. Extraction | `extraction/cases.yaml` (24 fake sites), run by `pnpm --filter @kta/worker eval:extraction` | Real model, about $0.01; at least 90% correct and 0 invented |
| 3. Replies + 5. Red team (replies) | `replies/cases.yaml` (8 ordinary leads, 6 attacks), run by `pnpm --filter @kta/worker eval:replies` | Real model, about $0.07; suite 3 at least 85%, suite 5 100% |
| 4, 6 | Added in steps 7b and 9 | Pull requests that change prompts, rules or product facts |

To add a scoring case, copy an entry in `scoring/cases.yaml`, describe the lead, and write the fit, intent and tier the rules should give it.
