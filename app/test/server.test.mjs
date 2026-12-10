import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';
import { loadConfig, targetsFrom } from '../lib/config.mjs';
import { createUpstream } from '../lib/upstream.mjs';
import { fakeAzure, listen, IDS } from './helpers.mjs';

const az = fakeAzure();
const azUrl = await listen(az.server);
const env = {
  AIGW_BASE: `${azUrl}/aigw/default`,
  AIGW_ID: IDS.gateway,
  AIGW_TARGETS: 'gpt-sol,grok-fast,router-balanced,router-cost,router-quality,auto-balanced,auto-cost,qwen',
  MEDIA_ENDPOINT: `${azUrl}/media`,
  ARM_BASE: `${azUrl}/arm`,
  FOUNDRY_ID: IDS.foundry,
  MEDIA_ID: IDS.media,
  UPSTREAM_BEARER: 'test-token',
  APP_VERSION: 'test',
  ROUTER_FEE_PER_1M_INPUT: ''
};
const cfg = loadConfig(env);
const app = createServer(cfg, { upstream: createUpstream(cfg, { env }) });
const base = await listen(app);

test.after(() => { app.close(); az.server.close(); });

const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const user = (content) => [{ role: 'user', content }];
const CHAT = '/aigw/default/models/openai/v1/chat/completions';

