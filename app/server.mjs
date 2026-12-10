// Contoso AI Chat: static front end + backend for frontend (BFF), built for Azure Container Apps.
// The browser never talks to a model directly: every chat call goes through this BFF to Azure AI Gateway, keyless
// (managed identity). No API Management, no runtime dependencies.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import { createUpstream } from './lib/upstream.mjs';
import { estimateCost } from './lib/pricing.mjs';
import { RateLimiter } from './lib/ratelimit.mjs';
import {
  BadRequest, cleanMessages, cleanMode, cleanPrompt, pickTarget, LIMITS
} from './lib/validate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, 'public');
const MAX_BODY = 64 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cross-origin-opener-policy': 'same-origin',
  'strict-transport-security': 'max-age=31536000'
};

function log(fields) {
  process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), ...fields })}\n`);
}

function send(res, status, body, extra = {}) {
  const payload = typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'content-type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extra
  });
  res.end(payload);
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new BadRequest('request body too large');
    chunks.push(c);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BadRequest('body must be JSON');
  }
}

// Container Apps ingress appends the caller's address to X-Forwarded-For, so the last entry is the one it saw.
function clientKey(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : (req.socket.remoteAddress || 'unknown');
}

async function upstreamError(r) {
  let text = '';
  try { text = (await r.text()).slice(0, 400); } catch { /* ignore */ }
  const status = r.status === 429 ? 429 : r.status === 400 ? 400 : 502;
  const err = new Error(`Gateway returned HTTP ${r.status}${text ? `: ${text}` : ''}`);
  err.status = status;
  err.retryAfter = r.headers.get('retry-after') || undefined;
  return err;
}

// Response headers that say how the gateway routed a request (automatic model selection, preview):
// x-ms-served-model (model and version that answered), x-ms-model-router-model (model router's pick, name@version),
// x-ms-model-router-mode (objective used).
const ROUTING_HEADERS = ['x-ms-served-model', 'x-ms-model-router-model', 'x-ms-model-router-mode', 'x-ms-region', 'x-request-id'];
function gatewayHeaders(r) {
  const out = {};
  for (const k of ROUTING_HEADERS) {
    const v = r.headers.get(k);
    if (v) out[k] = v.slice(0, 200);
  }
  return out;
}

const IMAGE_SIZES = { '1024x1024': [1024, 1024], '1536x1024': [1536, 1024], '1024x1536': [1024, 1536] };
const ARM_API = { foundry: '2025-10-01-preview', gateway: '2026-11-01' };
const last = (id) => String(id || '').split('/').filter(Boolean).pop() || '';

export function createServer(cfg = loadConfig(), deps = {}) {
  const upstream = deps.upstream || createUpstream(cfg);
  const targets = cfg.gateway.targets;
  const limits = {
    chat: new RateLimiter({ limit: 20, windowMs: 60_000 }),
    compare: new RateLimiter({ limit: 4, windowMs: 60_000 }),
    image: new RateLimiter({ limit: 3, windowMs: 60_000 })
  };
  let infoCache = null;

  // The request the gateway receives: the alias in "model". A per-request objective (preview) only applies to aliases
  // with automatic model selection, and the alias must allow the override.
  function buildChat(target, messages, opts) {
    const b = { model: target.id, messages };
    if (opts.stream) { b.stream = true; b.stream_options = { include_usage: true }; }
    if (opts.objective && target.kind === 'auto') b.auto_model_selection = { objective: opts.objective };
    if (opts.maxTokens) b.max_completion_tokens = opts.maxTokens;
    return b;
  }

  // Model router deployments add the routing fee (unknown until Azure publishes it); automatic model selection has no
  // routing fee during the preview.
  function costOf(target, model, usage) {
    return estimateCost(model, usage, { routerFeePer1MInput: cfg.routerFeePer1MInput, viaRouter: target.kind === 'router' });
  }

  function routingOf(model, headers) {
    return {
      servedModel: headers['x-ms-served-model'] || model || '',
      routerPick: headers['x-ms-model-router-model'] || '',
      routerMode: headers['x-ms-model-router-mode'] || ''
    };
  }

  // One non-streaming completion, timed. Used by /api/chat (stream=false), /api/compare and the judge.
  async function complete(target, messages, opts = {}) {
    const started = performance.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), cfg.upstreamTimeoutMs);
    try {
      const r = await upstream.chat(buildChat(target, messages, { ...opts, stream: false }), { signal: ac.signal });
      if (!r.ok) throw await upstreamError(r);
      const j = await r.json();
      const latencyMs = Math.round(performance.now() - started);
      const model = j.model || '';
      const gateway = gatewayHeaders(r);
      return {
        target: target.id,
        kind: target.kind,
        model,
        ...routingOf(model, gateway),
        content: j.choices?.[0]?.message?.content ?? '',
        finishReason: j.choices?.[0]?.finish_reason ?? null,
        usage: j.usage || null,
        latencyMs,
        cost: costOf(target, model, j.usage),
        routerDetails: j.model_selection_details || null,
        gateway
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleChat(req, res) {
    const ip = clientKey(req);
    const rl = limits.chat.take(ip);
    if (!rl.ok) return send(res, 429, { error: 'rate_limited', retryAfterSec: rl.retryAfterSec }, { 'retry-after': String(rl.retryAfterSec) });
    const b = await readJson(req);
    const target = pickTarget(targets, b.target);
    const messages = cleanMessages(b.messages);
    const opts = {
      objective: cleanMode(b.objective, 'objective'),
      maxTokens: Number.isInteger(b.maxTokens) ? Math.min(Math.max(b.maxTokens, 16), 6000) : 0,
      stream: b.stream === true
    };
    if (!opts.stream) {
      const out = await complete(target, messages, opts);
      log({ evt: 'chat', target: target.id, model: out.model, pick: out.routerPick, ms: out.latencyMs, usage: out.usage });
      return send(res, 200, out);
    }

    const started = performance.now();
    const ac = new AbortController();
    req.on('close', () => { if (!res.writableEnded) ac.abort(); });
    const r = await upstream.chat(buildChat(target, messages, opts), { signal: ac.signal });
    if (!r.ok) throw await upstreamError(r);
    const gateway = gatewayHeaders(r);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
      connection: 'keep-alive'
    });
    const decoder = new TextDecoder();
    let buf = '';
    let model = '';
    let usage = null;
    let details = null;
    let firstTokenMs = null;
    for await (const chunk of r.body) {
      buf += decoder.decode(chunk, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).replace(/\r$/, '');
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let j;
        try { j = JSON.parse(data); } catch { continue; }
        if (j.model && !model) model = j.model;
        if (j.usage) usage = j.usage;
        if (j.model_selection_details) details = j.model_selection_details;
        const delta = j.choices?.[0]?.delta?.content;
        if (delta) {
          if (firstTokenMs === null) firstTokenMs = Math.round(performance.now() - started);
          res.write(`data: ${JSON.stringify({ type: 'delta', content: delta, model: j.model || model })}\n\n`);
        }
      }
    }
    const latencyMs = Math.round(performance.now() - started);
    const meta = {
      type: 'meta',
      target: target.id,
      kind: target.kind,
      model,
      ...routingOf(model, gateway),
      usage,
      latencyMs,
      firstTokenMs,
      cost: costOf(target, model, usage),
      routerDetails: details,
      gateway
    };
    res.write(`data: ${JSON.stringify(meta)}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
    log({ evt: 'chat-stream', target: target.id, model, pick: meta.routerPick, ms: latencyMs, usage });
  }

  const JUDGE_SYSTEM = [
    'You are a strict evaluator of answers to a user question.',
    'Score each answer from 1 to 10 for correctness, completeness and clarity, as a careful senior engineer would.',
    'Judge only the content. Ignore length unless it hurts clarity. Do not reward confident but wrong answers.',
    'Reply with JSON only, in this shape: {"scores":[{"id":"A","score":7,"reason":"one short sentence"}]}'
  ].join(' ');

  function parseJudge(text) {
    const m = String(text || '').match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const j = JSON.parse(m[0]);
      return Array.isArray(j.scores) ? j.scores : null;
    } catch {
      return null;
    }
  }

  async function judge(prompt, results) {
    const judgeTarget = targets.find((t) => t.id === cfg.judgeTarget);
    if (!judgeTarget || !cfg.gateway.enabled) return { error: 'judge target is not available' };
    const ok = results.filter((x) => x.ok);
    const labels = 'ABCDEFGHIJ';
    const order = ok.map((x) => ({ x, r: Math.random() })).sort((a, b) => a.r - b.r).map((o) => o.x);
    const map = new Map(order.map((x, i) => [labels[i], x.target]));
    const answers = order.map((x, i) => `Answer ${labels[i]}:\n${x.content}`).join('\n\n---\n\n');
    const out = await complete(judgeTarget, [
      { role: 'system', content: JUDGE_SYSTEM },
      { role: 'user', content: `Question:\n${prompt}\n\n${answers}` }
    ], { maxTokens: 900 });
    const scores = parseJudge(out.content) || [];
    return {
      judgeTarget: judgeTarget.id,
      model: out.model,
      cost: out.cost,
      scores: scores
        .filter((s) => map.has(s.id))
        .map((s) => ({ target: map.get(s.id), score: Number(s.score), reason: String(s.reason || '').slice(0, 300) }))
    };
  }

  async function handleCompare(req, res) {
    const rl = limits.compare.take(clientKey(req));
    if (!rl.ok) return send(res, 429, { error: 'rate_limited', retryAfterSec: rl.retryAfterSec }, { 'retry-after': String(rl.retryAfterSec) });
    const b = await readJson(req);
    const prompt = cleanPrompt(b.prompt, LIMITS.contentChars);
    const system = typeof b.system === 'string' && b.system.trim() ? cleanPrompt(b.system, 2000) : '';
    const wanted = Array.isArray(b.targets) ? b.targets : [];
    if (wanted.length === 0 || wanted.length > LIMITS.compareTargets) throw new BadRequest(`choose 1 to ${LIMITS.compareTargets} targets`);
    const jobs = [...new Set(wanted.map((w) => (typeof w === 'string' ? w : w && w.target)))].map((id) => pickTarget(targets, id));
    const messages = system ? [{ role: 'system', content: system }, { role: 'user', content: prompt }] : [{ role: 'user', content: prompt }];
    const settled = await Promise.allSettled(jobs.map((t) => complete(t, messages)));
    const results = settled.map((s, i) => (s.status === 'fulfilled'
      ? { ok: true, ...s.value }
      : { ok: false, target: jobs[i].id, kind: jobs[i].kind, error: String(s.reason?.message || s.reason).slice(0, 400) }));
    let judgement = null;
    if (b.judge === true && results.some((r) => r.ok)) {
      try { judgement = await judge(prompt, results); } catch (e) { judgement = { error: String(e.message).slice(0, 300) }; }
    }
    log({ evt: 'compare', targets: jobs.map((t) => t.id), models: results.map((r) => r.model || r.error) });
    return send(res, 200, { prompt, results, judge: judgement });
  }

  async function handleImage(req, res) {
    const rl = limits.image.take(clientKey(req));
    if (!rl.ok) return send(res, 429, { error: 'rate_limited', retryAfterSec: rl.retryAfterSec }, { 'retry-after': String(rl.retryAfterSec) });
    const b = await readJson(req);
    const prompt = cleanPrompt(b.prompt);
    const size = Object.hasOwn(IMAGE_SIZES, b.size) ? b.size : '1024x1024';
    const [width, height] = IMAGE_SIZES[size];
    const deployment = b.quality === 'standard' ? 'mai-image' : 'mai-image-flash';
    const started = performance.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), cfg.upstreamTimeoutMs);
    try {
      const r = await upstream.image({ deployment, prompt, width, height }, { signal: ac.signal });
      if (!r.ok) throw await upstreamError(r);
      const j = await r.json();
      const b64 = j.data?.[0]?.b64_json;
      if (!b64) throw Object.assign(new Error('The image model returned no image'), { status: 502 });
      const latencyMs = Math.round(performance.now() - started);
      log({ evt: 'image', model: deployment, ms: latencyMs, size });
      return send(res, 200, { model: deployment, size, latencyMs, b64 });
    } finally {
      clearTimeout(timer);
    }
  }

  async function armList(id, apiVersion, suffix = '') {
    if (!id) return { error: 'not configured' };
    const r = await upstream.arm(`${id}${suffix}?api-version=${apiVersion}`);
    if (!r.ok) return { error: `HTTP ${r.status}` };
    const j = await r.json();
    return { value: Array.isArray(j.value) ? j.value : [] };
  }

  // The live routing settings, read from Azure Resource Manager: where each mode or objective is set.
  async function readInfo() {
    const [fdy, media, aliases] = await Promise.all([
      armList(cfg.arm.foundryId, ARM_API.foundry, '/deployments'),
      armList(cfg.arm.mediaId, ARM_API.foundry, '/deployments'),
      armList(cfg.arm.gatewayId, ARM_API.gateway, '/workspaces/default/aliases')
    ]);
    const deployments = [];
    for (const [account, list] of [[last(cfg.arm.foundryId), fdy], [last(cfg.arm.mediaId), media]]) {
      for (const d of list.value || []) {
        const p = d.properties || {};
        deployments.push({
          account,
          name: d.name,
          model: p.model?.name || '',
          version: p.model?.version || '',
          sku: d.sku?.name || '',
          capacity: d.sku?.capacity ?? null,
          routing: p.routing ? { mode: p.routing.mode || 'balanced', models: (p.routing.models || []).map((m) => m.name) } : null,
          state: p.provisioningState || ''
        });
      }
    }
    const gatewayAliases = (aliases.value || []).map((a) => {
      const p = a.properties || {};
      return {
        name: p.aliasName || a.name,
        backends: (p.backendModels || []).map((m) => last(m.resourceId)),
        selectors: (p.backendModels || []).map((m) => m.selectorModelName).filter(Boolean),
        objective: p.autoModelSelection?.objective || '',
        overrides: p.autoModelSelection?.allowedRequestOverrides || [],
        selectionOrder: p.selectionOrder || [],
        policies: (p.policies || []).map((x) => ({ type: x.type, count: x.count, period: x.period, counterKey: x.counterKey }))
      };
    });
    const errors = Object.entries({ foundry: fdy, media, aliases }).filter(([, v]) => v.error).map(([k, v]) => `${k}: ${v.error}`);
    return { gateway: last(cfg.arm.gatewayId), deployments, aliases: gatewayAliases, errors, readAt: new Date().toISOString() };
  }

  async function handleInfo(_req, res) {
    if (!infoCache || Date.now() - infoCache.at > 30_000) infoCache = { at: Date.now(), data: await readInfo() };
    return send(res, 200, infoCache.data, { 'cache-control': 'private, max-age=30' });
  }

  function handleConfig(_req, res) {
    return send(res, 200, {
      version: cfg.version,
      gateway: { enabled: cfg.gateway.enabled, name: last(cfg.gateway.id) },
      targets,
      judgeTarget: cfg.judgeTarget,
      routerFeeKnown: cfg.routerFeePer1MInput !== null,
      image: Boolean(cfg.media.endpoint),
      limits: LIMITS
    });
  }

  async function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'Not found');
    try {
      const data = await readFile(file);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
        'cache-control': rel === 'index.html' ? 'no-cache' : 'public, max-age=300'
      });
      return res.end(req.method === 'HEAD' ? undefined : data);
    } catch {
      return send(res, 404, 'Not found');
    }
  }

  const routes = {
    'POST /api/chat': handleChat,
    'POST /api/compare': handleCompare,
    'POST /api/image': handleImage,
    'GET /api/info': handleInfo,
    'GET /api/config': handleConfig
  };

  return http.createServer(async (req, res) => {
    const started = performance.now();
    let pathname = '/';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
      if (pathname === '/healthz') return send(res, 200, 'ok');
      const handler = routes[`${req.method} ${pathname}`];
      if (handler) return await handler(req, res);
      if (pathname.startsWith('/api/')) return send(res, 404, { error: 'not_found' });
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });
      return await serveStatic(req, res, pathname);
    } catch (e) {
      const status = e.status || 500;
      if (status >= 500) log({ evt: 'error', path: pathname, status, message: String(e.message).slice(0, 500) });
      if (res.headersSent) {
        res.write(`data: ${JSON.stringify({ type: 'error', message: 'The model stream was interrupted.' })}\n\n`);
        return res.end();
      }
      const extra = e.retryAfter ? { 'retry-after': String(e.retryAfter) } : {};
      return send(res, status, { error: status >= 500 && status !== 502 && status !== 503 ? 'internal_error' : String(e.message) }, extra);
    } finally {
      if (pathname.startsWith('/api/')) log({ evt: 'request', method: req.method, path: pathname, status: res.statusCode, ms: Math.round(performance.now() - started) });
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const cfg = loadConfig();
  const server = createServer(cfg);
  server.requestTimeout = 0;
  server.listen(cfg.port, () => log({ evt: 'listening', port: cfg.port, gateway: cfg.gateway.enabled, targets: cfg.gateway.targets.length, version: cfg.version }));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
