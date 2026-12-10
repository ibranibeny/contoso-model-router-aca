# Routing mode evaluation through Azure AI Gateway (2026-12-10T04:50:31.871Z)

16 prompts from `eval-set.json`, judge `gpt-sol` (same rubric, answers anonymised and shuffled). Costs are estimates from list prices; "partial" means a model without a published price answered some prompts. Scenario 1 adds a model router routing fee that the Azure pricing page doesn't publish yet; scenario 2 has no routing fee while automatic model selection is in preview.

**Recommendations**

- Scenario 1 (model router deployment, mode on the Foundry deployment): Balanced scores 0.60 points below the baseline (more than 0.5). Try Quality, then re-run.
- Scenario 2 (AI Gateway automatic selection, objective on the alias): Balanced scores 0.93 points below the baseline (more than 0.5). Try Quality, then re-run.

| Alias | Scenario | Answered | Avg judge score | p50 / p95 latency | Tokens in / out | Est. cost (USD) | Models that answered |
|---|---|---|---|---|---|---|---|
| router-balanced | 1 | 16/16 | 9.00 | 4.2 s / 34.0 s | 2305 / 7136 | 0.0087 | grok-4-1-fast-reasoning x10, gpt-5.6-luna x5, gpt-5.4-mini x1 |
| router-quality | 1 | 16/16 | 9.07 | 4.3 s / 21.2 s | 1103 / 9191 | 0.0719 | gpt-5.6-luna x9, gpt-5.4-mini x3, grok-4-1-fast-reasoning x2, gpt-5.6-sol x2 |
| router-cost | 1 | 16/16 | 8.80 | 4.5 s / 49.3 s | 2606 / 4934 | 0.0035 | gpt-5.6-luna x4, grok-4-1-fast-reasoning x12 |
| auto-balanced | 2 | 16/16 | 8.67 | 4.5 s / 55.8 s | 2306 / 6323 | 0.0055 | grok-4-1-fast-reasoning x10, gpt-5.6-luna x6 |
| auto-quality | 2 | 16/16 | 8.93 | 3.6 s / 14.3 s | 1103 / 7778 | 0.0360 | gpt-5.6-luna x12, gpt-5.6-sol x2, grok-4-1-fast-reasoning x2 |
| auto-cost | 2 | 16/16 | 9.27 | 4.0 s / 14.0 s | 1854 / 7999 | 0.0089 | grok-4-1-fast-reasoning x7, gpt-5.6-luna x9 |
| gpt-sol | baseline | 16/16 | 9.60 | 4.2 s / 16.9 s | 803 / 7472 | 0.1527 | gpt-5.6-sol x16 |

## By category

| Category | Alias | Avg score | Models |
|---|---|---|---|
| analysis | auto-balanced | 8.33 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x2 |
| analysis | auto-cost | 8.67 | gpt-5.6-luna x2, grok-4-1-fast-reasoning x1 |
| analysis | auto-quality | 8.67 | gpt-5.6-luna x2, grok-4-1-fast-reasoning x1 |
| analysis | gpt-sol | 9.67 | gpt-5.6-sol x3 |
| analysis | router-balanced | 9.00 | gpt-5.6-luna x2, grok-4-1-fast-reasoning x1 |
| analysis | router-cost | 7.00 | grok-4-1-fast-reasoning x2, gpt-5.6-luna x1 |
| analysis | router-quality | 8.00 | gpt-5.6-luna x2, grok-4-1-fast-reasoning x1 |
| code | auto-balanced | 7.50 | grok-4-1-fast-reasoning x2, gpt-5.6-luna x1 |
| code | auto-cost | 10.00 | gpt-5.6-luna x3 |
| code | auto-quality | 9.50 | gpt-5.6-luna x2, gpt-5.6-sol x1 |
| code | gpt-sol | 9.50 | gpt-5.6-sol x3 |
| code | router-balanced | 7.00 | grok-4-1-fast-reasoning x3 |
| code | router-cost | 7.50 | grok-4-1-fast-reasoning x3 |
| code | router-quality | 9.00 | gpt-5.6-sol x2, gpt-5.6-luna x1 |
| extraction | auto-balanced | 10.00 | gpt-5.6-luna x2 |
| extraction | auto-cost | 10.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| extraction | auto-quality | 10.00 | gpt-5.6-luna x2 |
| extraction | gpt-sol | 10.00 | gpt-5.6-sol x2 |
| extraction | router-balanced | 10.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| extraction | router-cost | 10.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| extraction | router-quality | 10.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| math | auto-balanced | 10.00 | grok-4-1-fast-reasoning x2 |
| math | auto-cost | 10.00 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x1 |
| math | auto-quality | 10.00 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x1 |
| math | gpt-sol | 10.00 | gpt-5.6-sol x2 |
| math | router-balanced | 10.00 | grok-4-1-fast-reasoning x2 |
| math | router-cost | 10.00 | grok-4-1-fast-reasoning x2 |
| math | router-quality | 10.00 | gpt-5.6-luna x1, gpt-5.4-mini x1 |
| reasoning | auto-balanced | 7.00 | grok-4-1-fast-reasoning x1, gpt-5.6-luna x1 |
| reasoning | auto-cost | 8.00 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x1 |
| reasoning | auto-quality | 9.50 | gpt-5.6-sol x1, gpt-5.6-luna x1 |
| reasoning | gpt-sol | 9.00 | gpt-5.6-sol x2 |
| reasoning | router-balanced | 7.00 | grok-4-1-fast-reasoning x1, gpt-5.4-mini x1 |
| reasoning | router-cost | 8.50 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x1 |
| reasoning | router-quality | 9.50 | gpt-5.6-luna x1, gpt-5.4-mini x1 |
| simple | auto-balanced | 9.00 | grok-4-1-fast-reasoning x3, gpt-5.6-luna x1 |
| simple | auto-cost | 9.25 | grok-4-1-fast-reasoning x3, gpt-5.6-luna x1 |
| simple | auto-quality | 7.50 | gpt-5.6-luna x4 |
| simple | gpt-sol | 9.50 | gpt-5.6-sol x4 |
| simple | router-balanced | 10.00 | grok-4-1-fast-reasoning x2, gpt-5.6-luna x2 |
| simple | router-cost | 9.75 | gpt-5.6-luna x1, grok-4-1-fast-reasoning x3 |
| simple | router-quality | 8.75 | gpt-5.6-luna x3, gpt-5.4-mini x1 |

Judge cost: 0.3145 USD. Caveat: the judge is also the baseline model, which can favour its own answers; confirm close calls with Foundry evaluations.
