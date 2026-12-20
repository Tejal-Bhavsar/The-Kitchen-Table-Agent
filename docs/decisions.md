# Decision log

Every decision, why we made it, what we gave up, what we rejected, and how to explain it in an interview. New decisions go at the end with the next number, using the template at the bottom. A shareable copy with the architecture diagram lives in the Claude doc "Kitchen Table Agent: Decision Log".

**Where each decision tends to come up:** Lindsey (problem shaping, priorities) · Jonathan (technical depth) · Sean and Ben (pipeline, adoption, how it held up).

---

## D-001 · TypeScript for the whole project
- **Why:** the MCP TypeScript SDK is mature, Next.js runs the calculator and the endpoints in one language, and Zod gives shared types for webhooks, facts and scores.
- **Trade-off:** Python is stronger for data work. Revisit for the signal engine.
- **Rejected:** Python with FastAPI; a mix of both languages.
- **Say it:** "One language end to end meant one set of types from the webhook to the database, so a schema change is checked everywhere at once."

## D-002 · Inbound agent plus lead scoring first, signal engine later
- **Why:** covers four backlog items (lead scoring, website tool, hand-raiser outreach, after-hours agent upgrade), can be demoed live, fits the time before interviews.
- **Trade-off:** captures demand rather than creating it. A roadmap slide shows signal-found accounts reusing the same scoring and agent.
- **Rejected:** a four-module GTM platform (too deep for now); a standalone signal engine (needs licensed data and weeks of tuning).
- **Say it:** "Your backlog had three items that were really one problem: slow response to people who raise their hand. I built for that first, and designed it so a signal engine plugs into the same scoring later."

## D-003 · The model extracts facts; rules compute the score
- **Why:** explainable, consistent (same facts, same score), testable, free to run, editable by RevOps.
- **Trade-off:** less nuance than free model judgement. Every fact carries a source and "unknown" is allowed.
- **Rejected:** asking the model for a 0–100 score.
- **Say it:** "Models are good at reading and bad at being consistent with numbers. So the model finds facts with evidence, and plain rules do the maths. A rep can see exactly why a lead is Tier A."

## D-004 · Two scores: fit and intent
- **Why:** a strong-fit company that is browsing needs different handling from an average-fit company ready to start. Standard B2B practice.
- **Trade-off:** two numbers to explain. The tier combines them for routing.
- **Rejected:** one blended score.
- **Say it:** "Fit is who they are, intent is what they're doing. A six-crew fence company just browsing and a two-crew company asking to start next week need different follow-up."

## D-005 · Scoring rules live in a YAML file
- **Why:** the Revenue Operations Manager changes weights and tiers without a code change ("you build, Revenue Operations runs").
- **Trade-off:** config needs validation; checked against a schema on load and in CI.
- **Rejected:** rules in TypeScript; rules in HubSpot properties.
- **Say it:** "Dylan can change what a good lead looks like without waiting for me. The file is validated, so a typo fails loudly instead of quietly breaking scoring."

## D-006 · HubSpot is the system of record; Postgres keeps the agent's working detail
- **Why:** sales lives in HubSpot. Postgres stores what HubSpot is not built for: every fact, action, approval and token cost.
- **Trade-off:** two stores. HubSpot gets summary fields only; Postgres links by HubSpot record id.
- **Rejected:** HubSpot only (no audit trail); Postgres only (sales would not see it).
- **Say it:** "Reps never leave HubSpot. But when someone asks why the agent did something, Postgres has the full trail: facts, reasoning, approval and cost."

## D-007 · Webhooks: verify, answer fast, queue, deduplicate
- **Why:** HubSpot retries slow responses and model calls take seconds. Durable queued steps mean no lead is lost or handled twice.
- **Trade-off:** one more service (Inngest).
- **Rejected:** work inside the webhook request; a home-made queue.
- **Say it:** "Webhooks get retried, so you must assume duplicates. I verify the signature, answer in milliseconds, queue the work and skip any event I've already seen. A contractor never gets two emails."

