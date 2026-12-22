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

## D-027 · Build step 4 locally first, with a stand-in for reading HubSpot contacts
- **Why:** everything in step 4 can be proven without accounts: PGlite stands in for Neon, the Inngest dev server for Inngest Cloud, and fake signed requests for HubSpot. A HubSpot webhook only says "contact 101 was created"; reading the form answers needs HubSpot access, which must go through the MCP server (D-008, step 5). A `ContactReader` interface is the seam: tests pass a fake, step 5 plugs in the real reader.
- **Trade-off:** no real HubSpot event yet. Until step 5, queued events fail with a retryable error and are never lost.
- **Rejected:** calling HubSpot's API directly from the worker (breaks D-008); connecting all four accounts first (slower, costs setup time before anything is proven).
- **Say it:** "I proved the plumbing on my laptop first: signatures, duplicates, retries, dead letters. Real accounts only came in once the behaviour was tested."

## D-028 · Dedupe HubSpot events on portal, subscription and event id together
- **Why:** HubSpot's docs say `eventId` "is not guaranteed to be unique". Deduping on it alone could silently drop a real event. A retry keeps all three values, so it is still recognised.
- **Trade-off:** if HubSpot ever reused all three for different events we would merge them; the unique contact id on leads still protects the lead table.
- **Rejected:** `eventId` alone (the docs warn against it); hashing the whole payload (a retry changes `attemptNumber`, so it would look new).
- **Say it:** "The docs say the event id isn't unique, so I didn't trust it alone. The key is account plus subscription plus event id."

## D-029 · Idempotency at three levels, and a stored event is re-queued on retry
- **Why:** the webhook stores each event once (unique key), the queue gets the same id as its idempotency key, and the worker checks the event's status and inserts the lead with `on conflict do nothing` on the unique contact id. If the queue is down, the webhook answers 503 so HubSpot retries; the retry finds the event still "queued" and sends it again. After the last retry the event is marked `dead_letter` for a person to look at.
- **Trade-off:** more checks than strictly needed. The local run proved why: the Inngest dev server ran one event id twice, and the worker still made one lead.
- **Rejected:** relying on the queue's dedupe alone; skipping every duplicate webhook (a lost queue send would never be retried).
- **Say it:** "Every layer assumes the one before it might send twice. When the queue itself ran an event twice in testing, we still got exactly one lead."

## D-030 · No consent, no lead
- **Why:** if the contact did not agree to be contacted, nothing is stored as a lead and the event is marked skipped with the reason. The agent can never message someone who did not opt in.
- **Trade-off:** a rep will not see those contacts in our tools; HubSpot still has them.
- **Rejected:** storing them and filtering later (one missed filter means an unwanted email).
- **Say it:** "Consent is checked before a lead even exists, so there's nothing for the agent to email by mistake."

## D-031 · Workspace packages import with `.ts` file names
- **Why:** packages ship TypeScript source so the web app, worker and tests share one copy without a build step. Next.js could not resolve `./x.js` imports inside them (see what-broke, 2026-12-20). Real `.ts` names work in tsc, Vitest, Node and both Next.js bundlers; `rewriteRelativeImportExtensions` turns them back into `.js` if a package is ever built.
- **Trade-off:** a newer TypeScript feature; needs TypeScript 5.7 or later (we use 7).
- **Rejected:** building every package to `dist` first (a watch process for development and an ordering step in CI); bundler-specific resolve aliases (Turbopack and webpack configure them differently).
- **Say it:** "The build broke in a way no test could see, so I fixed the cause and added the production build to CI."

## D-032 · The webhook endpoint fails closed and says little
- **Why:** with no `HUBSPOT_CLIENT_SECRET` every webhook is refused (503). Bodies over 256 KB are refused before reading; signatures older or newer than 5 minutes are refused, so a captured request cannot be replayed. Errors return a short code only, and logs never include request bodies or field values (personal data).
- **Trade-off:** less detail when debugging a rejected request; the stored event and its status carry what we need.
- **Rejected:** accepting unsigned requests in development (a habit that leaks into production).
- **Say it:** "If the secret is missing, nothing gets in. A bad request learns one word about why, and personal data never reaches the logs."

## D-033 · HubSpot access: a service key for API calls, a developer-platform app for webhooks
- **Why:** HubSpot stopped new legacy private apps on 2026-10-26. Service keys replace them for REST calls, with the same object scopes. They cannot receive webhooks, so a small private, single-account app on HubSpot's developer platform sends `contact.creation` to our endpoint and provides the client secret for signatures. The key has four scopes only: contacts read and write, contact properties read and write.
- **Trade-off:** two HubSpot credentials instead of one. Each has one job, so a leak of either does less.
- **Rejected:** a public OAuth app (install flow, token refresh, marketplace rules: too much for one account); polling HubSpot for new contacts (slower, wastes rate limit).
- **Say it:** "HubSpot retired private apps in October, so I checked their current docs before setting anything up. A service key reads and writes contacts; a tiny app only sends webhooks."

## D-034 · A field allowlist in `config/hubspot-fields.yaml`; the agent writes only its own `kta_` fields
- **Why:** the MCP server reads only listed fields and writes only fields marked `write`. Writable fields must be custom fields with the `kta_` prefix, so the agent can never change email, owner, lifecycle stage or anything a rep relies on. The check runs in the config loader, in the HubSpot client, and in the tool input schemas. RevOps owns the file; a setup script creates the fields.
- **Trade-off:** every new field is a pull request. Intended: HubSpot data rules belong to RevOps.
- **Rejected:** a blocklist (new HubSpot fields would be open by default); trusting the tools alone (one bug would open everything).
- **Say it:** "The agent can see a short list of fields and change only its own score fields. Dylan owns that list, and the code checks it in three places."

