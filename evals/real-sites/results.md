# Real-site eval (D-067)

Does fact extraction work on real contractor websites, not just the fake ones in suite 2?

**How:** 17 real public websites, read once with the agent's own safe reader (homepage plus up to two about or contact pages, robots.txt respected). Each was hand-labelled by reading the saved text, then graded with suite 2's rules: a fact not stated on the page must come back unknown, and saying anything else counts as invented. Bar: at least 90% correct and 0 invented.

**Privacy:** reading only. Nothing went to HubSpot, email or the leads table. The sites' content and labels stay in `evals/real-sites/local/` (git-ignored); this page holds totals only, with no business names.

| Sites | Count |
| --- | --- |
| Contractors (fencing 4, roofing 3, windows 2, flooring 2, remodelling 2, siding 1, one-day-bath franchise location 1) | 15 |
| Not contractors (a homeowner DIY blog, a DIY magazine) | 2 |
| Could not be read | 0 (5 before the page-size fix, 4 before the robots.txt fix) |

## Results

| Run | Facts correct | Invented | Stated facts found | Bad AI answers thrown out by code | Cost |
| --- | --- | --- | --- | --- | --- |
| Before fixes | 114 / 119 (95.8%) | **3** | 55 / 57 | 3 | $0.02 |
| After fixes, run 1 | 114 / 119 (95.8%) | 0 | 52 / 57 | 10 | $0.02 |
| After fixes, run 2 | 114 / 119 (95.8%) | 0 | 52 / 57 | 14 | $0.02 |
| After fixes, run 3 | 110 / 119 (92.4%) | 0 | 48 / 57 | 9 | $0.02 |
| Live re-read, same day | 114 / 119 (95.8%) | **1** | 53 / 57 | 9 | $0.02 |
| After the franchise-comparison fix, run 1 | 115 / 119 (96.6%) | 0 | 53 / 57 | 8 | $0.02 |
| After the franchise-comparison fix, run 2 | 114 / 119 (95.8%) | 0 | 52 / 57 | 8 | $0.02 |
| After the franchise-comparison fix, run 3 | 117 / 119 (98.3%) | 0 | 55 / 57 | 7 | $0.02 |

| Main-trade prompt line, run 3 | 115 / 119 (96.6%) | **1** | 54 / 57 | 7 | $0.02 |
| After the "not a franchise" code check, run 1 | 116 / 119 (97.5%) | 0 | 54 / 57 | 4 | $0.02 |
| After the "not a franchise" code check, run 2 | 115 / 119 (96.6%) | 0 | 53 / 57 | 6 | $0.02 |
| After the "not a franchise" code check, run 3 | 113 / 119 (95.0%) | 0 | 51 / 57 | 7 | $0.02 |
| Entities decoded, fresh live read, run 1 | 116 / 119 (97.5%) | 0 | 54 / 57 | 7 | $0.02 |
| Entities decoded, fresh live read, run 2 | 116 / 119 (97.5%) | 0 | 54 / 57 | 6 | $0.02 |
| Entities decoded, fresh live read, run 3 | 117 / 119 (98.3%) | 0 | 55 / 57 | 8 | $0.02 |

All runs after the latest fixes pass, including on a fresh live read of all 17 sites. Suite 2 on the fake sites still passes (98.2%, 0 invented).

## What it found (all fixed, each with a regression test)

1. **Pages over 300 KB were refused.** Real homepages measured 345 KB to 1 MB, so a third of real leads would have had no facts at all. Pages are now cut at 2 MB instead of refused.
2. **The robots.txt reader was too strict** (its own first version): a "don't crawl search pages" rule read as "don't crawl anything".
3. **Three invented facts:** a per-job "one crew" read as the company's crew count; a franchisee given the whole brand's "200+ showrooms"; "not a franchise" claimed without evidence. Fixed with a code check (franchise answers must quote franchising) and two prompt lines.
4. **"Suite #1" counted as one location.** Numbers inside addresses no longer count.
5. **A comparison read as "not a franchise"** (found on a live re-read): "plan differently than a national franchise" is not the site saying it is not one. A prompt line made it rarer; a code check (a negative word right before "franchise") stopped it.
7. **Leftover web codes** such as `&middot;` and `&raquo;` (160 on the real pages) reached the model as raw text. The common ones are now decoded; none are left on a fresh read.
6. **A fence company called "other"** because it also builds decks. The main trade is now the one the site names itself by; that site is right on every run since.

## Known limits

- 17 sites, labelled by one person: a sanity check, not a benchmark.
- The AI still wobbles a little between runs (95 to 97.5%); misses are facts left unknown, never invented.
- Misses are the safe failure: when the code throws out an answer, the fact becomes unknown with the reason, and the score is lower, never inflated.

Run it locally: `node --env-file=.env apps/worker/src/bin/eval-real-sites.ts snapshot`, then `… run` (needs `evals/real-sites/local/sites.yaml` and `labels.yaml`).