## D-008 · The agent reaches HubSpot only through our MCP server
- **Why:** one place defines what the agent may read and write, with a field allowlist. Reps can reuse the same server from Claude.
- **Trade-off:** an extra layer over direct API calls.
- **Rejected:** direct API calls from agent code.
- **Say it:** "The MCP server is the agent's only door into HubSpot, with a list of fields it may touch. And because it's MCP, any rep could plug the same server into Claude. That's the shared infrastructure the role describes."

## D-009 · Email first; SMS later
- **Why:** texting brings consent and quiet-hours rules that need legal review.
- **Trade-off:** email is seen more slowly. SMS is designed in as a second channel.
- **Rejected:** SMS from day one.
- **Say it:** "Texting at 9pm has real consent and timing rules, so I'd want your legal team's view first. Email proves the flow with less risk, and SMS slots in as a second channel."

## D-010 · Human approval mode is on by default
- **Why:** a person approves early messages until evals and results earn more freedom. Each rep edit becomes test data.
- **Trade-off:** slower replies while on. Per-tier setting, so Tier A can go automatic first.
- **Rejected:** fully automatic sending from launch.
- **Say it:** "The agent earns autonomy. A rep approves messages first, every edit they make becomes an eval case, and we switch tiers to automatic only when the numbers say it's safe."

## D-011 · Two model sizes
- **Why:** Claude Haiku extracts facts and classifies; Claude Sonnet writes replies. Keeps cost per lead low.
- **Trade-off:** two prompts to test, both in the same eval suite.
- **Rejected:** one large model for everything.
- **Say it:** "Reading a website for facts doesn't need the biggest model, writing a good reply does. Splitting them keeps cost per lead to cents, and I track it per lead."

## D-012 · Hosting on Vercel with Neon Postgres
- **Why:** fast deploys, free tiers cover the demo, preview deployments help review.
- **Trade-off:** serverless time limits; long work runs in queued steps.
- **Rejected:** a single always-on server.
- **Say it:** "Serverless is fine because nothing slow runs inside a request: the queue does the long work."

## D-013 · One repository with pnpm workspaces
- **Why:** web app, worker and MCP server share schemas and the scoring engine; one pull request checks a schema change everywhere.
- **Trade-off:** a little more setup. Kept to two apps and two packages.
- **Rejected:** separate repositories (schemas drift); one flat app (scoring tangled with web code).
- **Say it:** "The scoring engine is a package with no network access, so the web app, the worker and the MCP server all use the same tested logic."

## D-014 · Validate twice: Zod in code, constraints in the database
- **Why:** Zod stops bad data at the edge (webhooks, model output, YAML). Database checks stop anything that slips past, such as a known fact without a source.
- **Trade-off:** some rules written twice; tests cover both layers.
- **Rejected:** trusting the code alone.
- **Say it:** "Model output is untrusted input. It's validated when it arrives, and the database refuses a fact without evidence even if a bug lets one through."

## D-015 · Plain SQL migrations, tested on an in-memory Postgres
- **Why:** readable by anyone. PGlite runs real Postgres in the test suite, so every migration is proven to apply.
- **Trade-off:** no generated query types; results parsed with Zod.
- **Rejected:** Drizzle or Prisma for now; can be added later without changing tables.
- **Say it:** "Every migration runs against real Postgres in CI, so a broken schema change never reaches the database."

## D-016 · Facts are known-with-source or unknown-with-reason
- **Why:** a known fact without evidence is rejected by schema and database. The model always has an honest way to say it does not know.
- **Trade-off:** more unknowns early. The score lists them so reps know what to ask.
- **Rejected:** optional empty fields (cannot tell "not found" from "not looked for").
- **Say it:** "The most common way an AI goes wrong is guessing. I gave it an honest 'unknown' option and made guessing impossible to store. Unknowns become questions for the rep's call."

