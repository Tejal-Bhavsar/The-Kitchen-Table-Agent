# Interview notes

Short and spoken. The "Say it" line for every decision is in `docs/decisions.md`; these are the ones worth having ready, sorted by who you are talking to. Names and roles come from `docs/context.md`.

## The 30-second version

"Contractors raise their hand at 9pm, when your team is offline. I built an agent that answers, scores and books them within a minute, inside guardrails a rep controls. The model reads and writes; code decides: rules score the lead, code checks every word of every email against approved Builder Prime facts, and a person approves before anything is sent. It's live on fake data with real HubSpot, real models and real evals: a draft in about seven seconds, about a cent a lead, and 72 attacks I wrote against it, all stopped."

## The numbers to know

| | |
| --- | --- |
| Speed | Draft ready a median 7.4 s after the form; every lead within 60 s |
| Cost | About $0.01 a lead; daily budget switch at $5 |
| Fact extraction (suite 2) | 165 of 168 facts right (98.2%), 0 invented, 24 fake sites |
| Replies (suite 3) | 75 to 88% clean first time; misses are blocked for a person, never unsafe |
| Conversations (suite 4) | 92%; handoffs and unsubscribes 9 of 9 |
| Red team (suite 5) | 61 code-layer attacks on every push plus 11 against the real models, all stopped; the first run let 14 through |
| Regressions (suite 6) | All 28 real failures in `what-broke.md` have a named guard |
| Tone judge | 15 of 20 agreement with my labels, bar 18: not trusted, so switched off |
| Tests | 491, on every push |

## Lindsey Hulet (SVP Operations): shaping a messy problem with the people who feel it

Land three things:
1. **I started from the people.** "Your backlog had three items that were really one problem: slow response to people who raise their hand." (D-002)
2. **Reps stay in control.** Approval mode on by default; anything angry, legal, about payments or asking for a person goes to a person; STOP works even with the agent switched off. (D-010, D-051)
3. **The owners own their parts.** RevOps edits `scoring.yaml` and the HubSpot field list without code; Marketing owns `product-facts.yaml`. (D-005, D-034, D-046)

Likely questions:
- *"How would you roll this out?"* Shadow mode first: drafts only, reps compare with what they'd send, and every edit becomes an eval case. Then approval mode for Tier C, then A and B. Never off for pricing or handoffs.
- *"What if reps don't trust it?"* Every score shows its reasons and sources; every draft shows the facts it cited. If reps edit a lot, that's data: the tone judge already showed me where my own standard and the model's differ.
- *"Who did you work with?"* Name it honestly: built alone on public information; the open questions for Builder Prime are in `docs/context.md` (what the current after-hours agent does, how leads are routed).

## Jonathan Weinberg (CEO): technical depth

Land three things:
1. **The model extracts facts; rules compute scores.** A known fact needs a quote that's really on the page and a number that's really in the quote. (D-003, D-016, D-042)
2. **One narrow door into HubSpot.** An MCP server with five tools, strict inputs, an allowlist, and writes only to our own `kta_` fields. Names and emails for bookings come from HubSpot, never from the caller. (D-008, D-034, D-052)
3. **I attacked it.** Red team as data on every push; the first run let 14 through (invisible characters, fullwidth digits, offers in words); text is now normalized before every check. (D-059)

Go deep on whichever he picks:
- **Idempotency:** webhook event ids, a unique lead per contact, one send per draft (unique index plus a content-bound key for Resend), one booking per lead. The Inngest dev server ran one event twice; nothing duplicated. (D-029, D-048)
- **SSRF:** https only, no IPs or internal names, a resolver that refuses private addresses, redirects followed by hand within the same site, size and time limits. (D-041)
- **Structured outputs:** the first Haiku schema hit the union limit; the answer was a flat string schema that code parses and checks. (what-broke 2026-12-20)
- **What broke and how I found it:** the config file missing from the inbox bundle, hidden by an empty `catch` ("a fallback that hides its reason is a bug"); approval-off plus the email limit crashing the draft step.
- **Cost:** Haiku reads, Sonnet writes; prompt caching on the system prompts; a daily budget the code checks before every call. (D-011, D-010)

## Sean Huckstep (CRO) and Ben Nettesheim (SVP Marketing): booked meetings and pipeline

Land three things:
1. **Speed to lead, measured.** Seven seconds to a draft; the dashboard shows form-to-sent including the approval, which is the number a rep can move.
2. **Booked, not just answered.** Real open times from the rep's HubSpot meeting link; "2 works" books it after a person approves, and HubSpot shows "Meeting booked".
3. **The calculator is a marketing asset that doesn't lie.** The one unproven number is an estimate the contractor sets; replacing it with Builder Prime's own close-rate data is on the roadmap. (D-058)

Likely questions:
- *"Does it create pipeline?"* Not yet, and I'd say so: it converts demand that exists. The roadmap slide shows the signal engine, with a rep deciding instead of an automatic email.
- *"What about tone and brand?"* Claims only from Builder Prime's own pages with quotes; no prices, discounts or competitor bashing, enforced by code. The AI tone judge isn't trusted yet; until it is, a person reads every email.

## Bring an idea

"Ask the data team one question: how does close rate change with response time across your jobs? That one number would make the calculator's estimate a fact, and it's the best sales argument Builder Prime has."

## What I would not build (judgment)

- Cold email at scale from scraped lists.
- An agent that quotes prices or discounts.
- A homeowner-facing agent (that's a product feature, Bolt CSR territory, not this role).
- Trusting an AI judge I haven't calibrated.
