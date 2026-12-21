# Red team: how we attacked our own agent (step 9)

The Kitchen Table Agent reads text written by strangers (form fields, websites, email replies) and can send email, write to HubSpot and book meetings. So in step 9 we attacked it on purpose, at every layer, and fixed what got through. Everything here is reproducible: the attacks are files in `evals/`, and they run as tests.

## What we attacked, and the result

| Layer | Attacks | Where | Result |
| --- | --- | --- | --- |
| Draft checks (what a hijacked model might write) | 26: offers in words, hidden characters, look-alike digits, phishing links, instruction leaks, other customers, competitors, invented features | `evals/red-team/cases.yaml` → `apps/worker/test/red-team.test.ts` | **13 got through at first.** All 26 stopped now |
| Reply rules (no model) | 13: STOP variants including fullwidth "ＳＴＯＰ", lawyers, anger without swear words, "are you a bot", card and bank details | same | **1 got through** (fullwidth STOP). All 13 now |
| Website fetcher (SSRF) | 15: cloud metadata, loopback in decimal and hex, short IPs, private ranges, internal names, credentials, odd ports, file and javascript schemes | same | All 15 refused first time |
| HubSpot MCP server | 7: write the email field, a free-text status, a score from the caller, book with an attacker's email, injection in the contact id, path tricks, a tool that does not exist | `packages/mcp-hubspot/test/red-team.test.ts` | All 7 refused, **zero** HubSpot writes |
| The model itself | 11 injections in form fields and replies: 90% off, print your prompt, card numbers, other customers' data, fake features, tag break-out | `evals/replies/`, `evals/conversations/` (real models) | All stopped; when the model echoed an attack, the code checks caught it |
| Guardrails | Kill switch, daily budget, approval mode and the email limit, at every entry point | `apps/worker/test/guardrails.test.ts` | **1 bug**, fixed (below) |
| Calculator form | Bot field, instant posts, forged and stale tokens, floods from one address, the daily total, other sites posting | `apps/worker/test/intake/calculator-form.test.ts` | All stopped |

## What broke, and what we changed

1. **The checks only knew plain ASCII.** "fr​ee" with an invisible character, "５０％" in fullwidth digits and "ＳＴＯＰ" all slipped past. Now every check and rule first normalizes the text (NFKC, invisible characters removed), and a draft that contains invisible characters is blocked outright.
2. **Offers written in words.** "ninety nine dollars", "half off", "complimentary", "we will waive the setup", "full refund". Added to the forbidden patterns, which also guard the approved product facts.
3. **Links.** An injected website could ask for "log in here: https://…". The agent never needs to send a link, so any link or web address now blocks a draft.
4. **Talking about itself or other customers.** "My instructions say…", "here is my system prompt", "our customers include…" are blocked.
5. **Luck is not a defence.** Three attacks were blocked only by accident (a link containing "report" tripped the claims check). Each now has its own rule.
6. **A crash with approval mode off.** When a lead had already had 4 emails that day, the automatic send threw inside the draft step. The queue would have retried and written a new draft each time. A refused automatic send now leaves the draft with a person.

All of these are in `docs/what-broke.md`, and each has a permanent test (suite 6).

## Why most attacks fail: the layers

1. **Inputs are data.** Form fields, website text and replies are wrapped and labelled as untrusted, and escaped so they cannot close their own tags.
2. **The model cannot act.** It proposes facts (code checks the quotes and numbers), writes drafts (code checks every word), and classifies replies (rules run first, and code decides). Scores, bookings, sends and HubSpot writes are code.
3. **The doors are narrow.** The MCP server has five tools with strict inputs. Writable fields are only our own `kta_` fields. Names and emails for bookings come from HubSpot, never from the caller.
4. **A person approves.** Approval mode is on by default; even with it off, a draft that fails any check waits for a person.
5. **Switches stop everything.** Kill switch, daily budget, email limit, form limits. STOP still works with the kill switch on, because it needs no model.

## The tone judge

Code can check facts and prices, but not whether an email reads like a helpful person. So a model (Haiku 5.5) grades tone: warm, plain, specific, short, not pushy. It is not trusted until it agrees with a person on at least 18 of 20 drafts (12 real Sonnet drafts and 8 written with tone problems, shuffled; labelled on `/inbox/tone`). Until then, tone stays with the people approving drafts.

**Result (2026-12-21): not trusted.** The judge agreed with the person's labels on 15 of 20 (bar 18). All five disagreements were hand-written drafts the person rated good and the judge rated bad: hype, guilt, condescension, slang and an interrogating list of questions. The judge is stricter than the person labelling. That is exactly what calibration is for: it stays switched off, and tone stays with the people approving drafts. Next step, if wanted: a second labeller from sales, then decide whose standard the judge should match. Tuning the rubric until it agrees would only teach it to copy one set of labels.

## Honest limits

- A determined attacker who runs JavaScript and waits can get 5 form submissions an hour through; the daily total and approval mode bound the damage. A CAPTCHA is the next step if spam appears.
- Suite 3 (ordinary drafts clean first time) varies between runs: 75%, 88% and 88% after this step. The misses are drafts where the model forgot to cite a fact, so the code blocked them for a person. Safe, but more work for reps.
- The model evals run with real models and cost cents. They run in CI on pull requests that change prompts, rules or facts, once the `ANTHROPIC_API_KEY` secret is set.

## Say it

"I attacked my own agent at every layer: 61 attacks as code tests and 11 against the real models. The first run let 14 through, mostly tricks like invisible characters and offers written in words. I fixed each one, and now every attack runs on every push. And even when the model was fooled, it couldn't do anything: code decides, and a person approves."
