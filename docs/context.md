# Project context

Background for anyone (or any Claude Code session) working on this repository. Read this before building.

## The goal

This project is the developer's showcase build for an interview loop at **Builder Prime** for the role of **AI GTM Engineer** (first in the seat, 100% remote US, $165K–$185K base + 10% bonus, start February or March 2027). It must be useful to Builder Prime, technically deep, safe, and explainable decision by decision in interviews.

## Builder Prime

- All-in-one software (CRM, estimating, scheduling, production, payments, reporting) for **specialty and replacement home improvement contractors**.
- Core trades: **windows and doors, concrete coatings, flooring, fencing, one-day bath**. Its website also serves roofing, siding, remodeling, painting and outdoor living. Not general contractors or new-home builders.
- About 75 people, backed by Blueprint Equity (Series A June 2023, Series B September 2025). Office in Westminster, Colorado. Founder and CEO Jonathan Weinberg built the product after working at a window and door company.
- Already ships AI to customers: **Bolt Insights** (AI reporting) and **Bolt CSR** (AI customer service rep).
- Platform stats on its site: $4.1B+ sales processed, 836,000+ jobs, 10.7M+ automations. Customer stories: close rates up 68%, gross margin 15% → 47% (a fence company), $600K → $12M+ revenue.
- Customers include franchise systems such as Bath Fitter and Window Depot USA.
- Integrations contractors use: HomeAdvisor, Angi, CraftJack, Porch, Modernize (bought leads), QuickBooks, CompanyCam, Hover, EagleView, GreenSky, Wisetack.
- Competitors: Leap, JobNimbus, MarketSharp, Improveit 360, LeadPerfection, Buildertrend, Jobber, Estimate Rocket.
- Builder Prime's own revenue stack runs on **HubSpot**. Everyone uses Claude daily.

## The role

- Builds the agents and systems the revenue org runs on. An engineering role, not RevOps.
- Stack named in the job post: **Claude API, MCP, Claude Code**, HubSpot, REST APIs and webhooks, SQL, Python or TypeScript, evals for LLM output.
- Reports to **Lindsey Hulet** (SVP of Operations). Works in lockstep with **Sean Huckstep** (CRO). Partners with **Dylan Wilkinson** (Revenue Operations Manager, owns HubSpot data rules). GTM leaders: Ryan Taylor (VP Sales), Ben Nettesheim (SVP Marketing), Margie Barclay (VP Customer Experience). Teams: Sales 18, Customer Experience 19, Marketing 6.
- Year-one goals: quick win in 15 days; by day 90 pipeline moving, shared AI infrastructure live, two-quarter roadmap; by year one more pipeline traceable in HubSpot, **faster lead response**, infrastructure others build on.
- Backlog named by the team: buying-intent signals or **lead scoring**, an **interactive tool for the website**, heat-map-driven website updates, list-building automation, **outreach to people who raise their hand**, **upgrades to the agent that answers after hours**.
- "You build, Revenue Operations runs": builds get handed to RevOps to operate.

## Interview loop

1. Intro with Larry Warren (recruiter, 30 min).
2. **Lindsey Hulet:** soft skills, culture, shaping a messy revenue problem with the people who feel it.
3. **Jonathan Weinberg:** technical depth. Bring your best build and go deep.
4. **Panel, Sean Huckstep and Ben Nettesheim:** real systems you shipped and how they held up.

Prep guide tips: lead with a build (problem, design, what broke, who uses it); show revenue fluency; have a demo ready; **talk judgment, not just speed** (testing LLM output, protecting data, token costs, what not to build); know the customer; bring an idea.

## The key idea: two kinds of leads

| Level | Buyer | Buys | Seller |
| --- | --- | --- | --- |
| Contractor's business | A homeowner | A fence | The contractor |
| **Builder Prime's business (this project)** | **A contractor** | **Builder Prime software** | Builder Prime's sales reps |

The Kitchen Table Agent works at the second level: the contractor *is* the lead. Building an agent that answers homeowners for contractors would be a product feature (Bolt CSR territory), not this role.

The irony worth saying aloud: Builder Prime sells contractors the idea that fast response wins jobs, so this project makes Builder Prime respond to its own leads just as fast.

## Why this project

It covers four backlog items at once (lead scoring, a website tool, hand-raiser follow-up, the after-hours agent upgrade), hits the year-one metric of faster lead response, uses the whole named stack, can be demoed live in three minutes, and works for every interviewer: problem shaping for Lindsey, depth for Jonathan, booked meetings for Sean and Ben.

Known weakness, owned openly: it converts existing demand rather than creating new pipeline. The roadmap slide shows a signal engine feeding new accounts into the same scoring and agent.

## The story used in the demo

Mike owns a fence company in Ohio with six crews. At 9:14pm he uses the job profit calculator, sees what slow follow-up costs him, and asks for a walkthrough. Within 60 seconds the agent has researched his company, scored him Tier A (fit 85, intent 50), replied with two times, answered "does it work with QuickBooks?" from approved product facts, booked the fencing rep, and written the score, reasons, source and response time into HubSpot.

## Ground rules

- Fake contractor data and a HubSpot developer test account only. Labelled as an interview concept, never as a Builder Prime product.
- Product claims come only from Builder Prime's public website, via `config/product-facts.yaml`.
- The repository stays private until it is shared with Builder Prime.
- This demo adds to the developer's past shipped work; it does not replace the "two real builds" the guide asks for.

## Open questions

- What does the current after-hours agent handle? Which backlog item matters most? (Ask Larry.)
- Can HubSpot's API book meetings, or do we need Cal.com? (Check in step 5.)
