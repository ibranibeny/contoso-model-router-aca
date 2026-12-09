// Contoso AI Chat: static front end + backend for frontend (BFF), built for Azure Container Apps.
// The browser never talks to a model directly: every call goes through this BFF to a gateway
// (scenario 1: Azure API Management, scenario 2: Azure AI Gateway). No runtime dependencies.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './lib/config.mjs';
import { createUpstream } from './lib/upstream.mjs';
import { estimateCost } from './lib/pricing.mjs';
import { RateLimiter } from './lib/ratelimit.mjs';
import {
  BadRequest, cleanMessages, cleanMode, cleanEffort, cleanModelList, cleanPrompt, pickTarget, LIMITS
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

function gatewayHeaders(r) {
  const out = {};
  for (const [k, v] of r.headers) if (k.startsWith('x-gw-')) out[k] = v;
  return out;
}

export function createServer(cfg = loadConfig(), deps = {}) {
  const upstream = deps.upstream || createUpstream(cfg);
  const limits = {
    chat: new RateLimiter({ limit: 20, windowMs: 60_000 }),
    compare: new RateLimiter({ limit: 4, windowMs: 60_000 }),
    image: new RateLimiter({ limit: 3, windowMs: 60_000 })
  };

  function targetsFor(route) {
    if (route === 'aigw') return cfg.aigw.targets;
    return cfg.apim.targets;
  }

  function buildChat(route, target, messages, opts) {
    if (route === 'aigw') {
      const b = { model: target.id, messages };
      if (opts.stream) { b.stream = true; b.stream_options = { include_usage: true }; }
      return b;
    }
    const b = { target: target.id, messages, stream: Boolean(opts.stream) };
    if (opts.mode && target.kind === 'router') b.mode = opts.mode;
    if (opts.models.length && target.kind === 'router') b.models = opts.models;
    if (opts.effort) b.reasoning_effort = opts.effort;
    if (opts.maxTokens) b.max_completion_tokens = opts.maxTokens;
    return b;
  }

  async function callChat(route, body, signal) {
    return route === 'aigw' ? upstream.aigwChat(body, { signal }) : upstream.apim('/chat', { body, signal });
  }

  function costOf(route, target, model, usage) {
    const viaRouter = route === 'apim' && target.kind === 'router';
    return estimateCost(model, usage, { routerFeePer1MInput: cfg.routerFeePer1MInput, viaRouter });
  }

  // One non-streaming completion, timed. Used by /api/chat (stream=false), /api/compare and the judge.
  async function complete(route, target, messages, opts = {}) {
    const started = performance.now();
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), cfg.upstreamTimeoutMs);
    try {
      const r = await callChat(route, buildChat(route, target, messages, { ...opts, stream: false, models: opts.models || [] }), ac.signal);
      if (!r.ok) throw await upstreamError(r);
      const j = await r.json();
      const latencyMs = Math.round(performance.now() - started);
      const model = j.model || '';
      return {
        route,
        target: target.id,
        model,
        content: j.choices?.[0]?.message?.content ?? '',
        finishReason: j.choices?.[0]?.finish_reason ?? null,
        usage: j.usage || null,
        latencyMs,
        cost: costOf(route, target, model, j.usage),
        routerDetails: j.model_selection_details || null,
        gateway: gatewayHeaders(r)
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
    const route = b.route === 'aigw' ? 'aigw' : 'apim';
    const target = pickTarget(targetsFor(route), b.target);
    const messages = cleanMessages(b.messages);
    const opts = {
      mode: cleanMode(b.mode),
      models: cleanModelList(b.models),
      effort: cleanEffort(b.reasoningEffort),
      maxTokens: Number.isInteger(b.maxTokens) ? Math.min(Math.max(b.maxTokens, 16), 6000) : 0,
      stream: b.stream === true
    };
    if (!opts.stream) {
      const out = await complete(route, target, messages, opts);
      log({ evt: 'chat', route, target: target.id, model: out.model, ms: out.latencyMs, usage: out.usage });
      return send(res, 200, out);
    }

    const started = performance.now();
    const ac = new AbortController();
    req.on('close', () => { if (!res.writableEnded) ac.abort(); });
    const r = await callChat(route, buildChat(route, target, messages, opts), ac.signal);
    if (!r.ok) throw await upstreamError(r);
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
      route,
      target: target.id,
      model,
      usage,
      latencyMs,
      firstTokenMs,
      cost: costOf(route, target, model, usage),
      routerDetails: details,
      gateway: gatewayHeaders(r)
    };
    res.write(`data: ${JSON.stringify(meta)}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
    log({ evt: 'chat-stream', route, target: target.id, model, ms: latencyMs, usage });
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

  async function judge(route, prompt, results) {
    const judgeTarget = cfg.apim.targets.find((t) => t.id === cfg.judgeTarget);
    if (!judgeTarget || !cfg.apim.enabled) return { error: 'judge target is not available' };
    const ok = results.filter((x) => x.ok);
    const labels = 'ABCDEFGH';
    const order = ok.map((x, i) => ({ x, r: Math.random(), i })).sort((a, b) => a.r - b.r).map((o) => o.x);
    const map = new Map(order.map((x, i) => [labels[i], x.target]));
    const answers = order.map((x, i) => `Answer ${labels[i]}:\n${x.content}`).join('\n\n---\n\n');
    const out = await complete('apim', judgeTarget, [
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
    const jobs = wanted.map((w) => {
      const route = w && w.route === 'aigw' ? 'aigw' : 'apim';
      return { route, target: pickTarget(targetsFor(route), w && w.target) };
    });
    const messages = system ? [{ role: 'system', content: system }, { role: 'user', content: prompt }] : [{ role: 'user', content: prompt }];
    const settled = await Promise.allSettled(jobs.map((j) => complete(j.route, j.target, messages)));
    const results = settled.map((s, i) => (s.status === 'fulfilled'
      ? { ok: true, ...s.value }
      : { ok: false, route: jobs[i].route, target: jobs[i].target.id, error: String(s.reason?.message || s.reason).slice(0, 400) }));
    let judgement = null;
    if (b.judge === true && results.some((r) => r.ok)) {
      try { judgement = await judge('apim', prompt, results); } catch (e) { judgement = { error: String(e.message).slice(0, 300) }; }
    }
    log({ evt: 'compare', targets: jobs.map((j) => `${j.route}:${j.target.id}`), models: results.map((r) => r.model || r.error) });
    return send(res, 200, { prompt, results, judge: judgement });
  }

  async function handleImage(req, res) {
    const rl = limits.image.take(clientKey(req));
    if (!rl.ok) return send(res, 429, { error: 'rate_limited', retryAfterSec: rl.retryAfterSec }, { 'retry-after': String(rl.retryAfterSec) });
    const b = await readJson(req);
    const prompt = cleanPrompt(b.prompt);
    const size = ['1024x1024', '1536x1024', '1024x1536'].includes(b.size) ? b.size : '1024x1024';
    const quality = b.quality === 'standard' ? 'standard' : 'flash';
    const started = performance.now();
    const r = await upstream.apim('/image', { body: { prompt, size, quality } });
    if (!r.ok) throw await upstreamError(r);
    const j = await r.json();
    const b64 = j.data?.[0]?.b64_json;
    if (!b64) throw Object.assign(new Error('The image model returned no image'), { status: 502 });
    const latencyMs = Math.round(performance.now() - started);
    log({ evt: 'image', model: r.headers.get('x-gw-model'), ms: latencyMs, size });
    return send(res, 200, { model: r.headers.get('x-gw-model') || quality, size, latencyMs, b64 });
  }

  async function handleInfo(_req, res) {
    const r = await upstream.apim('/info', { method: 'GET' });
    if (!r.ok) throw await upstreamError(r);
    return send(res, 200, await r.json(), { 'cache-control': 'private, max-age=30' });
  }

  function handleConfig(_req, res) {
    return send(res, 200, {
      version: cfg.version,
      routes: {
        apim: { enabled: cfg.apim.enabled, targets: cfg.apim.targets },
        aigw: { enabled: cfg.aigw.enabled, targets: cfg.aigw.targets }
      },
      judgeTarget: cfg.judgeTarget,
      routerFeeKnown: cfg.routerFeePer1MInput !== null,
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
  server.listen(cfg.port, () => log({ evt: 'listening', port: cfg.port, apim: cfg.apim.enabled, aigw: cfg.aigw.enabled, version: cfg.version }));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
