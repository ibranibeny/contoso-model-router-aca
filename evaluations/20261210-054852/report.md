# Routing mode evaluation through Azure AI Gateway (2026-12-10T05:48:51.400Z)

16 prompts from `eval-set.json`, judge `gpt-sol` (same rubric, answers anonymised and shuffled). Costs are estimates from list prices; "partial" means a model without a published price answered some prompts. Scenario 1 adds a model router routing fee that the Azure pricing page doesn't publish yet; scenario 2 has no routing fee while automatic model selection is in preview.

**Recommendations**

- Scenario 1 (model router deployment, mode on the Foundry deployment): Balanced scores 1.06 points below the baseline (more than 0.5). Try Quality, then re-run.
- Scenario 2 (AI Gateway automatic selection, objective on the alias): Balanced scores 1.13 points below the baseline (more than 0.5). Try Quality, then re-run.

| Alias | Scenario | Answered | Avg judge score | p50 / p95 latency | Tokens in / out | Est. cost (USD) | Models that answered |
|---|---|---|---|---|---|---|---|
| router-balanced | 1 | 16/16 | 8.75 | 6.0 s / 17.1 s | 2156 / 12161 | 0.0153 | gpt-5.6-luna x4, grok-4-1-fast-reasoning x9, gpt-5.4-mini x3 |
| router-quality | 1 | 16/16 | 9.00 | 4.2 s / 21.2 s | 1253 / 11297 | 0.0733 | gpt-5.4-mini x2, gpt-5.6-luna x9, grok-4-1-fast-reasoning x3, gpt-5.6-sol x2 |
| router-cost | 1 | 16/16 | 8.50 | 7.8 s / 18.3 s | 2757 / 17271 | 0.0102 | grok-4-1-fast-reasoning x13, gpt-5.6-luna x3 |
| auto-balanced | 2 | 16/16 | 8.69 | 5.2 s / 35.7 s | 2307 / 18535 | 0.0125 | grok-4-1-fast-reasoning x10, gpt-5.6-luna x6 |
| auto-quality | 2 | 16/16 | 9.19 | 4.8 s / 16.7 s | 1103 / 9923 | 0.0402 | gpt-5.6-luna x12, gpt-5.6-sol x2, grok-4-1-fast-reasoning x2 |
| auto-cost | 2 | 16/16 | 8.25 | 6.4 s / 47.3 s | 2755 / 21883 | 0.0127 | gpt-5.6-luna x3, grok-4-1-fast-reasoning x13 |
| gpt-sol | baseline | 16/16 | 9.81 | 7.1 s / 25.1 s | 803 / 6989 | 0.1430 | gpt-5.6-sol x16 |

## By category

| Category | Alias | Avg score | Models |
|---|---|---|---|
| analysis | auto-balanced | 6.67 | grok-4-1-fast-reasoning x2, gpt-5.6-luna x1 |
| analysis | auto-cost | 6.67 | grok-4-1-fast-reasoning x2, gpt-5.6-luna x1 |
| analysis | auto-quality | 8.67 | gpt-5.6-luna x2, grok-4-1-fast-reasoning x1 |
| analysis | gpt-sol | 10.00 | gpt-5.6-sol x3 |
| analysis | router-balanced | 6.33 | grok-4-1-fast-reasoning x3 |
| analysis | router-cost | 7.00 | grok-4-1-fast-reasoning x3 |
| analysis | router-quality | 7.67 | gpt-5.6-luna x2, grok-4-1-fast-reasoning x1 |
| code | auto-balanced | 8.67 | gpt-5.6-luna x2, grok-4-1-fast-reasoning x1 |
| code | auto-cost | 8.67 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x2 |
| code | auto-quality | 10.00 | gpt-5.6-luna x2, gpt-5.6-sol x1 |
| code | gpt-sol | 9.67 | gpt-5.6-sol x3 |
| code | router-balanced | 9.33 | gpt-5.6-luna x2, gpt-5.4-mini x1 |
| code | router-cost | 7.00 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x2 |
| code | router-quality | 10.00 | gpt-5.6-sol x2, gpt-5.6-luna x1 |
| extraction | auto-balanced | 9.00 | gpt-5.6-luna x2 |
| extraction | auto-cost | 9.50 | grok-4-1-fast-reasoning x2 |
| extraction | auto-quality | 10.00 | gpt-5.6-luna x2 |
| extraction | gpt-sol | 10.00 | gpt-5.6-sol x2 |
| extraction | router-balanced | 8.50 | grok-4-1-fast-reasoning x2 |
| extraction | router-cost | 9.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| extraction | router-quality | 10.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| math | auto-balanced | 10.00 | grok-4-1-fast-reasoning x2 |
| math | auto-cost | 10.00 | grok-4-1-fast-reasoning x2 |
| math | auto-quality | 10.00 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x1 |
| math | gpt-sol | 10.00 | gpt-5.6-sol x2 |
| math | router-balanced | 10.00 | grok-4-1-fast-reasoning x2 |
| math | router-cost | 10.00 | grok-4-1-fast-reasoning x2 |
| math | router-quality | 10.00 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x1 |
| reasoning | auto-balanced | 9.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| reasoning | auto-cost | 4.50 | grok-4-1-fast-reasoning x2 |
| reasoning | auto-quality | 10.00 | gpt-5.6-sol x1, gpt-5.6-luna x1 |
| reasoning | gpt-sol | 9.50 | gpt-5.6-sol x2 |
| reasoning | router-balanced | 10.00 | gpt-5.6-luna x1, gpt-5.4-mini x1 |
| reasoning | router-cost | 8.00 | grok-4-1-fast-reasoning x2 |
| reasoning | router-quality | 9.50 | gpt-5.6-luna x1, gpt-5.4-mini x1 |
| simple | auto-balanced | 9.25 | grok-4-1-fast-reasoning x4 |
| simple | auto-cost | 9.50 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x3 |
| simple | auto-quality | 7.75 | gpt-5.6-luna x4 |
| simple | gpt-sol | 9.75 | gpt-5.6-sol x4 |
| simple | router-balanced | 9.00 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x2, gpt-5.4-mini x1 |
| simple | router-cost | 10.00 | grok-4-1-fast-reasoning x3, gpt-5.6-luna x1 |
| simple | router-quality | 8.00 | gpt-5.4-mini x1, gpt-5.6-luna x3 |

Judge cost: 0.3024 USD. Caveat: the judge is also the baseline model, which can favour its own answers; confirm close calls with Foundry evaluations.
