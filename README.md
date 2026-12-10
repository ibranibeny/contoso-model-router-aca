# Contoso model router lab: Microsoft Foundry model router behind Azure AI Gateway, chat app on Azure Container Apps

A Level 400 lab that answers one practical question: **which routing mode (Balanced, Quality or Cost) should my workload
use, and where should the routing decision live: in a Microsoft Foundry model router deployment, or on an Azure AI
Gateway alias?**

- **Chat app** on Azure Container Apps (Node.js 24, no runtime dependencies): chat, a side-by-side comparison with an LLM
  judge, MAI image generation, and a live view of where every mode and objective is set.
- **Azure AI Gateway is the only gateway** (no API Management). The app calls it keylessly with its managed identity
  (Microsoft Entra token, role *AI Gateway Models User*); the gateway calls Foundry with its own managed identity.
- **Scenario 1 - model router deployments behind gateway aliases:** `router-balanced`, `router-quality`, `router-cost`
  point to three Foundry model router deployments on the same model subset. The mode is a setting of each deployment.
- **Scenario 2 - automatic model selection on gateway aliases (preview):** `auto-balanced`, `auto-quality`, `auto-cost`
  sit in front of your own GPT and Grok deployments. Model router ranks the alias's models for each prompt and the
  gateway calls the winner. The objective is a setting of the alias.
- **Models:** GPT (gpt-5.6-sol, gpt-5.6-luna), Grok (grok-4-1-fast-reasoning), a self-hosted Qwen behind a custom model
  provider, and MAI image models.
- **CI/CD** with GitHub Actions and OpenID Connect (no Azure secrets), plus **GitHub Advanced Security**: CodeQL, secret
  scanning with push protection, Dependabot, dependency review and automatic Copilot code review.

All names are fictitious (Contoso). Facts about Azure services come from Microsoft Learn and the Azure AI Gateway
documentation and labs, checked on 10 December 2026; preview features are marked as preview.

## Architecture

```mermaid
flowchart LR
  U[Users] --> CA["Azure Container Apps<br/>ca-chat (chat app + BFF)"]
  CA -- "Entra token, managed identity<br/>AI Gateway Models User" --> GW["Azure AI Gateway<br/>aliases + token limits"]
  GW -- "router-* aliases<br/>gateway managed identity" --> R["Foundry model router deployments<br/>router-balanced / router-quality / router-cost<br/>(mode set on the deployment)"]
  GW -- "auto-* aliases (preview)<br/>model router ranks, gateway calls" --> D["Foundry deployments<br/>gpt-sol, gpt-luna, grok-fast"]
  GW -- "qwen alias, custom provider<br/>gate key held by the gateway" --> Q["Azure Container Apps<br/>ca-qwen (Ollama + Qwen)"]
  R -. "picks from its subset" .-> D
  CA -- "Entra token, managed identity<br/>(image generation isn't a gateway API)" --> M["Foundry (East US)<br/>mai-image, mai-image-flash"]
  GH[GitHub Actions] -- "OpenID Connect" --> ARM[Azure Resource Manager]
```

| Alias (the `model` value) | Behind it | Where the mode is set | What answers |
|---|---|---|---|
| `router-balanced`, `router-quality`, `router-cost` | One Foundry model router deployment each, same model subset | On the Foundry deployment (`properties.routing.mode`) | The model the router picks per prompt (`model` field of the response) |
| `auto-balanced`, `auto-quality`, `auto-cost` | gpt-luna, gpt-sol, grok-fast with automatic model selection (preview) | On the gateway alias (`autoModelSelection.objective`) | Your own deployment of the model that model router ranks first (`x-ms-served-model`, `x-ms-model-router-model`, `x-ms-model-router-mode` headers) |
| `gpt-sol` | Direct deployment of gpt-5.6-sol | - | Always gpt-5.6-sol. Also the quality baseline and the judge |
| `gpt-luna`, `grok-fast` | Direct deployments | - | Always that model |
| `qwen` | Custom model provider -> `ca-qwen` on Container Apps | - | Qwen3 4B Instruct (CPU, scales to zero) |
| Image tab | MAI image deployments on a second Foundry resource, called directly by the app | - | MAI-Image (Flash or standard) |

### Why two scenarios