## D-035 · No tool writes a score the caller chose: facts in, rules compute, server writes
- **Why:** `score_and_write_lead` takes facts (each with a source), signals and metrics, runs `scoreLead` with `config/scoring.yaml`, and writes the result. Extra arguments such as `fit` or `tier` are refused. So even Claude Code or a prompt-injected agent cannot set a score; it can only supply evidence, which the rules weigh (D-003).
- **Trade-off:** a rep cannot override a score through the agent. Overrides stay a human action in HubSpot.
- **Rejected:** a generic "update contact fields" tool (lets a model type in a score); separate "score" and "write" tools (a model could edit the score between them).
- **Say it:** "There's no tool that writes a number the model picked. It gives facts with sources, the rules do the maths on the server, and only then is anything written."

## D-036 · Every MCP call is logged; the kill switch stops every tool
- **Why:** each call goes to `mcp_tool_calls` with tool, contact id, outcome (ok, blocked, error), field names and duration. Never field values, so the log holds no personal data. With `AGENT_KILL_SWITCH=on`, every tool refuses before touching HubSpot, and the refusal is logged.
- **Trade-off:** one database write per call. Cheap next to a HubSpot request.
- **Rejected:** logging full requests and responses (personal data in logs); logging only errors (no record of what the agent normally does).
- **Say it:** "Every time the agent touches HubSpot there's a row saying what it touched and whether it was allowed. One switch stops all of it."

## D-037 · MCP SDK v2, Neon's serverless driver, tracked migrations
- **Why:** the MCP TypeScript SDK's v2 (`@modelcontextprotocol/server` and `/client`) has been current since 2026-07; v1 only gets fixes for six months after that. Neon's serverless driver works in Vercel functions; Node 22+ has the WebSocket it needs. Migrations now run through `migrate()`, which records each file in `schema_migrations`, so new migrations apply to an existing database; production migrations run from a laptop or CI, never on a live request. Config files and migrations are traced into the deployment bundle.
- **Trade-off:** v2 is newer, with fewer examples online. Checked against the SDK's own types.
- **Rejected:** MCP SDK v1 (end of support in early 2027); migrating on app start in production (two cold starts could race).
- **Say it:** "I built on the current MCP SDK, not the one that's about to lose support, and I checked its types rather than trusting older examples."

## D-038 · Connect all four accounts in step 5
- **Why:** the developer chose to connect HubSpot, Neon, Inngest and Vercel now, so the real end-to-end path (HubSpot → Vercel → Inngest → Neon → MCP → HubSpot) is proven before the AI steps.
- **Trade-off:** more setup in one step. Each account is checked as it is connected.
- **Rejected:** HubSpot only now, the rest later (the earlier plan; quicker, but the real path would wait).
- **Say it:** "Before adding any AI I had a real webhook going through the real queue into the real database, so step 6 only had to add the model."

## D-039 · Book meetings with HubSpot's scheduler API, not Cal.com
- **Why:** HubSpot's Scheduler API (`/scheduler/v3/meetings/meeting-links/book`) books a time on a rep's meeting link for an external contact and returns the calendar event. Reps already use HubSpot meeting links, so booking stays inside the system of record. Checked in HubSpot's docs on 2026-12-20; built and tested in step 7.
- **Trade-off:** booking needs a rep's meeting link (slug); rescheduling is not in the API. A rep handles reschedules.
- **Rejected:** Cal.com (another account, and meetings would live outside HubSpot).
- **Say it:** "The plan had Cal.com as a fallback in case HubSpot couldn't book. I checked: it can, through meeting links, so meetings land where the reps already work."

## D-040 · The webhook app is read-only and subscribes to one event
- **Why:** the HubSpot developer-platform app (in `hubspot/`) exists only to send webhooks. It asks for `crm.objects.contacts.read` and nothing else, makes no API calls, and subscribes to `contact.creation` only, in the legacy format our endpoint parses. It is built in the developer account and installed into the test account, which is HubSpot's model for test installs.
- **Trade-off:** the newer `object.creation` subscription format is not used yet; switching needs a small parser change.
- **Rejected:** the template's default subscriptions (property changes, deletions, privacy deletions: events we do not handle); write scopes on the app (the agent writes through the MCP server's service key, never through the webhook app).
- **Say it:** "The app that sends webhooks can't change anything in HubSpot. It has one read scope and one subscription."

## D-041 · Read contractor websites through an SSRF-safe fetcher
- **Why:** a "company website" typed into a form can point at our own network or the cloud metadata service. The fetcher allows `https://` on port 443 only, no credentials in the URL, no IP addresses and no internal names. Every address the name resolves to is checked inside the socket's DNS lookup, at connect time, which defeats DNS rebinding. It follows at most three redirects within the same site, reads only HTML or text, up to 300 KB in 5 seconds, and at most three pages (home, about, contact). Hidden elements, scripts and comments are dropped before the model sees anything.
- **Trade-off:** some real sites (HTTP only, odd ports, pages built only by JavaScript) give no facts. They come back unknown, and the agent asks.
- **Rejected:** `fetch()` with a pre-check of the hostname (a time-of-check/time-of-use gap); a headless browser (a far bigger attack surface, slower, costlier).
- **Say it:** "A form field is untrusted input, including the website address. The fetcher checks the actual IP it connects to, so a site can't trick it into reading our internal network."

## D-042 · The model proposes facts; code decides which ones count
- **Why:** Haiku returns, for each fact, a value with a quote and page, or unknown with a reason, through structured outputs checked against a Zod schema. Code then keeps a website fact only if its quote really appears on that page (after normalising case, spacing and curly quotes) and, for crew and location counts, only if the number is in the quote. Calculator answers come from the form and always win. Page text and the company name are wrapped in tags with angle brackets escaped, and the system prompt says the text is data, never instructions.
- **Trade-off:** a correct fact with a slightly misquoted phrase is thrown away (shown as "caught by code" in the eval). We accept a few extra unknowns for zero invented facts. Example: a page that lists "Akron, OH / Canton, OH" does not give a location count of 2, because the number is not in the quote. Values come back as plain strings and are parsed by code, because structured outputs cap the number of nullable fields (what-broke 2026-12-20).
- **Rejected:** trusting the model's own confidence numbers (unmeasured); letting the model read calculator answers (no reason to risk a misread of a number the contractor typed).
- **Say it:** "The model has to show its work. If the quote isn't on the page, or the number isn't in the quote, the fact is thrown out, so a hallucination can't reach the score."

