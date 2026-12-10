// Runtime settings, read once from environment variables (set by infra/modules/apps.bicep).
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);
const trim = (v) => (v || '').replace(/\/+$/, '');

// Every chat model is an alias on Azure AI Gateway (the "model" value the app sends).
//   scenario 1  model router deployments in Microsoft Foundry: the routing mode is a setting of the deployment
//   scenario 2  automatic model selection on the gateway (preview): the objective is a setting of the alias
//   scenario 0  direct models, shown in both scenarios (baselines, the judge, the self-hosted Qwen)
export const CATALOG = [
  { id: 'router-balanced', label: 'Model router deployment - Balanced', kind: 'router', scenario: 1, mode: 'balanced' },
  { id: 'router-quality', label: 'Model router deployment - Quality', kind: 'router', scenario: 1, mode: 'quality' },
  { id: 'router-cost', label: 'Model router deployment - Cost', kind: 'router', scenario: 1, mode: 'cost' },
  { id: 'auto-balanced', label: 'Gateway automatic selection - Balanced', kind: 'auto', scenario: 2, mode: 'balanced' },
  { id: 'auto-quality', label: 'Gateway automatic selection - Quality', kind: 'auto', scenario: 2, mode: 'quality' },
  { id: 'auto-cost', label: 'Gateway automatic selection - Cost', kind: 'auto', scenario: 2, mode: 'cost' },
  { id: 'gpt-sol', label: 'GPT-5.6 sol (direct, quality baseline)', kind: 'model', scenario: 0 },
  { id: 'gpt-luna', label: 'GPT-5.6 luna (direct, low cost)', kind: 'model', scenario: 0 },
  { id: 'grok-fast', label: 'Grok 4.1 fast reasoning (direct)', kind: 'model', scenario: 0 },
  { id: 'qwen', label: 'Qwen3 4B (self-hosted on Container Apps)', kind: 'selfhosted', scenario: 0 }
];

// The aliases the deployment created (AIGW_TARGETS), in catalog order; unknown aliases are offered as direct models.
export function targetsFrom(wanted) {
  if (wanted.length === 0) return CATALOG.map((t) => ({ ...t }));
  const known = CATALOG.filter((t) => wanted.includes(t.id)).map((t) => ({ ...t }));
  const extra = wanted.filter((id) => !CATALOG.some((t) => t.id === id))
    .map((id) => ({ id, label: `Alias ${id}`, kind: 'model', scenario: 0 }));
  return [...known, ...extra];
}

export function loadConfig(env = process.env) {
  const base = trim(env.AIGW_BASE);
  return {
    port: Number(env.PORT || 8080),
    version: env.APP_VERSION || 'dev',
    gateway: {
      enabled: Boolean(base),
      base,
      id: env.AIGW_ID || '',
      tokenResource: env.AIGW_TOKEN_RESOURCE || 'https://ai.gateway.azure.com',
      targets: targetsFrom(list(env.AIGW_TARGETS))
    },
    media: {
      endpoint: trim(env.MEDIA_ENDPOINT),
      tokenResource: 'https://cognitiveservices.azure.com'
    },
    arm: {
      base: trim(env.ARM_BASE) || 'https://management.azure.com',
      tokenResource: 'https://management.azure.com',
      foundryId: env.FOUNDRY_ID || '',
      mediaId: env.MEDIA_ID || '',
      gatewayId: env.AIGW_ID || ''
    },
    identityClientId: env.AZURE_CLIENT_ID || '',
    judgeTarget: env.JUDGE_TARGET || 'gpt-sol',
    routerFeePer1MInput: env.ROUTER_FEE_PER_1M_INPUT === undefined || env.ROUTER_FEE_PER_1M_INPUT === ''
      ? null
      : Number(env.ROUTER_FEE_PER_1M_INPUT),
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS || 170000)
  };
}
