// Calls from this backend to Azure. Keyless: the container app's user-assigned managed identity gets a Microsoft Entra
// token for each audience and sends it as a bearer token.
//   chat   Azure AI Gateway, Chat Completions on <gateway>/default/models/openai/v1 (resource https://ai.gateway.azure.com,
//          role AI Gateway Models User on the gateway's default workspace)
//   image  the MAI image API of the media Foundry resource (resource https://cognitiveservices.azure.com, role Cognitive
//          Services User). Image generation isn't one of the AI Gateway's model APIs.
//   arm    Azure Resource Manager, read-only (Reader), for the Routing setup view
// UPSTREAM_BEARER (local runs and tests only) replaces the managed identity tokens.

export function createTokenProvider({ resource, clientId, env = process.env, fetchImpl = fetch, now = () => Date.now() }) {
  let cached = null;
  return async function getToken() {
    if (env.UPSTREAM_BEARER) return env.UPSTREAM_BEARER;
    if (cached && cached.expiresOn * 1000 - 5 * 60 * 1000 > now()) return cached.token;
    const endpoint = env.IDENTITY_ENDPOINT;
    const header = env.IDENTITY_HEADER;
    if (!endpoint || !header) {
      throw new Error('No managed identity endpoint (IDENTITY_ENDPOINT/IDENTITY_HEADER) and no UPSTREAM_BEARER for local runs');
    }
    const u = new URL(endpoint);
    u.searchParams.set('api-version', '2019-08-01');
    u.searchParams.set('resource', resource);
    if (clientId) u.searchParams.set('client_id', clientId);
    const r = await fetchImpl(u, { headers: { 'X-IDENTITY-HEADER': header } });
    if (!r.ok) throw new Error(`Managed identity token request for ${resource} failed: HTTP ${r.status}`);
    const j = await r.json();
    if (!j.access_token) throw new Error('Managed identity returned no access_token');
    cached = { token: j.access_token, expiresOn: Number(j.expires_on) || Math.floor(now() / 1000) + 600 };
    return cached.token;
  };
}

function unavailable(message) {
  return Object.assign(new Error(message), { status: 503 });
}

export function createUpstream(cfg, { env = process.env, fetchImpl = fetch } = {}) {
  const token = (resource) => createTokenProvider({ resource, clientId: cfg.identityClientId, env, fetchImpl });
  const tokens = {
    gateway: token(cfg.gateway.tokenResource),
    media: token(cfg.media.tokenResource),
    arm: token(cfg.arm.tokenResource)
  };

  async function chat(body, { signal } = {}) {
    if (!cfg.gateway.enabled) throw unavailable('Azure AI Gateway is not configured (AIGW_BASE)');
    const t = await tokens.gateway();
    return fetchImpl(`${cfg.gateway.base}/models/openai/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` },
      body: JSON.stringify(body),
      signal
    });
  }

  async function image({ deployment, prompt, width, height }, { signal } = {}) {
    if (!cfg.media.endpoint) throw unavailable('The MAI image endpoint is not configured (MEDIA_ENDPOINT)');
    const t = await tokens.media();
    return fetchImpl(`${cfg.media.endpoint}/mai/v1/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` },
      body: JSON.stringify({ model: deployment, prompt, width, height }),
      signal
    });
  }

  // GET on Azure Resource Manager. Only paths built from the resource IDs in the configuration are ever requested.
  async function arm(pathAndQuery, { signal } = {}) {
    const t = await tokens.arm();
    return fetchImpl(`${cfg.arm.base}${pathAndQuery}`, { headers: { authorization: `Bearer ${t}` }, signal });
  }

  return { chat, image, arm };
}
