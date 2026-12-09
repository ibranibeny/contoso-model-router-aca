# Contoso model router lab: Microsoft Foundry model router behind a gateway, chat app on Azure Container Apps

A Level 400 lab that answers one practical question: **which model router mode (Balanced, Quality or Cost) should my
workload use, and where should routing happen: in Microsoft Foundry or in the gateway?**

- **Chat app** on Azure Container Apps (Node.js 24, no runtime dependencies): chat, a side-by-side mode comparison with an
  LLM judge, MAI image generation, and a live view of the routing settings.
- **Scenario 1 - Azure API Management (Basic v2)** as the AI gateway: keyless (Microsoft Entra ID in, managed identity
  out), token limits and token metrics per caller, streaming relay, one API for every model.
- **Scenario 2 - Azure AI Gateway**: model aliases with **automatic model selection** (preview), where model router ranks
  the models and the gateway serves the request from your own deployments.
- **Models**: three model router deployments on the same model subset (one per mode), GPT and Grok deployments, a
  self-hosted Qwen model, and MAI image models.
- **CI/CD** with GitHub Actions and OpenID Connect (no Azure secrets), plus **GitHub Advanced Security**: CodeQL, secret
  scanning with push protection, Dependabot, dependency review and automatic Copilot code review.

All names are fictitious (Contoso). Facts about Azure services come from Microsoft Learn (links below) and were checked on
10 December 2026; preview features are marked as preview.

## Architecture

```mermaid
flowchart LR
  U[Users] --> CA["Azure Container Apps<br/>ca-chat (chat app + BFF)"]
  CA -- "Entra token (managed identity)" --> APIM["Azure API Management<br/>Basic v2 - scenario 1"]
  CA -- "runtime key (secret)" --> AIGW["Azure AI Gateway<br/>scenario 2"]
  APIM -- "managed identity" --> F["Microsoft Foundry (East US 2)<br/>router-balanced / router-quality / router-cost<br/>gpt-sol, gpt-luna, grok-fast"]
  APIM -- "managed identity" --> M["Microsoft Foundry (East US)<br/>mai-image, mai-image-flash"]
  APIM -- "gate key" --> Q["Azure Container Apps<br/>ca-qwen (Ollama + Qwen)"]
  AIGW -- "managed identity" --> F
  F -. "model router picks" .-> P["GPT, Grok, DeepSeek, MAI models in the router pool"]
  APIM --> AI[Application Insights<br/>token metrics]
  GH[GitHub Actions] -- "OpenID Connect" --> ARM[Azure Resource Manager]
```

| Target in the app | Where it runs | What answers |
|---|---|---|
| `router-balanced`, `router-quality`, `router-cost` | Foundry model router deployments, one routing mode each, same model subset | The model the router picks per prompt (the `model` field of the response) |
| `gpt-sol` | Direct deployment of gpt-5.6-sol | Always gpt-5.6-sol. Also the quality baseline and the judge |
| `gpt-luna`, `grok-fast` | Direct deployments (gpt-5.6-luna, grok-4-1-fast-reasoning) | Always that model. Backends of the AI Gateway aliases |
| `qwen` | `ca-qwen` on Container Apps (Ollama, CPU, scales to zero) | Qwen3 4B Instruct |
| `auto-balanced`, `auto-quality`, `auto-cost` | Azure AI Gateway aliases with automatic model selection (preview) | The backend the gateway chooses after model router ranks the alias's models |
| Image tab | MAI image deployments on a second Foundry resource | MAI-Image (Flash or standard) |

### Why Qwen is self-hosted

Qwen is **not** in the model router pool (version 2025-11-18 routes across 45 models from OpenAI, Anthropic, Microsoft AI,
xAI, DeepSeek, Meta and Fireworks), and in December 2026 Foundry offers Qwen only as fine-tuning, Fireworks provisioned
throughput or managed compute, not pay-per-token. The lab therefore runs a small Qwen model on Container Apps and routes
to it at the gateway. To move it to Foundry managed compute, replace the `qwen` backend in API Management.

## Choosing Balanced, Quality or Cost

