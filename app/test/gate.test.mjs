import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listen, readBody } from './helpers.mjs';

const KEY = 'k'.repeat(48);
const ollama = http.createServer(async (req, res) => {
  if (req.url === '/api/tags') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"models":[]}'); }
  const body = await readBody(req);
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: 'qwen says hi' } }] }));
});
const ollamaUrl = await listen(ollama);

const child = spawn(process.execPath, [fileURLToPath(new URL('../gate.mjs', import.meta.url))], {
  env: { ...process.env, PORT: '0', GATE_KEY: KEY, OLLAMA_URL: ollamaUrl, QWEN_MODEL: 'qwen3:4b-instruct-2507-q4_K_M' },
  stdio: ['ignore', 'pipe', 'inherit']
});
const gateUrl = await new Promise((resolve, reject) => {
  child.stdout.on('data', (d) => {
    const m = String(d).match(/"port":(\d+)/);
    if (m) resolve(`http://127.0.0.1:${m[1]}`);
  });
  child.on('exit', (c) => reject(new Error(`gate exited ${c}`)));
});

test.after(() => { child.kill(); ollama.close(); });

test('gate refuses calls without the key', async () => {
  const r = await fetch(`${gateUrl}/v1/chat/completions`, { method: 'POST', body: '{}' });
  assert.equal(r.status, 401);
  const wrong = await fetch(`${gateUrl}/v1/chat/completions`, { method: 'POST', headers: { 'x-gate-key': 'k'.repeat(47) + 'x' }, body: '{}' });
  assert.equal(wrong.status, 401);
});

test('gate forwards chat completions to Ollama with the key, always for the baked-in model', async () => {
  const r = await fetch(`${gateUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'x-gate-key': KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'qwen', messages: [{ role: 'user', content: 'hi' }] })
  });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.model, 'qwen3:4b-instruct-2507-q4_K_M');
  const bad = await fetch(`${gateUrl}/v1/chat/completions`, { method: 'POST', headers: { 'x-gate-key': KEY }, body: 'not json' });
  assert.equal(bad.status, 400);
});

test('gate only exposes the OpenAI-compatible chat paths', async () => {
  const r = await fetch(`${gateUrl}/api/pull`, { method: 'POST', headers: { 'x-gate-key': KEY }, body: '{}' });
  assert.equal(r.status, 404);
  const h = await fetch(`${gateUrl}/healthz`);
  assert.equal(h.status, 200);
});
