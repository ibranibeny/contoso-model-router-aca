import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeModel, estimateCost, priceFor, billableOutputTokens } from '../lib/pricing.mjs';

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

test('Grok reasoning tokens outside completion_tokens are billed as output', () => {
  // Real usage from the evaluation: grok-4-1-fast-reasoning, prompt 175 (151 cached), completion 15, total 344.
  const usage = { prompt_tokens: 175, completion_tokens: 15, total_tokens: 344, prompt_tokens_details: { cached_tokens: 151 },
    completion_tokens_details: { reasoning_tokens: 154 } };
  assert.equal(billableOutputTokens(usage), 169);
  const c = estimateCost('grok-4-1-fast-reasoning', usage);
  assert.equal(c.outputTokens, 169);
  assert.equal(c.usd, Number(((175 * 0.20 + 169 * 0.50) / 1e6).toFixed(8)));
});

test('OpenAI usage (reasoning inside completion_tokens) is not counted twice', () => {
  const usage = { prompt_tokens: 42, completion_tokens: 2288, total_tokens: 2330, completion_tokens_details: { reasoning_tokens: 1024 } };
  assert.equal(billableOutputTokens(usage), 2288);
  assert.equal(billableOutputTokens({ prompt_tokens: 10, completion_tokens: 5 }), 5);
});