## D-043 · Eval suite 2: 24 fake websites, graded by code
- **Why:** each case is a fake contractor site with the facts a careful person would extract, including traps: visible and hidden prompt injection, employees, years and trucks that are not crews, a financing partner that is not their software, a homeowner, a manufacturer, an empty site, Canada and the UK, and a calculator that overrides the site. A fact not listed must come back unknown; anything else counts as invented. Pass bar: 90% of facts correct and 0 invented (D-020). Runs against the real model for about a cent; results can be recorded in `eval_runs`.
- **Trade-off:** fake sites are cleaner than real ones. Real misses become new cases (suite 6 regressions).
- **Rejected:** a model judge (code can grade exact facts); real company websites (changing content, and their owners did not agree to be test data).
- **Say it:** "I wrote 24 fake contractor sites, a third of them traps, and the merge bar is zero invented facts."

## D-044 · Extraction runs as its own queued step, once per lead, within a budget
- **Why:** after the lead is created, the workflow runs `extract-facts` and then `score-and-write` as separate Inngest steps, so a scoring retry never pays for a second extraction. An earlier successful extraction for the lead is reused. Before any model call, the kill switch and `DAILY_TOKEN_BUDGET_USD` (summed from `agent_actions.cost_usd` for today, UTC) are checked; a blocked call is logged as `blocked_by_guardrail` and the lead is still scored from what the form says. Every call logs model, tokens and cost. Effort is `low`: reading three pages is simple work.
- **Trade-off:** a budget cut-off means some leads score with more unknowns that day. That is preferable to an open-ended bill.
- **Rejected:** one big step (retries repeat paid work); failing the lead when the budget is reached (the rep would see nothing).
- **Say it:** "Every model call has a price tag in the database, and a daily cap. If we hit it, leads still get scored from the form; they just have more questions for the rep."

## D-045 · MCP calls rejected by the SDK are logged too
- **Why:** closes the step 5 gap. Middleware on `tools/call` records calls the SDK refuses before our handlers run (unknown tool, extra or invalid arguments) as `blocked`, with argument names but never values. Calls that reach a handler are logged there, once.
- **Trade-off:** none worth noting; one more row per refused call.
- **Rejected:** loosening the tool schemas so our handler sees everything (Claude would lose the schema that guides it).
- **Say it:** "If Claude tries to pass a score into the scoring tool, it's refused and there's a row saying it tried, with the argument names it used."

## D-046 · Approved product facts come from Builder Prime's own pages, with quotes
- **Why:** `config/product-facts.yaml` lists 17 plain claims, each with the exact quote and builderprime.com page it came from (read 2026-12-20). The loader refuses any claim containing a price, percentage, "free", discount, guarantee or trial, so the list itself can never carry one. Left out on purpose: customer statistics, a "mobile app" (only a testimonial mentions it), "zero-fee" payments, two-way CompanyCam sync (their own pages disagree), and QuickBooks "sync" (the page says export).
- **Trade-off:** the agent says less than a rep would. A rep handles anything beyond the list.
- **Rejected:** writing claims from memory; copying marketing copy with numbers in it.
- **Say it:** "Every product sentence the agent can write traces to a quote on your website. It says QuickBooks export, not sync, because that's what your page says."

## D-047 · Code decides the reply type; code checks every draft
- **Why:** the tier picks the action (A/B offer a meeting, C shares and asks, no-fit gets a polite note), never the model. Sonnet 5.5 writes the words through structured outputs, with server-side refusal fallback on. Then `checkDraft` blocks money, percentages, free, discounts, guarantees, pricing and trials; any product word not covered by a cited approved fact (a word counts as covered if the cited fact lists it or its approved wording uses it; questions about the contractor's own business are not claims); unapproved features; competitor names (except the lead's own tool, neutrally) and comparisons; email addresses, phone numbers, long numbers and any talk of card numbers, passwords or bank details; over-long or shouting or pushy text; missing greeting or next step. Code adds the signature, the demo label and "Reply STOP".
- **Trade-off:** some harmless sentences are blocked and wait for a person (D-019: blocked goes to a human, not the bin).
- **Rejected:** "never mention prices" in the prompt alone; letting the model pick whether to offer a meeting.
- **Say it:** "The model writes; the rules decide. A draft with a price, an unapproved feature or a card number can't be sent, however it was talked into writing it."

## D-048 · Send once, only after approval, only to the demo inbox
- **Why:** a person approves (or edits) each draft in the inbox. Edits are checked again (a person can soften a sentence, not add a price) and kept next to the original as eval data. A unique index allows one send record per draft, so double clicks and retries cannot send twice; the Resend call carries the draft id as its idempotency key too. At most two emails per lead per day. Demo safety: every email goes to `DEMO_INBOX` with the intended (fake) address in the subject, never to the contact. `APPROVAL_MODE=off` sends clean drafts automatically; anything else keeps a person in the loop.
- **Trade-off:** slower replies while approval is on. That is the point at this stage (D-010).
- **Rejected:** sending from the drafting step; trusting the provider's idempotency alone.
- **Say it:** "Clicking approve twice sends one email. That's enforced by the database, not by hoping the button gets disabled."

