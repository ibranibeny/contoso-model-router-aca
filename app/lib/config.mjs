// Runtime settings, read once from environment variables (set by infra/modules/apps.bicep).
const list = (v) => (v || '').split(',').map((s) => s.trim()).filter(Boolean);

export const APIM_TARGETS = [
  { id: 'router-balanced', label: 'Model router - Balanced', kind: 'router', mode: 'balanced' },
  { id: 'router-quality', label: 'Model router - Quality', kind: 'router', mode: 'quality' },
  { id: 'router-cost', label: 'Model router - Cost', kind: 'router', mode: 'cost' },
  { id: 'gpt-sol', label: 'GPT (direct, quality baseline)', kind: 'model' },
  { id: 'gpt-luna', label: 'GPT (direct, low cost)', kind: 'model' },
  { id: 'grok-fast', label: 'Grok (direct)', kind: 'model' },
  { id: 'qwen', label: 'Qwen (self-hosted on Container Apps)', kind: 'selfhosted' }
];

export function loadConfig(env = process.env) {
  const apimBase = (env.APIM_BASE || '').replace(/\/+$/, '');
  const aigwBase = (env.AIGW_BASE || '').replace(/\/+$/, '');
  const aigwTargets = list(env.AIGW_TARGETS);
  return {
    port: Number(env.PORT || 8080),
    version: env.APP_VERSION || 'dev',
    apim: {
      enabled: Boolean(apimBase),
      base: apimBase,
      tokenResource: env.APIM_TOKEN_RESOURCE || 'https://cognitiveservices.azure.com',
      targets: APIM_TARGETS
    },
    aigw: {
      enabled: Boolean(aigwBase) && aigwTargets.length > 0,
      base: aigwBase,
      apiKey: env.AIGW_API_KEY || '',
      keyHeader: (env.AIGW_KEY_HEADER || 'authorization').toLowerCase(),
      targets: aigwTargets.map((id) => ({
        id,
        label: id.startsWith('auto-') ? `AI Gateway alias ${id} (automatic model selection)` : `AI Gateway alias ${id}`,
        kind: id.startsWith('auto-') ? 'auto' : 'alias'
      }))
    },
    identityClientId: env.AZURE_CLIENT_ID || '',
    judgeTarget: env.JUDGE_TARGET || 'gpt-sol',
    routerFeePer1MInput: env.ROUTER_FEE_PER_1M_INPUT === undefined || env.ROUTER_FEE_PER_1M_INPUT === ''
      ? null
      : Number(env.ROUTER_FEE_PER_1M_INPUT),
    upstreamTimeoutMs: Number(env.UPSTREAM_TIMEOUT_MS || 170000)
  };
}
