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

export const IDS = {
  foundry: '/subscriptions/sub/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/fdy-test',
  media: '/subscriptions/sub/resourceGroups/rg/providers/Microsoft.CognitiveServices/accounts/fdy-media-test',
  gateway: '/subscriptions/sub/resourceGroups/rg/providers/Microsoft.ApiManagement/aigateways/aigw-test'
};

// A stand-in for Azure: the AI Gateway runtime (/aigw), the MAI image API (/media) and Resource Manager (/arm).
// Records every request it receives.
export function fakeAzure() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const body = req.method === 'POST' ? await readBody(req) : {};
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    const json = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url, 'http://x');

    if (url.pathname.startsWith('/arm/')) {
      if (req.headers.authorization !== 'Bearer test-token') return json(401, { error: 'no token' });
      if (url.pathname === `/arm${IDS.foundry}/deployments`) {
        return json(200, { value: [
          { name: 'router-cost', sku: { name: 'GlobalStandard', capacity: 50 }, properties: { model: { name: 'model-router', version: '2025-11-18' }, routing: { mode: 'cost', models: [{ name: 'gpt-5.6-luna' }, { name: 'gpt-5.6-sol' }] }, provisioningState: 'Succeeded' } },
          { name: 'gpt-sol', sku: { name: 'GlobalStandard', capacity: 50 }, properties: { model: { name: 'gpt-5.6-sol', version: '2026-07-09' }, provisioningState: 'Succeeded' } }
        ] });
      }
      if (url.pathname === `/arm${IDS.media}/deployments`) return json(200, { value: [{ name: 'mai-image-flash', sku: { name: 'GlobalStandard', capacity: 10 }, properties: { model: { name: 'MAI-Image-2.7-Flash', version: '2026-11-02' }, provisioningState: 'Succeeded' } }] });
      if (url.pathname === `/arm${IDS.gateway}/workspaces/default/aliases`) {
        return json(200, { value: [
          { name: 'auto-cost', properties: { aliasName: 'auto-cost', backendModels: [{ resourceId: `${IDS.gateway}/workspaces/default/modelProviders/foundry-router/models/gpt-luna`, selectorModelName: 'gpt-5.6-luna' }, { resourceId: `${IDS.gateway}/workspaces/default/modelProviders/foundry-router/models/gpt-sol`, selectorModelName: 'gpt-5.6-sol' }], selectionOrder: ['autoModelSelection', 'priority'], autoModelSelection: { objective: 'Cost', allowedRequestOverrides: ['objective'] }, policies: [{ type: 'tokenLimit', count: 60000, period: 'minute', counterKey: ['identity'], scope: 'resource' }] } },
          { name: 'router-cost', properties: { aliasName: 'router-cost', backendModels: [{ resourceId: `${IDS.gateway}/workspaces/default/modelProviders/foundry-router/models/router-cost` }] } }
        ] });
      }
      return json(404, { error: 'no such resource' });
    }

    if (url.pathname === '/media/mai/v1/images/generations') return json(200, { data: [{ b64_json: 'iVBORw0KGgo=' }] });

    if (url.pathname === '/aigw/default/models/openai/v1/chat/completions') {
      if (req.headers.authorization !== 'Bearer test-token') return json(401, { error: 'no token' });
      if (body.model === 'grok-fast') return json(429, { statusCode: 429, message: 'Token limit is exceeded. Try again in 7 seconds.' }, { 'retry-after': '7' });
      const isJudge = Array.isArray(body.messages) && String(body.messages[0]?.content || '').startsWith('You are a strict evaluator');
      const objective = body.auto_model_selection?.objective || (String(body.model).startsWith('auto-') ? String(body.model).slice(5) : '');
      const hard = objective === 'quality' || body.model === 'router-quality' || isJudge;
      const model = hard ? 'gpt-5.6-sol-2026-07-09' : 'gpt-5.6-luna-2026-07-09';
      const headers = { 'x-ms-served-model': hard ? 'gpt-5.6-sol@2026-07-09' : 'gpt-5.6-luna@2026-07-09' };
      if (String(body.model).startsWith('auto-')) {
        headers['x-ms-model-router-model'] = headers['x-ms-served-model'];
        headers['x-ms-model-router-mode'] = objective;
      }
      const content = isJudge
        ? 'Here you go: {"scores":[{"id":"A","score":8,"reason":"correct"},{"id":"B","score":6,"reason":"vague"}]}'
        : `answer from ${body.model}`;
      const usage = { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 };
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream', ...headers });
        res.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: 'Hel' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model, choices: [{ delta: { content: 'lo' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ model, choices: [], usage })}\n\n`);
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      return json(200, { model, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage }, headers);
    }
    return json(404, { error: 'nope' });
  });
  return { server, seen };
}
