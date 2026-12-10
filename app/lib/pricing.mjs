// Estimated model cost per request, from list prices (USD per 1M tokens, Global Standard).
// Source: Azure pricing pages for Azure OpenAI, Grok and DeepSeek in Microsoft Foundry, read on 10 Dec 2026.
// A null price means the page did not publish one; the estimate is then reported as unknown, never guessed.
export const PRICES = {
  'gpt-5.6-luna': { input: 0.20, cachedInput: 0.02, output: 1.20 },
  'gpt-5.6-sol': { input: 4.00, cachedInput: null, output: 20.00 },
  'gpt-5.4-mini': { input: 0.75, cachedInput: null, output: 4.50 },
  'grok-4-1-fast-reasoning': { input: 0.20, cachedInput: null, output: 0.50 },
  'DeepSeek-V3.2': { input: 0.58, cachedInput: null, output: 1.68 },
  'mai-code-2-flash': null,
  'qwen': { input: 0, cachedInput: 0, output: 0, note: 'Self-hosted: you pay for the container replica, not per token.' }
};

const DATE_SUFFIX = /-\d{4}-\d{2}-\d{2}$/;

// "gpt-5.6-luna-2026-07-09" or "gpt-5.6-luna@2026-07-09" (AI Gateway headers) -> "gpt-5.6-luna";
// "grok-4.1-fast-reasoning" -> "grok-4-1-fast-reasoning"; qwen tags -> "qwen".
export function normalizeModel(model) {
  if (!model || typeof model !== 'string') return '';
  let m = model.trim().replace(/@.*$/, '').replace(DATE_SUFFIX, '');
  if (/^qwen/i.test(m)) return 'qwen';
  if (/^grok-4\.1-fast-reasoning$/i.test(m)) m = 'grok-4-1-fast-reasoning';
  const exact = Object.keys(PRICES).find((k) => k.toLowerCase() === m.toLowerCase());
  return exact || m;
}

export function priceFor(model) {
  const key = normalizeModel(model);
  return Object.prototype.hasOwnProperty.call(PRICES, key) ? PRICES[key] : null;
}

// usage: OpenAI-style usage object. Returns { usd, known, model, routerFeeUsd }.
export function estimateCost(model, usage, { routerFeePer1MInput = null, viaRouter = false } = {}) {
  const p = priceFor(model);
  const promptTokens = Number(usage?.prompt_tokens || 0);
  const completionTokens = Number(usage?.completion_tokens || 0);
  const cached = Number(usage?.prompt_tokens_details?.cached_tokens || 0);
  let routerFeeUsd = null;
  if (viaRouter && typeof routerFeePer1MInput === 'number' && Number.isFinite(routerFeePer1MInput)) {
    routerFeeUsd = (promptTokens * routerFeePer1MInput) / 1e6;
  }
  if (!p) return { usd: null, known: false, model: normalizeModel(model), routerFeeUsd };
  const cachedPrice = typeof p.cachedInput === 'number' ? p.cachedInput : p.input;
  const fresh = Math.max(0, promptTokens - cached);
  const usd = (fresh * p.input + cached * cachedPrice + completionTokens * p.output) / 1e6 + (routerFeeUsd || 0);
  return { usd: Number(usd.toFixed(8)), known: true, model: normalizeModel(model), routerFeeUsd };
}
