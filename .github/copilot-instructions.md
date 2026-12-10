# Copilot instructions (also used by Copilot code review)

This repository is a public lab: a chat app on Azure Container Apps calls Microsoft Foundry model router deployments
(Balanced, Quality, Cost; scenario 1) and Azure AI Gateway aliases with automatic model selection (scenario 2), plus GPT,
Grok, a self-hosted Qwen and MAI image models. Azure AI Gateway is the only gateway (no API Management). Names are
fictitious (Contoso).

When you review or write code here, check these first:

## Security
- No keys or secrets in code, templates, logs or job summaries. Foundry resources keep `disableLocalAuth: true`;
  callers use Microsoft Entra ID (managed identities, GitHub OpenID Connect), also toward Azure AI Gateway (no runtime
  API keys). The only shared secret is the Qwen gate key: a Container Apps secret and the custom provider's header.
- Browser code renders model output with `textContent` only. Never `innerHTML`, `insertAdjacentHTML` or `eval`.
- Every value from the browser is validated in `app/lib/validate.mjs` before it reaches the gateway.
- Role assignments stay least-privilege. The pipeline identity may only assign AcrPull, Cognitive Services OpenAI User,
  Cognitive Services User, Azure AI User, AI Gateway Models User and Reader to service principals (ABAC condition in
  `bootstrap/`).

## Azure AI Gateway (`infra/modules/aigateway*.bicep`, API version 2026-11-01)
- Every alias keeps a `tokenLimit` policy per caller identity.
- Aliases with automatic model selection only list backends whose `selectorModelName` is in the model router pool, and
  only allow the `objective` per-request override.
- A custom provider takes exactly one secret header; reads never return it, so every deployment sends it again.

## Infrastructure and workflows
- Bicep only (no ARM JSON in pull requests). Model deployments live in `scripts/models.sh` because the router pool
  differs by region and subscription.
- Workflows: least-privilege `permissions`, `persist-credentials: false` unless the job pushes, untrusted inputs passed
  through `env:` (never `${{ }}` inside `run:`), third-party actions pinned to a full commit SHA where possible.

## Claims in docs
- Every product statement needs a Microsoft Learn or Azure AI Gateway documentation source. Mark preview features as
  preview. Don't state prices that the Azure pricing pages don't publish.