## D-017 · The scoring file fails loudly
- **Why:** a wrong fact name, duplicate rule id or missing catch-all tier stops the worker and fails CI instead of scoring every lead zero.
- **Trade-off:** a bad edit blocks deploys until fixed. Intended.
- **Rejected:** skipping invalid rules with a warning.
- **Say it:** "A silent failure in scoring would mean good leads quietly ignored. I'd rather a typo block a deploy."

## D-018 · Development continues in Claude Code on the Mac; repository is private
- **Why:** local git and GitHub sign-in, faster edit-and-run loops. Private until it is shared with Builder Prime. Repository: https://github.com/Tejal-Bhavsar/The-Kitchen-Table-Agent
- **Trade-off:** the cloud workspace history (2 commits) is not carried over; the first local commit covers steps 1–2.
- **Rejected:** pushing from the cloud workspace (GitHub not connected there).
- **Say it:** "I built it with Claude Code day to day, which is how your team works, and kept the decisions in the repo so the why travels with the code."

## D-019 · Four layers of guardrails before any message is sent
- **Why:** inputs, actions, outputs and operations each fail differently, so each gets its own check (see `docs/safety.md`). Product claims may only come from `config/product-facts.yaml`.
- **Trade-off:** more code paths and some blocked messages that were actually fine. Blocked messages go to a human, not to the bin.
- **Rejected:** one "be careful" instruction in the prompt.
- **Say it:** "Prompts aren't guardrails. Inputs are treated as untrusted, the agent can only use the tools it needs, every reply passes a claims check against an approved facts file, and anything risky goes to a human."

## D-020 · Six eval suites, with merge-blocking pass bars
- **Why:** scoring, extraction, replies, conversations, red team and regressions each need different tests. Safety must pass at 100%; quality at 85–90%. Code checks first, a model judge only for tone, and the judge is checked against 20 hand-labelled examples.
- **Trade-off:** model evals cost money and time, so they run only on pull requests that change prompts, rules or product facts, with a cost cap.
- **Rejected:** spot-checking outputs by eye; trusting a model judge without calibration.
- **Say it:** "I treat the agent like software. Six eval suites run in CI, safety has to be perfect or the merge is blocked, and every real bug becomes a permanent test."

## D-021 · One branch and one pull request per step, merged only when CI is green
- **Why:** shows production habits the job asks for (version control, code review), keeps history readable step by step, and each merge is a working checkpoint.
- **Trade-off:** slower than committing straight to main. Worth it for a portfolio project people will read.
- **Rejected:** committing directly to main.
- **Say it:** "Every step went through a pull request with a review checklist and green CI, so the history reads like the build plan."

## D-022 · An unknown fact never matches a rule, not even a disqualify rule
- **Why:** `outside_us` uses `not_in`, so an unknown country would otherwise disqualify every lead we could not research. Unknown means "ask", not "no". The fact is listed in `unknownFacts` for the rep.
- **Trade-off:** a few leads that really are outside the US reach tier B or C until someone checks. A rep sees the open question on the score.
- **Rejected:** treating unknown as a failed match for `not_in` (silently drops good leads); a separate "unknown" outcome per rule (more to explain, same result).
- **Say it:** "If the agent can't find a fact, that's a question for the call, not a reason to throw the lead away. Unknown never earns points, and it never costs a lead either."

## D-023 · A disqualified lead still gets fit and intent worked out
- **Why:** the tier is `no_fit`, but the numbers stay visible. If a disqualify rule fired on a wrong fact (say a contractor misread as a homeowner), a rep sees fit 85 next to `no_fit` and knows to look.
- **Trade-off:** dashboards must filter on tier, not on fit alone. Disqualify reasons come first in the reasons list so the cause is obvious.
- **Rejected:** zeroing fit and intent on disqualification (hides mistakes).
- **Say it:** "Disqualifying a lead is the costliest mistake the scorer can make, so I keep the evidence: the tier says no, the numbers say whether that looks right."

