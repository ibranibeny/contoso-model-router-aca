import http from 'node:http';

export function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
}

export async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const s = Buffer.concat(chunks).toString('utf8');
  return s ? JSON.parse(s) : {};
}

// A stand-in for API Management and Azure AI Gateway. Records every request it receives.
export function fakeGateway() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const body = req.method === 'POST' ? await readBody(req) : {};
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    const json = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };

    if (req.url === '/ai/info') return json(200, { accounts: [{ name: 'fdy-test', deployments: [{ name: 'router-cost', model: { name: 'model-router', version: '2025-11-18' }, sku: { name: 'GlobalStandard', capacity: 50 }, routing: { mode: 'cost', models: [{ name: 'gpt-5.6-luna' }] }, state: 'Succeeded' }] }] });
    if (req.url === '/ai/image') return json(200, { data: [{ b64_json: 'iVBORw0KGgo=' }] }, { 'x-gw-model': 'mai-image-flash' });
    if (req.url === '/ai/chat' || req.url === '/aigw/models/openai/v1/chat/completions') {
      if (body.target === 'grok-fast') return json(429, { error: 'too many tokens' }, { 'retry-after': '7' });
      const isJudge = Array.isArray(body.messages) && String(body.messages[0]?.content || '').startsWith('You are a strict evaluator');
      const model = isJudge ? 'gpt-5.6-sol-2026-07-09' : body.target === 'router-quality' ? 'gpt-5.6-sol-2026-07-09' : 'gpt-5.6-luna-2026-07-09';
      const content = isJudge
        ? 'Here you go: {"scores":[{"id":"A","score":8,"reason":"correct"},{"id":"B","score":6,"reason":"vague"}]}'
        : `answer from ${body.target || body.model}`;
      const usage = { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 };
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'x-gw-route': 'deployment settings' });
        res.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: 'Hel' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: 'lo' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model, choices: [], usage })}\n\n`);
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      return json(200, {
        model,
        choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
        usage,
        model_selection_details: { model_router_details: { mode: body.mode || 'balanced' } }
      }, { 'x-gw-route': body.mode ? `per request: mode=${body.mode}` : 'deployment settings' });
    }
    return json(404, { error: 'nope' });
  });
  return { server, seen };
}