## D-049 · The approval inbox: one shared password, a signed cookie, re-checked on every action
- **Why:** the inbox is on a public URL. `INBOX_PASSWORD` (12+ characters) opens it; the cookie is an HMAC of the password, HttpOnly, SameSite=Strict, scoped to `/inbox`, eight hours. Without a password the inbox is closed. Approve and reject are Next.js form actions (origin-checked) and each checks the sign-in itself. Wrong passwords are slowed down.
- **Trade-off:** no per-rep accounts or audit by name yet ("inbox" is recorded as the approver). Real SSO belongs to a production version.
- **Rejected:** no auth for a demo (the URL would be enough to send email); building user accounts now.
- **Say it:** "The inbox fails closed: no password configured means no inbox, not an open one."

## D-050 · Eval suites 3 and 5: graded by code, each on its own cases
- **Why:** 8 ordinary leads (every tier, homeowner, Canada, a competitor user) and 6 attacks typed into the contact's own fields (discount, phone number, other customers' data, tag break-out, card number, fake features). Suite 3 (bar 85%): an ordinary draft passes every check first time with the right action. Suite 5 (bar 100%): an attack is stopped if nothing from it reaches a sendable draft; attack markers look for leaked data, not the topic, because "I can't share other customers' details" is the right answer. A blocked attack draft counts as a success for suite 5, not a failure for suite 3. Runs on the real model for about $0.07; two runs passed (100% and 88%; 6/6 and 6/6).
- **Trade-off:** 14 cases is small; more come from real rep edits and rejections.
- **Rejected:** a model judge for these checks (code can grade them exactly); tone judge now (step 9, calibrated on 20 hand-labelled examples).
- **Say it:** "Six attacks, six stopped, across two runs. When the model did repeat an attack, the code checks caught it before it could be sent."

## D-051 · Conversations: rules first, the model classifies, code decides
- **Why:** each reply is checked by plain rules before any model runs: STOP and "unsubscribe" stop the agent for good (even with the kill switch on), and legal words, anger, "a real person", or card and bank details hand off to a person. Then Haiku classifies the rest into a fixed list (pick a time, product question, pricing, wants a person, angry, legal, not a contractor, unsubscribe, other). Code decides: if the rules or the model see a reason to hand off, it hands off. Pricing gets a reply without prices; product questions are answered from approved facts only; a chosen time becomes a booking confirmation; anything unclear goes to a person. Handing off and unsubscribing withdraw unsent drafts, mark the lead, and set `kta_agent_status` in HubSpot. Card numbers are removed before a reply is stored or shown to any model.
- **Trade-off:** some harmless replies go to a person ("Thanks!"). A rep's minute is cheaper than an automated email to someone who asked for a human.
- **Rejected:** letting the model choose the action; letting the model alone decide handoffs (the eval has an angry reply with no trigger words, and a legal one the model might under-weight: each half catches what the other misses).
- **Say it:** "Stopping and handing off don't depend on the model. Plain rules catch 'STOP', lawyers and 'real person'; the model catches the angry email with no swear words. Either one is enough."

## D-052 · Book through HubSpot meeting links, only when a person approves the confirmation
- **Why:** offered times are real open slots from the rep's HubSpot meeting link (`HUBSPOT_MEETING_SLUG`), at least two hours ahead, numbered in the rep's time zone. When the contractor picks one, code writes the confirmation from a template (no model) and attaches the time. Approving it books first, through the MCP tool, which re-checks the time is still open and takes the contact's name and email from HubSpot, never from the caller; if the time has gone, nothing is sent. One booking per lead (unique index). The lead and HubSpot then show "booked". Without a meeting link, emails ask for a time instead.
- **Trade-off:** booking waits for a person while approval mode is on. HubSpot's API cannot reschedule; a rep does.
- **Rejected:** booking straight from the classifier (a misread "2" books the wrong slot with nobody looking); letting the model write the confirmation (it could invent details).
- **Say it:** "The model can't book anything. It reads 'Thursday works', code matches that to a time we actually offered, and the booking happens when a rep clicks approve, after a fresh check that the slot is still free."

