import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';
import { loadConfig } from '../lib/config.mjs';
import { createUpstream } from '../lib/upstream.mjs';
import { fakeGateway, listen } from './helpers.mjs';

const gw = fakeGateway();
const gwUrl = await listen(gw.server);
const env = {
  APIM_BASE: `${gwUrl}/ai`,
  AIGW_BASE: `${gwUrl}/aigw`,
  AIGW_TARGETS: 'auto-balanced,auto-cost',
  AIGW_API_KEY: 'runtime-key',
  UPSTREAM_BEARER: 'test-token',
  APP_VERSION: 'test',
  ROUTER_FEE_PER_1M_INPUT: ''
};
const cfg = loadConfig(env);
const app = createServer(cfg, { upstream: createUpstream(cfg, { env }) });
const base = await listen(app);

test.after(() => { app.close(); gw.server.close(); });

const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const user = (content) => [{ role: 'user', content }];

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

test('config lists both gateways and their targets', async () => {
  const j = await (await fetch(`${base}/api/config`)).json();
  assert.equal(j.routes.apim.enabled, true);
  assert.equal(j.routes.aigw.enabled, true);
  assert.deepEqual(j.routes.aigw.targets.map((t) => t.id), ['auto-balanced', 'auto-cost']);
  assert.ok(j.routes.apim.targets.some((t) => t.id === 'router-cost'));
});

test('non-streamed chat returns the routed model, tokens and an estimated cost', async () => {
  const r = await post('/api/chat', { route: 'apim', target: 'router-balanced', messages: user('hi') });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.model, 'gpt-5.6-luna-2026-07-09');
  assert.equal(j.usage.prompt_tokens, 1000);
  assert.equal(j.cost.known, true);
  assert.equal(j.cost.usd, Number(((1000 * 0.20 + 500 * 1.20) / 1e6).toFixed(8)));
  const sent = gw.seen.at(-1);
  assert.equal(sent.headers.authorization, 'Bearer test-token');
  assert.equal(sent.body.target, 'router-balanced');
  assert.equal(sent.body.mode, undefined);
});

test('per-request mode is sent for router targets only', async () => {
  await post('/api/chat', { route: 'apim', target: 'router-balanced', mode: 'quality', messages: user('hard question') });
  assert.equal(gw.seen.at(-1).body.mode, 'quality');
  await post('/api/chat', { route: 'apim', target: 'gpt-sol', mode: 'quality', messages: user('hi') });
  assert.equal(gw.seen.at(-1).body.mode, undefined);
});

test('streamed chat relays deltas and ends with a meta event', async () => {
  const r = await post('/api/chat', { route: 'apim', target: 'router-cost', stream: true, messages: user('hi') });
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
  assert.equal(meta.gateway['x-gw-route'], 'deployment settings');
});

test('scenario 2 calls the AI Gateway alias with the runtime key', async () => {
  const r = await post('/api/chat', { route: 'aigw', target: 'auto-cost', messages: user('hi') });
  assert.equal(r.status, 200);
  const sent = gw.seen.at(-1);
  assert.equal(sent.url, '/aigw/models/openai/v1/chat/completions');
  assert.equal(sent.body.model, 'auto-cost');
  assert.equal(sent.headers.authorization, 'Bearer runtime-key');
});

test('rejects unknown targets and oversized conversations', async () => {
  assert.equal((await post('/api/chat', { route: 'apim', target: 'gpt-9000', messages: user('hi') })).status, 400);
  assert.equal((await post('/api/chat', { route: 'aigw', target: 'router-cost', messages: user('hi') })).status, 400);
  const many = Array.from({ length: 25 }, () => ({ role: 'user', content: 'x' }));
  assert.equal((await post('/api/chat', { route: 'apim', target: 'router-cost', messages: many })).status, 400);
  assert.equal((await post('/api/chat', { route: 'apim', target: 'router-cost', messages: [{ role: 'tool', content: 'x' }] })).status, 400);
  assert.equal((await post('/api/chat', { route: 'apim', target: 'router-cost', mode: 'fastest', messages: user('x') })).status, 400);
});

test('passes gateway throttling through as 429 with Retry-After', async () => {
  const r = await post('/api/chat', { route: 'apim', target: 'grok-fast', messages: user('hi') });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get('retry-after'), '7');
});

test('compare runs every target and maps the judge scores back', async () => {
  const r = await post('/api/compare', {
    prompt: 'Explain model routing.',
    targets: [{ route: 'apim', target: 'router-cost' }, { route: 'apim', target: 'router-quality' }],
    judge: true
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.results.length, 2);
  assert.ok(j.results.every((x) => x.ok));
  assert.equal(j.results[1].model, 'gpt-5.6-sol-2026-07-09');
  assert.equal(j.judge.judgeTarget, 'gpt-sol');
  assert.equal(j.judge.scores.length, 2);
  assert.deepEqual(new Set(j.judge.scores.map((s) => s.target)), new Set(['router-cost', 'router-quality']));
});

test('image requests return the picture and the model used', async () => {
  const r = await post('/api/image', { prompt: 'a router', size: '1024x1024', quality: 'flash' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.model, 'mai-image-flash');
  assert.equal(j.b64, 'iVBORw0KGgo=');
  assert.deepEqual(gw.seen.at(-1).body, { prompt: 'a router', size: '1024x1024', quality: 'flash' });
});

test('routing info is read through the gateway', async () => {
  const j = await (await fetch(`${base}/api/info`)).json();
  assert.equal(j.accounts[0].deployments[0].routing.mode, 'cost');
});

test('unknown API paths are 404 and other methods on pages are 405', async () => {
  assert.equal((await fetch(`${base}/api/nothing`)).status, 404);
  assert.equal((await fetch(`${base}/`, { method: 'DELETE' })).status, 405);
});