The three modes differ in how much quality the router will trade for price
([Learn: configure model router](https://learn.microsoft.com/azure/foundry/openai/how-to/model-router-configure)):

| Mode | What model router does |
|---|---|
| Balanced (default) | Considers models within a small quality range of the best model for the prompt (Learn's example: 1-2%) and picks the most cost-effective one |
| Quality | Picks the highest-quality model for the prompt and ignores cost |
| Cost | Considers a wider quality band (Learn's example: 5-6%) and picks the most cost-effective one |

Decide with data, one lever at a time ([Learn: evaluate model router](https://learn.microsoft.com/azure/foundry/openai/how-to/evaluate-model-router)):

1. Build a prompt set that looks like your real traffic (`scripts/prompts/eval-set.json` is a starting point).
2. Run **Actions > Evaluate routing modes**. It sends every prompt to the three router deployments and to the baseline
   model, scores every answer with the same rubric, and writes quality, latency, cost and the models picked per mode.
3. Start with Balanced. If Balanced falls short of the baseline's quality, try Quality. If quality is fine but the saving
   is small, try Cost. Re-run after every change; a routing mode change takes up to five minutes to apply.
4. Confirm close calls with the Foundry portal: **Build > Models > your model router deployment > Evaluation > Create**.

The **Compare modes** tab in the chat app does the same for one prompt at a time, live.

## Deploy

You need an Azure subscription where you are Owner, and this repository (or a copy of it).

1. **Bootstrap (once), in Azure Cloud Shell (Bash):**

   ```bash
   git clone https://github.com/ibranibeny/contoso-model-router-aca.git && cd contoso-model-router-aca
   bash bootstrap/bootstrap.sh
   ```

   It creates `rg-contoso-router-aca`, the identity GitHub Actions signs in as (federated credentials for the
   `production` environment and `main` only), and its roles: Contributor on the resource group, and Role Based Access
   Control Administrator restricted to four roles for managed identities.
2. **Add three repository secrets** printed by the script: `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`.
3. **Run Actions > Deploy to Azure.** About 25-40 minutes on the first run (API Management and the Qwen image take
   longest). The job summary shows the chat app URL, every deployment and the smoke test results.
4. Optional: **Evaluate routing modes**, **Capture app screenshots** (results go to the `evidence` branch).

Optional repository variables: `AZURE_RESOURCE_GROUP`, `AZURE_LOCATION` (default `eastus2`), `AZURE_MEDIA_LOCATION`
(default `eastus`), `APIM_PUBLISHER_EMAIL`.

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
| API Management Basic v2 | $150.01 a month | Includes 10M requests ([pricing](https://azure.microsoft.com/pricing/details/api-management/)) |
| Container Apps | Per second while replicas run | Both apps scale to zero. The Qwen app uses 4 vCPU and 8 GiB while it runs |
| Container Registry Basic | Monthly fixed fee | Images about 5 GB |
| Models | Per token at each model's price | gpt-5.6-luna $0.20 / $1.20, gpt-5.6-sol $4 / $20, grok-4-1-fast-reasoning $0.20 / $0.50 per 1M input / output tokens |
| Model router | Routing fee per 1M input tokens plus the selected model's usage | The fee isn't shown on the Azure pricing page for this region as of 10 Dec 2026; set `ROUTER_FEE_PER_1M_INPUT` in the app when you know it |
| Azure AI Gateway | Own charges, pricing "coming soon" on the pricing page | No model router fee while automatic model selection is in preview |

Run **Actions > Destroy lab resources** (type `DELETE`) when you're done.

## Known limits (test them before you rely on them)

- Per-request routing controls (`routing_config` with the `Foundry-Features: ModelRouterControls=V1Preview` header) are
  in preview. The header also turns on session affinity, so the gateway sends it only when an override is asked for.
- Azure AI Gateway is generally available; automatic model selection and the `az aigateway` CLI are in preview. The
  deploy job for scenario 2 is allowed to fail without blocking scenario 1, and it keeps the CLI output as an artifact.
- MAI-Image-2.7 regions aren't listed on Learn yet: the lab uses East US and falls back to MAI-Image-2.6.
- Models a subscription can't use yet are removed from the router subset automatically; the deploy log says which.

## Repository layout

| Path | What |
|---|---|
| `app/` | Chat app and backend for frontend, `gate.mjs` for the Qwen app, tests (`npm test`) |
| `qwen/` | Ollama image with the Qwen model baked in |
| `infra/` | Bicep: `main.bicep`, modules, API Management policies |
| `bootstrap/` | One-time resource group + GitHub identity (Bicep and script) |
| `scripts/` | Model deployments, AI Gateway setup, image build, smoke tests, evaluation, screenshots, cleanup |
| `.github/` | Workflows, Dependabot, CODEOWNERS, Copilot instructions |
