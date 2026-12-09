// Calls from this backend to the model gateways.
//   Scenario 1 - Azure API Management: keyless. The container app's user-assigned managed identity gets a
//                Microsoft Entra token and API Management validates it (validate-azure-ad-token).
//   Scenario 2 - Azure AI Gateway: a runtime API key kept as a Container Apps secret (lab shortcut; production
//                uses Microsoft Entra ID with roles scoped to an alias).
// UPSTREAM_BEARER (local runs and tests only) replaces the managed identity token.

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
    if (!r.ok) throw new Error(`Managed identity token request failed: HTTP ${r.status}`);
    const j = await r.json();
    if (!j.access_token) throw new Error('Managed identity returned no access_token');
    cached = { token: j.access_token, expiresOn: Number(j.expires_on) || Math.floor(now() / 1000) + 600 };
    return cached.token;
  };
}

export function createUpstream(cfg, { env = process.env, fetchImpl = fetch } = {}) {
  const apimToken = createTokenProvider({
    resource: cfg.apim.tokenResource,
    clientId: cfg.identityClientId,
    env,
    fetchImpl
  });

  async function apim(path, { method = 'POST', body, signal } = {}) {
    if (!cfg.apim.enabled) throw Object.assign(new Error('API Management is not configured (APIM_BASE)'), { status: 503 });
    const token = await apimToken();
    return fetchImpl(`${cfg.apim.base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal
    });
  }

  async function aigwChat(body, { signal } = {}) {
    if (!cfg.aigw.enabled) throw Object.assign(new Error('Azure AI Gateway is not configured (AIGW_BASE)'), { status: 503 });
    const headers = { 'content-type': 'application/json' };
    if (cfg.aigw.keyHeader === 'api-key') headers['api-key'] = cfg.aigw.apiKey;
    else headers.authorization = `Bearer ${cfg.aigw.apiKey || env.UPSTREAM_BEARER || ''}`;
    return fetchImpl(`${cfg.aigw.base}/models/openai/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal
    });
  }

  return { apim, aigwChat };
}