Both put the gateway's controls (Entra ID access, token limits, telemetry) in front of the models. They differ in who
serves the request and where you change the mode ([Learn: use model router with AI Gateway](https://learn.microsoft.com/azure/foundry/openai/how-to/model-router-ai-gateway)):

| | Scenario 1: model router deployment | Scenario 2: AI Gateway automatic model selection |
|---|---|---|
| Models that can be chosen | The router's model pool or your subset of it | The models behind the alias, from any provider, if model router supports them |
| Who serves the request | The model router deployment in Foundry | Always one of your backends |
| Change the mode | Foundry deployment (REST or portal) | Edit the alias (portal or `autoModelSelection.objective`); applies to the next request |
| Billing | Routing fee per 1M input tokens plus the selected model | AI Gateway charges plus your backends; no routing fee during the preview |
| Status | Model router 2025-11-18 is generally available | Automatic model selection is in preview |

### Why Qwen is self-hosted and not routed

Qwen is **not** in the model router pool, and in December 2026 Foundry offers Qwen only as fine-tuning, Fireworks
provisioned throughput or managed compute, not pay-per-token. The lab runs a small Qwen model on Container Apps and
publishes it on the gateway as a custom model provider behind its own alias.

## Choosing Balanced, Quality or Cost

| Mode / objective | What model router does |
|---|---|
| Balanced (default) | Considers models within a small quality range of the best model for the prompt (Learn's example: 1-2%) and picks the most cost-effective one |
| Quality | Picks the highest-quality model for the prompt and ignores cost |
| Cost | Considers a wider quality band (Learn's example: 5-6%) and picks the most cost-effective one |

Decide with data, one lever at a time ([Learn: evaluate model router](https://learn.microsoft.com/azure/foundry/openai/how-to/evaluate-model-router)):

1. Build a prompt set that looks like your real traffic (`scripts/prompts/eval-set.json` is a starting point).
2. Run **Actions > Evaluate routing modes**. It sends every prompt through the gateway to the three `router-*` aliases,
   the three `auto-*` aliases and the baseline, scores every answer with the same rubric, and writes quality, latency,
   cost and the models picked per mode.
3. Start with Balanced. If Balanced falls short of the baseline's quality, try Quality. If quality is fine but the saving
   is small, try Cost. Re-run after every change. A routing mode change on a model router deployment takes up to five
   minutes to apply; an alias objective change applies to the next request.
4. Confirm close calls in the Foundry portal: **Build > Models > your model router deployment > Evaluation > Create**.

## Deploy

You need an Azure subscription where you are Owner, and this repository (or a copy of it).

1. **Bootstrap (once), in Azure Cloud Shell (Bash):**

   ```bash
   git clone https://github.com/ibranibeny/contoso-model-router-aca.git && cd contoso-model-router-aca
   bash bootstrap/bootstrap.sh
   ```

   It creates `rg-contoso-router-aca`, the identity GitHub Actions signs in as (federated credentials for the
   `production` environment and `main` only) and its roles: Contributor on the resource group, Role Based Access Control
   Administrator restricted to six roles for managed identities, and AI Gateway Models User for smoke tests. It also
   makes sure the Azure AI Gateway data plane app is known to your tenant, so managed identities get gateway tokens.
2. **Add three repository secrets** printed by the script: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`.
3. **Run Actions > Deploy to Azure.** About 25-40 minutes on the first run (the gateway activation and the Qwen image
   take longest). The job summary shows the chat app URL, every deployment, the aliases and the smoke test results.
4. Optional: **Evaluate routing modes**, **Capture app screenshots** (results go to the `evidence` branch).

Optional repository variables: `AZURE_RESOURCE_GROUP`, `AZURE_LOCATION` (default `eastus2`), `AZURE_MEDIA_LOCATION`
(default `eastus`).

## GitHub Advanced Security in this repository

| Feature | Where |
|---|---|
| Code scanning (CodeQL, JavaScript/TypeScript and GitHub Actions, security-extended) | `.github/workflows/codeql.yml` |
| Dependency review on pull requests (fails on moderate or above, comments on failure) | `.github/workflows/dependency-review.yml` |
| Dependabot version updates (npm, Docker base images, GitHub Actions) | `.github/dependabot.yml` |
| Dependabot alerts and security updates, secret scanning, push protection | Settings > Advanced Security |
| Automatic Copilot code review, required checks, CodeQL merge protection | Ruleset on `main` |

## What it costs (list prices, USD)

| Item | Price | Notes |
|---|---|---|
| Azure AI Gateway | Own charges; the AI Gateway section of the [API Management pricing page](https://azure.microsoft.com/pricing/details/api-management/) says "Pricing details are coming soon" (10 Dec 2026) | No model router fee while automatic model selection is in preview |
| Container Apps | Per second while replicas run | Both apps scale to zero. The Qwen app uses 4 vCPU and 8 GiB while it runs |
| Container Registry Basic | Monthly fixed fee | Images about 5 GB |
| Models | Per token at each model's price | gpt-5.6-luna $0.20 / $1.20, gpt-5.6-sol $4 / $20, grok-4-1-fast-reasoning $0.20 / $0.50 per 1M input / output tokens |
| Model router (scenario 1) | Routing fee per 1M input tokens plus the selected model's usage | The fee isn't shown on the Azure pricing page for this region as of 10 Dec 2026; set `ROUTER_FEE_PER_1M_INPUT` in the app when you know it |

Run **Actions > Destroy lab resources** (type `DELETE`) when you're done.

## Known limits (test them before you rely on them)

- Automatic model selection is in preview. Parameters aren't adapted: a parameter that the chosen model doesn't
  support returns an error, so send only parameters every model behind the alias supports. Requests must be text.
- The per-request objective (`auto_model_selection.objective`) works only because the `auto-*` aliases allow the
  `objective` override.
- Image generation isn't one of the gateway's model APIs (chat completions, responses, messages, embeddings), so the
  app calls the MAI image deployments directly, still keyless.
- MAI-Image-2.7 regions aren't listed on Learn yet: the lab uses East US and falls back to MAI-Image-2.6.
- Models a subscription can't use yet are removed from the router subset automatically; the deploy log says which.

## Repository layout

| Path | What |
|---|---|
| `app/` | Chat app and backend for frontend, `gate.mjs` for the Qwen app, tests (`npm test`) |
| `qwen/` | Ollama image with the Qwen model baked in |
| `infra/` | Bicep: `main.bicep`; modules for Foundry, Azure AI Gateway (gateway, providers, models, aliases), Container Apps |
| `bootstrap/` | One-time resource group + GitHub identity (Bicep and script) |
| `scripts/` | Model deployments, image build, smoke tests, evaluation, screenshots, cleanup |
| `.github/` | Workflows, Dependabot, CODEOWNERS, Copilot instructions |
