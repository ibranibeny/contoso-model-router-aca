// Qwen gate: runs next to Ollama in the same Container Apps replica (they share localhost).
// Only API Management knows the gate key (a named value that the deployment keeps in sync with this app's secret),
// so the public ingress of this app answers nobody else. Ollama itself listens on 127.0.0.1 only.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.PORT || 8080);
const KEY = Buffer.from(process.env.GATE_KEY || '', 'utf8');
const OLLAMA = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const MAX_BODY = 256 * 1024;

function keyOk(value) {
  if (KEY.length < 32 || typeof value !== 'string') return false;
  const v = Buffer.from(value, 'utf8');
  return v.length === KEY.length && timingSafeEqual(v, KEY);
}

function reply(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/healthz') {
      const r = await fetch(`${OLLAMA}/api/tags`).catch(() => null);
      return reply(res, r && r.ok ? 200 : 503, { ollama: Boolean(r && r.ok) });
    }
    if (!keyOk(req.headers['x-gate-key'])) return reply(res, 401, { error: 'unauthorized' });
    if (req.method !== 'POST' || !['/v1/chat/completions', '/v1/completions'].includes(pathname)) {
      return reply(res, 404, { error: 'not_found' });
    }
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > MAX_BODY) return reply(res, 413, { error: 'too_large' });
      chunks.push(c);
    }
    const ac = new AbortController();
    req.on('close', () => { if (!res.writableEnded) ac.abort(); });
    const r = await fetch(`${OLLAMA}${pathname}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: Buffer.concat(chunks),
      signal: ac.signal
    });
    res.writeHead(r.status, {
      'content-type': r.headers.get('content-type') || 'application/json',
      'cache-control': 'no-store'
    });
    for await (const c of r.body) res.write(c);
    res.end();
  } catch (e) {
    if (res.headersSent) return res.end();
    reply(res, 502, { error: 'upstream_unavailable', message: String(e.message).slice(0, 200) });
  }
});

server.requestTimeout = 0;
server.listen(PORT, () => process.stdout.write(`${JSON.stringify({ evt: 'gate-listening', port: server.address().port, keyConfigured: KEY.length >= 32 })}\n`));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
