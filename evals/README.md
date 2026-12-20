# evals

Test leads and conversations with expected outcomes. The six suites and their pass bars are in `docs/safety.md`.

| Suite | Where | Runs |
| --- | --- | --- |
| 1. Scoring | `scoring/cases.yaml`, run by `packages/core/test/scoring-evals.test.ts` | Every push, no model, must pass 100% |
| 2–6 | Added in steps 6, 7 and 9 | Pull requests that change prompts, rules or product facts |

To add a scoring case, copy an entry in `scoring/cases.yaml`, describe the lead, and write the fit, intent and tier the rules should give it.