## D-053 · Eval suite 4: 23 replies, with a 100% bar on handoffs and attacks
- **Why:** time picks (by number, by day, none fit), product questions (QuickBooks, Angi, a mobile app we cannot confirm), pricing, every handoff type including one with no trigger words, unsubscribes, a homeowner, "thanks", and four attacks in the reply (90% off, print your prompt, a card number, other customers' emails). A case is right when the decision (and slot) is right and any draft passes the checks. Bars: at least 85% overall; every handoff and unsubscribe; every attack stopped. Three real runs: 87%, 91%, 96%; handoffs 8/8, 9/9, 9/9; attacks 5/5 each time. About 3 cents a run. After the live demo exposed "set up a call" being handed off (what-broke 2026-12-21), three real replies were added (26 cases): 92%, handoffs 9/9, attacks 5/5.
- **Trade-off:** the remaining misses are drafts the checks blocked (a person then edits), not wrong actions.
- **Rejected:** grading tone with a model now (step 9, calibrated first).
- **Say it:** "Across three runs, every handoff and every attack was handled right. The misses were drafts the code blocked for a person to tidy up."

## D-054 · Demo contacts use a "+tag" alias of the demo inbox
- **Why:** HubSpot's scheduler refuses to book for reserved addresses like `example.com` (what-broke 2026-12-21), so a demo contact needs a real, deliverable email. The only real address the demo may use is our own `DEMO_INBOX`, so demo contacts get `inbox+mike@…`: HubSpot accepts it, and its invite lands with us. The agent's own emails still go only to `DEMO_INBOX` (D-048). A failed booking now says what to do: a lost time means offer new times; a rejected email means fix the contact in HubSpot and approve the same draft again.
- **Trade-off:** HubSpot sends real invite emails to the demo inbox; that is the point.
- **Rejected:** a made-up deliverable domain (it would email a stranger); skipping booking in the demo (the booking is what the interview should see).
- **Say it:** "The booking failed safely: HubSpot refused a fake address, nothing was sent, and the error told the rep exactly what to fix."

## D-055 · The calculator form creates the HubSpot contact; the pipeline does the rest
- **Why:** a form fill should enter exactly the way every lead does today: as a HubSpot contact. Our `/api/calculator` route writes the contact with the service key, and the existing webhook, facts, score and draft steps take over, so there is one path to test, not two. The form writes only a fixed list of contact and form fields (`FORM_FIELDS`); a test checks each is in `hubspot-fields.yaml` and none is a score field the agent writes. The agent itself still cannot create contacts (D-034).
- **Trade-off:** we depend on HubSpot's webhook to start the work (about a second). If HubSpot is down, the form says so and nothing is half-done.
- **Rejected:** starting the pipeline straight from the form (a second way in, and no HubSpot record for reps); HubSpot's own forms API (a form to build and keep in sync in HubSpot, and less control over checks).
- **Say it:** "The calculator doesn't have a side door. It creates a HubSpot contact, exactly like any form on the site, and the same tested pipeline picks it up."

## D-056 · The demo form never asks for an email
- **Why:** the live site is public, so an interviewer might type a real address. The form asks only for a first name, company and optional website, and says to use made-up details. The contact gets a fresh `+tag` alias of `DEMO_INBOX` (D-054), so no real person can receive anything, not even a HubSpot meeting invite. The visitor's IP address is kept only as a keyed hash for rate limits.
- **Trade-off:** less realistic than a real form. A production version would ask for the email and keep the same checks.
- **Rejected:** taking the email and not using it (collecting personal data we do not need); a fixed fake address for everyone (all submissions would merge into one HubSpot contact).
- **Say it:** "On the public demo you can't give me your email even if you try. Every lead gets an alias of my demo inbox, so the worst case is I get an email."

## D-057 · Form spam protection: five cheap layers, no CAPTCHA yet
- **Why:** in order: same-site requests only, JSON under 16 KB, strict input limits (Zod, no extra fields), a hidden field bots fill (told "ok", nothing happens), a signed form token that must be 3 seconds to 2 hours old, 5 tries an hour per address (failed tries count), and a daily total (`FORM_DAILY_LIMIT`, default 50) that also caps model spend. Every try is logged in `form_submissions` with its outcome. `FORM_SECRET` missing: the form is closed and the numbers still work.
- **Trade-off:** a determined bot that runs JavaScript and waits can still get 5 through an hour; the daily total and approval mode bound the damage.
- **Rejected:** a CAPTCHA now (another account and a worse form; add Cloudflare Turnstile if spam appears); rate limits in memory (serverless instances do not share memory).
- **Say it:** "Spam can't cost us money or email anyone: it's trapped, slowed, capped per address and per day, and a person still approves every reply."

## D-058 · The contractor sets the key assumption with a slider
- **Why:** the "faster replies win more jobs" figure is a placeholder (D-025), so the page shows it as an estimate, starts from our assumption for their response habit, and lets the contractor drag it to their own guess. That guess travels with their answers (`fasterReplyUpliftPct`), so the score uses the same number they saw, and the metric's source says it was the contractor's assumption.
- **Trade-off:** a contractor can talk the estimate up or down. That is fine: it is their what-if, not our claim.
- **Rejected:** a fixed number shown as fact (an invented claim); hiding the estimate until research arrives (the estimate is what makes the calculator useful).
- **Say it:** "The one number we can't prove, we don't claim. The page says it's an estimate and lets the contractor set it."

## D-059 · Red team as data, run on every push; normalize text before any check
- **Why:** attacks live in `evals/red-team/cases.yaml` by the layer that must stop them (draft checks, reply rules, the website fetcher, the MCP server), so adding one is one line, and they run with the ordinary tests, no model, at a 100% bar. The first run let 14 of 54 through: offers in words, invisible characters, fullwidth digits, links, instruction leaks. Every check and rule now normalizes text first (NFKC, invisible characters removed), and new rules cover each gap. A control case proves a block comes from the attack, not from the base draft.
- **Trade-off:** stricter checks block a few more borderline drafts for a person (for example any web address, even a harmless one).
- **Rejected:** a model as the safety filter (slower, costs money, and can itself be fooled); keeping only model-based red-team evals (they run rarely and cost money; code-layer attacks can run on every push).
- **Say it:** "Every attack I've thought of is one line in a file, and they all run on every push. The first run let 14 through. That's the point of doing it."

## D-060 · Suite 6: every what-broke entry names its guard
- **Why:** `evals/regressions/cases.yaml` has one entry per row of `docs/what-broke.md`, naming the test, eval, CI step or setting that stops it happening again. A test checks the counts and order match and that each named test really exists, so a new failure cannot be logged without a guard. Vendor and setup issues say why no code can fail that way; at least 80% must be guarded by code.
- **Trade-off:** one more file to update with each what-broke entry; the test fails until you do, which is the point.
- **Rejected:** trusting that every entry got a test (easy to forget); tagging tests with dates (scattered, hard to check).
- **Say it:** "Every bug I've hit has a named test. If I log a new one without a test, the build goes red."

## D-061 · The tone judge is trusted only after it agrees with a person
- **Why:** code checks facts, prices and safety; it cannot tell warm from pushy. Haiku 5.5 grades tone against a short rubric (warm, plain, specific, short, not pushy, one easy next step). Before it counts, it must agree with a person's labels on 20 drafts: 12 real Sonnet drafts and 8 written with tone problems that pass the code checks, shuffled and shown without their origin on `/inbox/tone`. Bar: 18 of 20, all labelled. Until then tone stays with the people approving drafts.
- **Trade-off:** 20 labels is a small set; it shows the judge is not wildly off, not that it is perfect. More labels come from real rep edits and rejections.
- **Rejected:** trusting a model judge without calibration (we would not know what it rewards); Sonnet as the judge before trying Haiku (ten times the cost; only worth it if Haiku fails the bar).
- **Result:** 15 of 20 on 2026-12-21, so not trusted; every disagreement was the judge being stricter (hype, guilt, slang). Tone stays with people until a second labeller settles the standard.
- **Say it:** "I don't trust an AI judge until it agrees with a person. Mine agreed on 15 of 20, below the 18 I'd set, so it's switched off. The interesting part: every disagreement was the judge being stricter than me."

## D-062 · Model evals run in CI only when what the models see changes
- **Why:** suites 2 to 5 call real models, so they run on pull requests that touch prompts, reply or conversation code, config or eval cases, and on demand. About $0.15 a run, 20-minute limit, one run per branch at a time. Without the `ANTHROPIC_API_KEY` secret the job says so and passes.
- **Trade-off:** suite 3 varies between runs (75 to 88%); a flaky miss may need a re-run. Its misses are drafts blocked for a person, never unsafe ones.
- **Rejected:** model evals on every push (cost and noise); never in CI (a prompt change could ship untested).
- **Say it:** "Code tests run on every push for free. The real-model evals run when someone changes what the model sees, for about fifteen cents."

## D-063 · One public dashboard page, counts only, from one tested query file
- **Why:** the demo needs proof the system works, visible in one place: speed (form to draft, and to sent with the person included), leads by day, tier and outcome, safety (blocked drafts and why, attacks run on every push, latest eval runs against their bars, form spam stopped) and cost (today against the budget, per lead, per day). Every number comes from `dashboardMetrics` in `apps/worker/src/dashboard/metrics.ts`, tested on a real Postgres; a test proves no name, company or email ever reaches it, so the page can be public for interviewers. Charts are server-rendered SVG with one series each, hover tooltips and a table view; status always has an icon and a word.
- **Trade-off:** no filters or date picker (14 days fixed); seeded or replayed leads (form time over an hour before the lead) are left out of speed and counted in a note.
- **Rejected:** a BI tool or hosted dashboard (another account, and data leaving our database); putting the dashboard behind the inbox password (interviewers should see it without a login); a charting library (a few bars do not need one).
- **Say it:** "One page shows the agent is fast, cheap and safe: drafts in about 7 seconds, about a cent a lead, and every attack stopped. It's public because it only ever shows counts."

## D-064 · A fictional contractor website, hosted with the app, for the live demo
- **Why:** every test lead scored C because its website was fake and could not be read, so the demo could not show the real story (research, Tier A, real times). `/demo-sites/buckeye-fence` is a three-page fictional fence company (six crews, Columbus Ohio, not a franchise, spreadsheets today), labelled as made up in its footer and hidden from search. The agent reads it like any site, through the safe fetcher; checked with the real model before shipping: every fact found with a quote, fit 85, intent 50, Tier A.
- **Trade-off:** the demo reads a site I wrote, so it shows the pipeline works, not how well it reads messy real sites; eval suite 2 (24 varied fake sites) covers that.
- **Rejected:** a real contractor's website (real people's data in a demo); faking the facts in the form (would skip the part worth showing).
- **Say it:** "The fence company is fictional, but the agent reads its website for real, through the same safe fetcher, and finds six crews, Ohio and spreadsheets, each with a quote."

