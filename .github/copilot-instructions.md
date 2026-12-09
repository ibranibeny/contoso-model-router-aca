# Copilot instructions (also used by Copilot code review)

This repository is a public lab: a chat app on Azure Container Apps calls Microsoft Foundry model router deployments
(Balanced, Quality, Cost), GPT, Grok, a self-hosted Qwen and MAI image models through a gateway: Azure API Management
(scenario 1) or Azure AI Gateway (scenario 2). Names are fictitious (Contoso).

When you review or write code here, check these first:

## Security
- No keys or secrets in code, templates, logs or job summaries. Foundry resources keep `disableLocalAuth: true`;
  callers use Microsoft Entra ID (managed identities, GitHub OpenID Connect). The only shared secrets are the Qwen gate
  key and the AI Gateway runtime key, and both live in Container Apps secrets and API Management named values.
- Browser code renders model output with `textContent` only. Never `innerHTML`, `insertAdjacentHTML` or `eval`.
- Every value from the browser is validated in `app/lib/validate.mjs` before it reaches a gateway.
- Role assignments stay least-privilege. The pipeline identity may only assign AcrPull, Cognitive Services OpenAI User,
  Cognitive Services User and Azure AI User to service principals (ABAC condition in `bootstrap/`).

## API Management policies (`infra/policies/`)
- Operations that stream must not read the response body in `outbound` (it buffers the stream).
- Send `Foundry-Features: ModelRouterControls=V1Preview` only when a per-request override is asked for: the header also
  turns on session affinity.
- Keep `llm-token-limit` and `llm-emit-token-metric` on every model operation.

## Infrastructure and workflows
- Bicep only (no ARM JSON in pull requests). Model deployments live in `scripts/models.sh` because the router pool
  differs by region and subscription.
- Workflows: least-privilege `permissions`, `persist-credentials: false` unless the job pushes, untrusted inputs passed
  through `env:` (never `${{ }}` inside `run:`), third-party actions pinned to a full commit SHA where possible.

## Claims in docs
- Every product statement needs a Microsoft Learn source. Mark preview features as preview. Don't state prices that the
  Azure pricing pages don't publish.
