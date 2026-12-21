# config

Files Revenue Operations and Marketing can edit without a code change (D-005). Each is validated on start and in CI, and fails loudly on a mistake (D-017).

| File | What it holds | Step |
| --- | --- | --- |
| `scoring.yaml` | Disqualify, fit and intent rules, and tiers | 2 |
| `calculator.yaml` | Job profit calculator assumptions, labelled as assumptions (D-025) | 3 |
| `product-facts.yaml` | Approved product claims, each with its quote and builderprime.com page (D-046) | 7 |