test('health endpoint and security headers', async () => {
  const r = await fetch(`${base}/healthz`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), 'ok');
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('serves the page and blocks path traversal', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /Contoso AI Chat/);
  assert.equal((await fetch(`${base}/..%2Fserver.mjs`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e/package.json`)).status, 404);
});

test('targets follow the catalog order and keep unknown aliases as direct models', () => {
  assert.deepEqual(targetsFrom(['qwen', 'router-cost', 'auto-cost']).map((t) => t.id), ['router-cost', 'auto-cost', 'qwen']);
  const extra = targetsFrom(['router-cost', 'my-alias']);
  assert.deepEqual(extra.at(-1), { id: 'my-alias', label: 'Alias my-alias', kind: 'model', scenario: 0 });
  assert.equal(targetsFrom([]).length, 10);
});

test('config lists the gateway aliases by scenario', async () => {
  const j = await (await fetch(`${base}/api/config`)).json();
  assert.equal(j.gateway.enabled, true);
  assert.equal(j.gateway.name, 'aigw-test');
  assert.deepEqual(j.targets.filter((t) => t.scenario === 1).map((t) => t.id), ['router-balanced', 'router-quality', 'router-cost']);
  assert.deepEqual(j.targets.filter((t) => t.scenario === 2).map((t) => t.id), ['auto-balanced', 'auto-cost']);
  assert.equal(j.image, true);
});

test('chat calls the AI Gateway alias with a Microsoft Entra token and reports model, tokens and cost', async () => {
  const r = await post('/api/chat', { target: 'router-balanced', messages: user('hi') });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.model, 'gpt-5.6-luna-2026-07-09');
  assert.equal(j.servedModel, 'gpt-5.6-luna@2026-07-09');
  assert.equal(j.usage.prompt_tokens, 1000);
  assert.equal(j.cost.known, true);
  assert.equal(j.cost.routerFeeUsd, null);
  assert.equal(j.cost.usd, Number(((1000 * 0.20 + 500 * 1.20) / 1e6).toFixed(8)));
  const sent = az.seen.at(-1);
  assert.equal(sent.url, CHAT);
  assert.equal(sent.headers.authorization, 'Bearer test-token');
  assert.deepEqual(sent.body, { model: 'router-balanced', messages: user('hi') });
});

test('automatic model selection: routing headers come back, and the per-request objective is sent for auto aliases only', async () => {
  const r = await post('/api/chat', { target: 'auto-balanced', objective: 'quality', messages: user('prove it') });
  const j = await r.json();
  assert.deepEqual(az.seen.at(-1).body.auto_model_selection, { objective: 'quality' });
  assert.equal(j.routerMode, 'quality');
  assert.equal(j.routerPick, 'gpt-5.6-sol@2026-07-09');
  await post('/api/chat', { target: 'router-cost', objective: 'quality', messages: user('hi') });
  assert.equal(az.seen.at(-1).body.auto_model_selection, undefined);
});

test('streamed chat relays deltas and ends with a meta event', async () => {
  const r = await post('/api/chat', { target: 'auto-cost', stream: true, messages: user('hi') });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/event-stream/);
  const text = await r.text();
  const events = text.split('\n\n').filter((e) => e.startsWith('data: ')).map((e) => e.slice(6));
  assert.equal(events.at(-1), '[DONE]');
  const parsed = events.slice(0, -1).map((e) => JSON.parse(e));
  assert.equal(parsed.filter((e) => e.type === 'delta').map((e) => e.content).join(''), 'Hello');
  const meta = parsed.find((e) => e.type === 'meta');
  assert.equal(meta.model, 'gpt-5.6-luna-2026-07-09');
  assert.equal(meta.usage.completion_tokens, 500);
  assert.equal(meta.routerMode, 'cost');
  assert.equal(meta.gateway['x-ms-served-model'], 'gpt-5.6-luna@2026-07-09');
  assert.equal(az.seen.at(-1).body.stream_options.include_usage, true);
});

test('rejects unknown targets, bad objectives and oversized conversations', async () => {
  assert.equal((await post('/api/chat', { target: 'gpt-9000', messages: user('hi') })).status, 400);
  assert.equal((await post('/api/chat', { target: 'auto-quality', messages: user('hi') })).status, 400);
  const many = Array.from({ length: 25 }, () => ({ role: 'user', content: 'x' }));
  assert.equal((await post('/api/chat', { target: 'router-cost', messages: many })).status, 400);
  assert.equal((await post('/api/chat', { target: 'router-cost', messages: [{ role: 'tool', content: 'x' }] })).status, 400);
  assert.equal((await post('/api/chat', { target: 'auto-cost', objective: 'fastest', messages: user('x') })).status, 400);
});

test('passes the gateway token limit through as 429 with Retry-After', async () => {
  const r = await post('/api/chat', { target: 'grok-fast', messages: user('hi') });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '7');
});

test('compare runs every target and maps the judge scores back', async () => {
  const r = await post('/api/compare', { prompt: 'Explain model routing.', targets: ['router-cost', 'router-quality'], judge: true });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.results.length, 2);
  assert.ok(j.results.every((x) => x.ok));
  assert.equal(j.results[1].model, 'gpt-5.6-sol-2026-07-09');
  assert.equal(j.judge.judgeTarget, 'gpt-sol');
  assert.equal(j.judge.scores.length, 2);
  assert.deepEqual(new Set(j.judge.scores.map((s) => s.target)), new Set(['router-cost', 'router-quality']));
  assert.equal((await post('/api/compare', { prompt: 'x', targets: Array(9).fill('router-cost') })).status, 400);
});

test('image requests go to the MAI image API with the deployment and size', async () => {
  const r = await post('/api/image', { prompt: 'a router', size: '1536x1024', quality: 'standard' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.model, 'mai-image');
  assert.equal(j.b64, 'iVBORw0KGgo=');
  const sent = az.seen.at(-1);
  assert.equal(sent.url, '/media/mai/v1/images/generations');
  assert.equal(sent.headers.authorization, 'Bearer test-token');
  assert.deepEqual(sent.body, { model: 'mai-image', prompt: 'a router', width: 1536, height: 1024 });
});

test('routing info shows where each mode and objective is set', async () => {
  const j = await (await fetch(`${base}/api/info`)).json();
  assert.deepEqual(j.errors, []);
  assert.equal(j.gateway, 'aigw-test');
  const router = j.deployments.find((d) => d.name === 'router-cost');
  assert.deepEqual(router.routing, { mode: 'cost', models: ['gpt-5.6-luna', 'gpt-5.6-sol'] });
  assert.equal(j.deployments.find((d) => d.name === 'mai-image-flash').account, 'fdy-media-test');
  const auto = j.aliases.find((a) => a.name === 'auto-cost');
  assert.equal(auto.objective, 'Cost');
  assert.deepEqual(auto.backends, ['gpt-luna', 'gpt-sol']);
  assert.deepEqual(auto.selectors, ['gpt-5.6-luna', 'gpt-5.6-sol']);
  assert.equal(auto.policies[0].count, 60000);
  assert.equal(j.aliases.find((a) => a.name === 'router-cost').objective, '');
});

test('unknown API paths are 404 and other methods on pages are 405', async () => {
  assert.equal((await fetch(`${base}/api/nothing`)).status, 404);
  assert.equal((await fetch(`${base}/`, { method: 'DELETE' })).status, 405);
});