## D-024 · Metrics carry a source, like facts
- **Why:** every score reason must show evidence. In step 2 `calculatorMonthlyLossUsd` was a bare number, so the "big calculated loss" reason had nothing to point at. It is now `{ value, source }`, and the source names the calculator assumptions version.
- **Trade-off:** a small change to a step-2 schema; nothing else used it yet.
- **Rejected:** borrowing the source of the `calculator_completed` signal (true today, wrong as soon as a metric comes from somewhere else).
- **Say it:** "Every line of a score points at its evidence, including the numbers we calculate ourselves. A rep can trace the $9,600 back to the calculator and the assumptions it used."

## D-025 · Calculator assumptions live in `config/calculator.yaml`, labelled as assumptions
- **Why:** the loss from slow follow-up depends on how much close rate each response speed keeps. Those are assumptions, not researched facts, so they sit in a validated file with a required `basis` line, not hidden in code. The file is checked like `scoring.yaml`: every speed present, 5 minutes is the 1.0 baseline, slower never keeps more, and a cap on the implied close rate.
- **Trade-off:** placeholder numbers until cited research replaces them. The page must show the figures as estimates (step 8).
- **Rejected:** constants in code (look like facts, need a deploy to change); citing response-time statistics we have not verified (breaks the no-invented-claims rule).
- **Say it:** "The calculator is a sales tool, so its numbers are claims. I kept the assumptions in one file Marketing can see and change, and the result always records which version produced it."

## D-026 · Low-confidence facts still score, for now
- **Why:** `scoring.yaml` has no confidence threshold yet, and we will not know how reliable extracted facts are until the extraction evals run in step 6. Picking a cut-off now would be a guess.
- **Trade-off:** a shaky fact can earn points. Every fact keeps its confidence and source, so a rep can check, and step 6 decides the threshold from eval data.
- **Rejected:** a hard-coded cut-off such as 0.7 (a number with no evidence behind it).
- **Say it:** "I didn't invent a confidence threshold. I measured extraction accuracy first, then set the cut-off from the data."

---

## Template for new decisions

```markdown
## D-0XX · Short title of the decision
- **Why:** the reason, in one or two sentences.
- **Trade-off:** what we gave up, and how we soften it.
- **Rejected:** the alternatives we considered.
- **Say it:** one or two sentences to say in an interview.
```

## Open questions
- [ ] What does Builder Prime's current after-hours agent handle today? (Ask Larry.)
- [ ] Which backlog item do Lindsey and Jonathan most want first? (Ask Larry.)
- [ ] Can HubSpot's API book a meeting, or is a separate scheduler such as Cal.com needed? Verify in step 5.
- [ ] Which email service sends replies (for example Resend)? Decide in step 7.
- [ ] How are leads routed to reps today: by trade, by region, or round robin?

## Changelog
| Date | Change |
| --- | --- |
| 2026-12-19 | Step 3 done: `scoreLead` scoring engine, calculator maths with `config/calculator.yaml`, eval suite 1 (13 cases in `evals/scoring/cases.yaml`), 44 new tests; D-022 to D-026 |
| 2026-12-19 | Added context, plan and safety docs; interview lines on every decision; D-019 to D-021 (guardrails, evals, branch-per-step workflow) |
| 2026-12-19 | Moved to Claude Code on the Mac; private repo Tejal-Bhavsar/The-Kitchen-Table-Agent (D-018); CLAUDE.md added |
| 2026-12-19 | Step 2 done: schemas, scoring.yaml (4 disqualify, 10 fit, 9 intent rules), 7-table migration, 17 tests, CI; D-014 to D-017 |
| 2026-12-19 | Step 1 done: decision log D-001 to D-013, architecture, skeleton, README, env template, what-broke log |
