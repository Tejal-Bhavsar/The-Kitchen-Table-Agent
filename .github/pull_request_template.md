## What this changes

<!-- One or two sentences. Which step from docs/plan.md? -->

## Why

<!-- Link the decisions: D-0XX -->

## Checklist

- [ ] `pnpm typecheck` and `pnpm test` pass locally
- [ ] New behaviour has tests
- [ ] Safety checks for this step (docs/plan.md, safety column) are in place
- [ ] Eval suites touched by this change pass their bars (docs/safety.md)
- [ ] New decisions recorded in docs/decisions.md, each with a "Say it" line
- [ ] Real failures logged in docs/what-broke.md and turned into tests
- [ ] No secrets, no `.env`, no real customer data
- [ ] Untrusted text (forms, websites, emails) is treated as data, never instructions