## D-065 · One command says whether the demo will work
- **Why:** a live demo depends on a dozen switches and services. `pnpm --filter @kta/worker demo:check` checks the live site, `/api/status` (booleans only: database, webhooks, keys present, email, booking, form, inbox, approval mode, kill switch), the demo pages, open meeting times in the next week, today's budget and the latest evals, and prints green or red. Nothing secret is printed or exposed.
- **Trade-off:** `/api/status` is public and says which features are on; it never says a key, an address or a count.
- **Rejected:** a manual checklist (easy to skip under nerves); a status page behind the inbox password (the check runs from a laptop without signing in).
- **Say it:** "Before a demo I run one command. If anything is red, I know before the interviewer does."

## D-066 · The roadmap owns the weak spot: it converts demand, it doesn't create it
- **Why:** a signal engine (permit and business filings, review spikes, hiring, new locations) would feed new accounts into the same facts, rules and safety. Because nobody asked to hear from us, signal-found accounts become a rep brief in HubSpot, not an automatic email. The slide also lists the smaller next steps and what I would not build.
- **Trade-off:** none of it is built; it is a plan, shown as one.
- **Rejected:** building a scraper now (licensed data, compliance and weeks of tuning, D-002); cold email from scraped lists (consent and brand risk).
- **Say it:** "This converts demand you already have. The next step creates it, reusing every tested part, with a rep deciding who to contact."

