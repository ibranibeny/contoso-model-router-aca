import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeModel, estimateCost, priceFor } from '../lib/pricing.mjs';

test('normalizes versioned and aliased model names', () => {
  assert.equal(normalizeModel('gpt-5.6-luna-2026-07-09'), 'gpt-5.6-luna');
  assert.equal(normalizeModel('grok-4.1-fast-reasoning'), 'grok-4-1-fast-reasoning');
  assert.equal(normalizeModel('deepseek-v3.2'), 'DeepSeek-V3.2');
  assert.equal(normalizeModel('qwen3:4b-instruct-2507-q4_K_M'), 'qwen');
  assert.equal(normalizeModel(''), '');
});

test('estimates cost from list prices', () => {
  const c = estimateCost('gpt-5.6-sol-2026-07-09', { prompt_tokens: 1000, completion_tokens: 500 });
  assert.equal(c.known, true);
  assert.equal(c.usd, 0.014);
});

test('uses the cached-input price when the usage reports cached tokens', () => {
  const c = estimateCost('gpt-5.6-luna', { prompt_tokens: 1000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 400 } });
  assert.equal(c.usd, Number(((600 * 0.20 + 400 * 0.02) / 1e6).toFixed(8)));
});

test('never guesses an unpublished price', () => {
  const c = estimateCost('mai-code-2-flash', { prompt_tokens: 10, completion_tokens: 10 });
  assert.equal(c.known, false);
  assert.equal(c.usd, null);
  assert.equal(priceFor('some-new-model'), null);
});

test('adds the router fee only when it is configured and the call went through a router', () => {
  const usage = { prompt_tokens: 1_000_000, completion_tokens: 0 };
  assert.equal(estimateCost('gpt-5.6-luna', usage, { routerFeePer1MInput: 0.5, viaRouter: true }).usd, 0.7);
  assert.equal(estimateCost('gpt-5.6-luna', usage, { routerFeePer1MInput: 0.5, viaRouter: false }).usd, 0.2);
  assert.equal(estimateCost('gpt-5.6-luna', usage, { routerFeePer1MInput: null, viaRouter: true }).routerFeeUsd, null);
});

test('self-hosted Qwen has no per-token price', () => {
  assert.equal(estimateCost('qwen3:4b', { prompt_tokens: 50, completion_tokens: 50 }).usd, 0);
});