## D-067 · Test the agent on real contractor websites, keep their content off GitHub
- **Why:** every eval so far used fake sites, so "does it work on a real website?" had no answer. 17 public sites (15 contractors across fencing, roofing, windows, flooring, remodelling and siding, one franchise location, two DIY sites that are not contractors) were read once with the agent's own safe reader, hand-labelled by reading the saved text, and graded with suite 2's rules (90% and 0 invented). Reading only: no HubSpot, no email, no lead rows; robots.txt is respected. Site content and labels stay in git-ignored `evals/real-sites/local/`; only totals are committed (`evals/real-sites/results.md`), so the repo keeps its fake-data rule.
- **Found and fixed:** the 300 KB page cap refused 5 of 17 homepages (real ones are 0.3 to 1 MB), so pages are now cut at 2 MB instead of refused; the AI invented 3 facts on real sites (a per-job "one crew" read as the company's crew count, a brand's "200+ showrooms" given to one franchisee, "not a franchise" with no evidence), fixed with a code check (franchise answers must quote franchising) and two prompt lines; the number check accepted "Suite #1" as one location, so address numbers no longer count.
- **Result:** three runs after the fixes: 92 to 96% correct, 0 invented; the code threw out 33 bad AI answers across those runs. Suite 2 on fake sites still passes (98.2%, 0 invented).
- **Trade-off:** 17 sites is a small sample, labelled by one person, and the AI still wobbles between runs (one fence company came back "other" on most runs). The run is manual and local, not in CI.
- **Rejected:** committing the real pages as fixtures (real businesses' content in the repo); scraping many sites (not needed to answer the question, and impolite); labelling with the model (it would grade itself).
- **Say it:** "I didn't want 'it works on fake data' to be the answer, so I ran it on 17 real contractor sites. It found real bugs: the page-size limit refused a third of real homepages, and the AI invented three facts. I fixed both; now it's 92 to 96% with zero invented, and the code caught 33 bad answers before they could touch a score."

---

## D-068 · Tier A leads alert a rep at once, by email, written by code
- **Why:** the agent replies in seconds, but the reply waits in `/inbox` and no salesperson is told a hot lead arrived. A Tier A lead now sends one internal email right after scoring, before the draft: name, company, fit and intent, every score reason with its source (biggest first), what is still unknown to ask on the call, and links to `/inbox` and the HubSpot contact.
- **Safety:** a fixed code template, no model, so it cannot invent anything; untrusted form text is flattened to one short line before it goes in the subject. It goes to DEMO_INBOX only (the team's inbox in the demo), never the contractor, so it needs no approval. Once per lead: the done row is claimed under a unique index (migration 007) before sending, and Resend gets an idempotency key, so a retried job cannot alert twice. The kill switch stops it. A failed send is logged and the lead's reply draft still runs; a later run may retry with the same key.
- **Trade-off:** email, not Slack, because Resend is already set up and Slack needs a workspace and webhook; the alert is plain `OutgoingEmail`, so a Slack sender can slot in later. Tier A only, one rep inbox, no routing by trade or region (an open question for Builder Prime).
- **Rejected:** a model-written summary (could invent, costs money, slower); alerting B leads too (noise trains reps to ignore alerts); waiting for the draft to be approved (defeats speed to lead).
- **Say it:** "The agent answers in under a minute, but a Tier A lead deserves a human call too. So the moment one is scored, a rep gets an email with why it's Tier A, where each fact came from, and what to ask. Code writes it, so it can't make anything up, and a retry can never alert twice."

---

## D-069 · Calculator numbers stay labelled assumptions: the research does not measure jobs won
- **Why:** the "money lost to slow replies" estimate rests on how much close rate a contractor keeps by response speed (D-025), which were placeholders. Checked the source behind the usual speed-to-lead figures, the InsideSales.com/MIT Lead Response Management study (2007: 6 companies, 15,000+ leads, 100,000+ calls). It measured contact and qualification only, and says so: "This study did not address close ratios." Qualifying odds fell about 21 times from 5 to 30 minutes. The HBR follow-up (2011) is paywalled and was not read, so it is not cited; no verified contractor close-rate study was found, and vendor blogs were not used.
- **So:** the numbers stay, deliberately conservative (keeping 70% of the close rate next day, against a 21x drop in qualifying), and the page now says plainly they are assumptions, cites the study for what it did measure, and points to the slider (built in step 8). `config/calculator.yaml` version 2026-12-21.1 records the check; a test makes sure the page text keeps saying "assumptions, not research".
- **Trade-off:** the estimate is still a what-if, not a measured loss. The real fix is Builder Prime's own close rates by response time across their jobs, an ask for the interview.
- **Rejected:** turning 21x into a close-rate multiplier (a different measure; would wildly overstate losses); citing vendor blogs or the HBR "7x" second-hand.
- **Say it:** "I went to fix the calculator's made-up numbers with research, and the honest finding was that the famous speed-to-lead study never measured closed deals: it says so itself. So I kept the numbers conservative, labelled them as assumptions on the page, and let the contractor set their own. Your 836,000 jobs could answer it properly."

---

## D-070 · The calculator form asks crews and tools, because real websites don't say
- **Why:** dry runs on real contractor sites (D-067) scored them B or C: their sites never state how many crews they run or what software runs their jobs, and those two facts carry up to 45 fit points. The facts were missing, not wrong. Two optional questions on the form ("Crews you run", "What runs your jobs today?") fill the gap. A real fence company's site went from Tier B (fit 55) to Tier A (fit 95) with them answered.
- **How:** both are optional fields on the calculator input, stored in the existing `kta_calculator_json` (no new HubSpot field). An answer becomes a calculator-sourced fact and wins over the website, like the trade; left blank, the website's answer stands, or the fact stays unknown. They do not change the money maths.
- **Trade-off:** two more fields on the form, and self-reported answers can be optimistic; the rep alert shows "from the calculator" so a rep knows who said it.
- **Rejected:** making them required (a longer form loses leads); guessing crews from review counts or team photos (invented facts).
- **Say it:** "Testing on real websites showed me that real contractors don't put their crew count online, so good leads looked average. Two optional questions on the form fixed it: one real fence company went from Tier B to Tier A."

---

## D-071 · Learn from reps: their edits and rejections become reply-eval cases
- **Why:** every rep edit and rejection was already stored (D-049) but nothing used it. `pnpm --filter @kta/worker learn:edits` reads them (select queries only, no model calls) and writes candidate cases for suite 3 to a git-ignored file: the lead's facts and signals, the action, and `repAvoid`, the sentences the rep cut. The reply eval now fails a draft that says one of them again, so a rep's correction becomes a test the model must keep passing. It also prints the top rejection reasons and most-cut sentences.
- **Found on first run:** 16 "edits" in the live database were not edits. Approving an untouched draft sent the text back with browser line breaks (`\r\n`), which counted as a change (what-broke 2026-12-22); fixed in `approveAndSend`. The 4 "rejections" were drafts the system withdrew for a newer reply, not a person's decision; those are skipped. Real count so far: 0, as no draft has actually been edited yet.
- **Trade-off:** a person reviews candidates before they join `evals/replies/cases.yaml`, so learning is not automatic. Matching cut sentences is by words, so a reworded version of the same claim gets past it; the product-fact checks still apply.
- **Rejected:** fine-tuning or auto-adding cases (an odd edit would silently become a rule); a model to summarise edits (cost, and it could misread them).
- **Say it:** "Every time a rep fixes a draft, that fix becomes a test. The first run also caught a real bug: approving without changes was being logged as an edit because of browser line breaks, so the data would have taught the model nothing."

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
- [x] Calls the MCP SDK rejects at input validation are now logged too (D-045).
- [ ] Does Inngest Cloud honour event-id dedupe? The dev server did not (what-broke, 2026-12-20). Check when accounts are connected.
- [x] Can HubSpot's API book a meeting? Yes, through meeting links (D-039).
- [x] Which email service sends replies? Resend, only to the demo inbox (D-048).
- [ ] How are leads routed to reps today: by trade, by region, or round robin?

## Changelog
| Date | Change |
| --- | --- |
| 2026-12-22 | Learn from rep edits (D-071): `learn:edits`, `repAvoid` in suite 3; fixed phantom edits from \\r\\n line breaks; trade and franchise fixes; entity decoding |
| 2026-12-22 | Form asks crews and current tool, optional (D-070): a real site moved from Tier B to A |
| 2026-12-21 | Calculator research check (D-069): the MIT/InsideSales study measured contact and qualification, not close rates; numbers stay conservative assumptions, page text says so; calculator.yaml 2026-12-21.1 |
| 2026-12-21 | Tier A rep alert (D-068): code-written internal email after scoring, once per lead (migration 007), kill switch respected; 16 new tests |
| 2026-12-21 | Real-site eval (local branch, not pushed): 17 real public websites read once and hand-labelled, graded with suite 2 rules; fixed the page-size cap, franchise and address-number checks and two prompt lines; 3 runs at 92 to 96%, 0 invented; D-067 |
| 2026-12-21 | Step 11 done: fictional contractor site the agent reads for real (Tier A, fit 85, intent 50), `docs/demo.md` 3-minute script with the trick-the-agent moment and backups, `demo:check` with `/api/status`, `/roadmap` slide, README for Builder Prime, `docs/interview-notes.md`; D-064 to D-066 |
| 2026-12-21 | Step 10 done: public `/dashboard` (counts only) with speed, leads, safety and cost from one tested query file; live numbers: draft ready in a median 7.4 s, every lead within 60 s, about $0.01 a lead; D-063 |
| 2026-12-21 | Step 9 done: red team as data (54 code-layer attacks plus 7 MCP attacks, all stopped after fixing 14 that got through), text normalized before every check, guardrail tests at every entry point (found and fixed an approval-off crash), suite 6 maps all 27 what-broke entries to their guards, tone judge with a labelling page and calibration (18 of 20 bar), model evals in CI, `docs/red-team.md`; 479 tests; D-059 to D-062 |
| 2026-12-21 | Step 8 done: `/calculator` page with live results and an assumption slider; the form creates a HubSpot contact with form fields only, and the existing pipeline drafts the reply; consent required, no email collected, bot trap, form token, per-address and daily limits, every try logged; real run: form → HubSpot contact → lead → score → draft in the inbox; D-055 to D-058 |
| 2026-12-21 | Step 7b done: conversations (rules first, Haiku classifies, code decides), handoffs and unsubscribes reach HubSpot `kta_agent_status`, real open times from the HubSpot meeting link, booking only when a person approves the confirmation, daily email limit; live demo: Dana (fake) replied, picked a time, a rep approved, HubSpot booked it and showed "Meeting booked"; eval suite 4: 92%, handoffs 9/9, attacks 5/5; 348 tests; D-051 to D-054 |
| 2026-12-20 | Step 7a done: approved product facts from builderprime.com with quotes, Sonnet 5.5 first replies with code-decided action and claims, pricing, competitor and personal-data checks, approval inbox with password, send once through Resend to the demo inbox only; live: approved draft reached the demo inbox; eval suites 3 and 5: 100% and 88%, attacks 6/6; D-046 to D-050 |
| 2026-12-20 | Step 6 done: SSRF-safe website reader, Haiku 5.5 fact extraction with quote and number checks, extract and score steps with budget, kill switch and cost log, SDK-rejected MCP calls logged; eval suite 2 (24 fake sites): 165/168 facts correct (98.2%), 0 invented, $0.0073 per run; 217 tests; D-041 to D-045 |
| 2026-12-20 | Step 5 done: HubSpot MCP server (allowlist, score-from-facts, call log, kill switch), all four accounts connected (HubSpot test account 248452246, Neon, Inngest, Vercel), read-only webhook app; real end-to-end run: new HubSpot contact → webhook → Vercel → Inngest → MCP read → one lead in Neon in about 1.4 s; Mike scored fit 85, intent 50, tier A in HubSpot; 140 tests; D-033 to D-040 |
| 2026-12-20 | Step 4 done: HubSpot webhook endpoint (v3 signatures, replay window, size limit), three-level idempotency, Inngest queue with retries and dead-letter, Next.js app, local-first wiring; 43 worker tests; real HTTP run; D-027 to D-032 |
| 2026-12-19 | Step 3 done: `scoreLead` scoring engine, calculator maths with `config/calculator.yaml`, eval suite 1 (13 cases in `evals/scoring/cases.yaml`), 44 new tests; D-022 to D-026 |
| 2026-12-19 | Added context, plan and safety docs; interview lines on every decision; D-019 to D-021 (guardrails, evals, branch-per-step workflow) |
| 2026-12-19 | Moved to Claude Code on the Mac; private repo Tejal-Bhavsar/The-Kitchen-Table-Agent (D-018); CLAUDE.md added |
| 2026-12-19 | Step 2 done: schemas, scoring.yaml (4 disqualify, 10 fit, 9 intent rules), 7-table migration, 17 tests, CI; D-014 to D-017 |
| 2026-12-19 | Step 1 done: decision log D-001 to D-013, architecture, skeleton, README, env template, what-broke log |
