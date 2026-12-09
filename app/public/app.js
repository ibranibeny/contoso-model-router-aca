// Contoso AI Chat - browser code. Plain DOM APIs only: model output is always rendered as text (textContent),
// never as HTML, so a model can't inject markup into the page.
'use strict';

const $ = (id) => document.getElementById(id);
const state = { config: null, route: 'apim', messages: [], busy: false };

const PRESETS = [
  { label: 'Greeting', text: 'Say hello to our new team member Dewi in one friendly sentence, in Bahasa Indonesia.' },
  { label: 'Extraction', text: 'Extract the invoice number, date, total and currency as JSON: "Invoice INV-2026-0412 dated 3 Dec 2026, total due IDR 18.750.000, payable within 30 days."' },
  { label: 'Code', text: 'Write a TypeScript function that validates an Indonesian NIK (16 digits: province, regency, district, birth date with +40 for women, serial). Include unit tests.' },
  { label: 'Reasoning', text: 'A train leaves Jakarta at 09:10 at 80 km/h toward Bandung (150 km). Another leaves Bandung at 09:40 at 70 km/h toward Jakarta. When and where do they meet? Show the reasoning.' },
  { label: 'Architecture', text: 'We serve 2,000 internal users with a chat assistant. Compare calling a model router deployment directly with routing through an AI gateway alias. Give a recommendation with trade-offs for cost, governance and latency.' }
];

function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const c of children) if (c !== null && c !== undefined) n.append(c);
  return n;
}

function fmtUsd(cost) {
  if (!cost || cost.usd === null || cost.usd === undefined) return 'cost n/a (price not published)';
  if (cost.usd === 0) return '$0 per token (self-hosted)';
  return `≈ $${cost.usd < 0.01 ? cost.usd.toFixed(6) : cost.usd.toFixed(4)}`;
}

function badgesFor(meta) {
  const b = el('div', { class: 'badges' });
  if (meta.model) b.append(el('span', { class: 'badge model', text: meta.model }));
  if (meta.target) b.append(el('span', { class: 'badge', text: `target ${meta.target}` }));
  if (meta.routerDetails?.model_router_details?.mode) b.append(el('span', { class: 'badge', text: `mode ${meta.routerDetails.model_router_details.mode}` }));
  if (meta.gateway?.['x-gw-route']) b.append(el('span', { class: 'badge', text: meta.gateway['x-gw-route'] }));
  if (meta.usage) b.append(el('span', { class: 'badge', text: `${meta.usage.prompt_tokens ?? '?'} in / ${meta.usage.completion_tokens ?? '?'} out tokens` }));
  if (typeof meta.latencyMs === 'number') b.append(el('span', { class: 'badge', text: `${(meta.latencyMs / 1000).toFixed(2)} s` }));
  if (typeof meta.firstTokenMs === 'number') b.append(el('span', { class: 'badge', text: `first token ${(meta.firstTokenMs / 1000).toFixed(2)} s` }));
  b.append(el('span', { class: 'badge', text: fmtUsd(meta.cost) }));
  return b;
}

function targets(route) {
  return state.config?.routes?.[route]?.targets || [];
}

function fillTargetSelect() {
  const sel = $('chat-target');
  sel.replaceChildren(...targets(state.route).map((t) => el('option', { value: t.id, text: t.label })));
  updateHint();
}

function updateHint() {
  const t = targets(state.route).find((x) => x.id === $('chat-target').value);
  const modeSel = $('chat-mode');
  modeSel.disabled = !(state.route === 'apim' && t?.kind === 'router');
  let hint = '';
  if (!t) hint = 'This gateway has no targets configured yet.';
  else if (t.kind === 'router') hint = `Model router deployment "${t.id}" - its routing mode is set on the deployment. The per-request mode (preview) overrides it for one call.`;
  else if (t.kind === 'auto') hint = `AI Gateway alias "${t.id}": model router ranks the alias's models for each prompt and the gateway serves the request from your own deployment.`;
  else if (t.kind === 'selfhosted') hint = 'Qwen runs in a container on Azure Container Apps (Ollama). It is not in the model router pool, so the gateway routes to it directly.';
  else hint = `A direct model deployment ("${t.id}"), no routing.`;
  $('chat-hint').textContent = hint;
}

async function api(path, body) {
  const r = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  if (!r.ok) {
    let msg = `HTTP ${r.status}`;
    try { const j = await r.json(); msg = j.error || msg; } catch { /* not JSON */ }
    throw new Error(msg);
  }
  return r;
}

function addMessage(role, text) {
  const m = el('div', { class: `msg ${role}` }, el('div', { class: 'text', text }));
  $('chat-log').append(m);
  $('chat-log').scrollTop = $('chat-log').scrollHeight;
  return m;
}

async function sendChat(ev) {
  ev.preventDefault();
  if (state.busy) return;
  const text = $('chat-input').value.trim();
  if (!text) return;
  state.busy = true;
  $('chat-send').disabled = true;
  state.messages.push({ role: 'user', content: text });
  state.messages = state.messages.slice(-24);
  addMessage('user', text);
  $('chat-input').value = '';
  const bubble = addMessage('assistant', '');
  const textNode = bubble.querySelector('.text');
  const body = {
    route: state.route,
    target: $('chat-target').value,
    messages: state.messages,
    stream: $('chat-stream').checked
  };
  if (!$('chat-mode').disabled && $('chat-mode').value) body.mode = $('chat-mode').value;
  try {
    const r = await api('/api/chat', body);
    if (!body.stream) {
      const j = await r.json();
      textNode.textContent = j.content || '(empty answer)';
      bubble.append(badgesFor(j));
      state.messages.push({ role: 'assistant', content: j.content || '' });
    } else {
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      let answer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const evt = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const line = evt.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;
          let j;
          try { j = JSON.parse(data); } catch { continue; }
          if (j.type === 'delta') { answer += j.content; textNode.textContent = answer; }
          else if (j.type === 'meta') bubble.append(badgesFor(j));
          else if (j.type === 'error') bubble.append(el('div', { class: 'badge', text: j.message }));
          $('chat-log').scrollTop = $('chat-log').scrollHeight;
        }
      }
      state.messages.push({ role: 'assistant', content: answer });
    }
  } catch (e) {
    bubble.className = 'msg error';
    textNode.textContent = `Request failed: ${e.message}`;
    state.messages.pop();
  } finally {
    state.busy = false;
    $('chat-send').disabled = false;
  }
}

function buildCompareTargets() {
  const box = $('cmp-targets');
  box.replaceChildren(el('legend', { text: 'Send the same prompt to' }));
  const defaults = new Set(['apim:router-balanced', 'apim:router-quality', 'apim:router-cost', 'apim:gpt-sol']);
  for (const route of ['apim', 'aigw']) {
    if (!state.config?.routes?.[route]?.enabled) continue;
    for (const t of targets(route)) {
      if (t.kind === 'selfhosted') continue;
      const id = `${route}:${t.id}`;
      const cb = el('input', { type: 'checkbox', value: id });
      cb.checked = defaults.has(id) || (route === 'aigw' && t.kind === 'auto');
      box.append(el('label', { class: 'check' }, cb, `${route === 'apim' ? 'APIM' : 'AI Gateway'} · ${t.id}`));
    }
  }
}

async function runCompare() {
  const prompt = $('cmp-prompt').value.trim();
  const picked = [...$('cmp-targets').querySelectorAll('input:checked')].map((c) => {
    const [route, target] = c.value.split(':');
    return { route, target };
  });
  if (!prompt || picked.length === 0) return;
  $('cmp-run').disabled = true;
  $('cmp-summary').textContent = `Running ${picked.length} requests${$('cmp-judge').checked ? ' and the judge' : ''}...`;
  $('cmp-results').replaceChildren();
  try {
    const r = await api('/api/compare', { prompt, targets: picked, judge: $('cmp-judge').checked });
    const j = await r.json();
    const scores = new Map((j.judge?.scores || []).map((s) => [s.target, s]));
    const rows = j.results.map((x) => el('tr', {},
      el('td', { text: `${x.route === 'aigw' ? 'AI Gateway' : 'APIM'} · ${x.target}` }),
      el('td', { text: x.ok ? x.model : 'failed' }),
      el('td', { text: x.ok ? `${(x.latencyMs / 1000).toFixed(2)} s` : '' }),
      el('td', { text: x.ok && x.usage ? `${x.usage.prompt_tokens} / ${x.usage.completion_tokens}` : '' }),
      el('td', { text: x.ok ? fmtUsd(x.cost) : '' }),
      el('td', { text: scores.has(x.target) ? `${scores.get(x.target).score}/10` : '' })));
    const table = el('table', {},
      el('thead', {}, el('tr', {}, ...['Target', 'Model that answered', 'Latency', 'Tokens in / out', 'Estimated cost', 'Judge'].map((h) => el('th', { text: h })))),
      el('tbody', {}, ...rows));
    const judgeNote = j.judge
      ? el('p', { class: 'meta', text: j.judge.error ? `Judge: ${j.judge.error}` : `Judge: ${j.judge.judgeTarget} (${j.judge.model}), ${fmtUsd(j.judge.cost)}` })
      : null;
    $('cmp-summary').replaceChildren(table, judgeNote || '');
    for (const x of j.results) {
      const s = scores.get(x.target);
      const card = el('article', { class: `card${x.ok ? '' : ' failed'}` },
        el('h3', { text: `${x.route === 'aigw' ? 'AI Gateway' : 'APIM'} · ${x.target}` }),
        x.ok ? badgesFor(x) : el('p', { text: x.error }),
        s ? el('p', {}, el('span', { class: 'score', text: `${s.score}/10 ` }), s.reason) : null,
        x.ok ? el('div', { class: 'answer', text: x.content }) : null);
      $('cmp-results').append(card);
    }
  } catch (e) {
    $('cmp-summary').textContent = `Comparison failed: ${e.message}`;
  } finally {
    $('cmp-run').disabled = false;
  }
}

async function runImage() {
  const prompt = $('img-prompt').value.trim();
  if (!prompt) return;
  $('img-run').disabled = true;
  $('img-meta').textContent = 'Generating...';
  $('img-out').replaceChildren();
  try {
    const r = await api('/api/image', { prompt, size: $('img-size').value, quality: $('img-quality').value });
    const j = await r.json();
    $('img-meta').textContent = `${j.model} · ${j.size} · ${(j.latencyMs / 1000).toFixed(1)} s`;
    $('img-out').append(el('img', { src: `data:image/png;base64,${j.b64}`, alt: prompt.slice(0, 200) }));
  } catch (e) {
    $('img-meta').textContent = `Image request failed: ${e.message}`;
  } finally {
    $('img-run').disabled = false;
  }
}

async function loadSetup() {
  const body = $('setup-body');
  body.textContent = 'Loading...';
  try {
    const j = await (await api('/api/info')).json();
    const rows = [];
    for (const acct of j.accounts || []) {
      for (const d of acct.deployments || []) {
        const routing = d.routing ? `${d.routing.mode || 'balanced'} · ${(d.routing.models || []).map((m) => m.name).join(', ') || 'full pool'}` : '';
        rows.push(el('tr', {},
          el('td', { text: acct.name }),
          el('td', { text: d.name }),
          el('td', { text: `${d.model?.name || ''} ${d.model?.version || ''}` }),
          el('td', { text: `${d.sku?.name || ''} ${d.sku?.capacity ?? ''}` }),
          el('td', { text: routing }),
          el('td', { text: d.state || '' })));
      }
    }
    body.replaceChildren(el('table', {},
      el('thead', {}, el('tr', {}, ...['Foundry resource', 'Deployment', 'Model', 'SKU / units', 'Routing mode · subset', 'State'].map((h) => el('th', { text: h })))),
      el('tbody', {}, ...rows)));
  } catch (e) {
    body.textContent = `Could not read the deployments: ${e.message}`;
  }
}

function switchTab(name) {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === name));
  for (const s of document.querySelectorAll('.tab')) s.classList.toggle('active', s.id === `tab-${name}`);
  if (name === 'setup') loadSetup();
}

async function init() {
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => switchTab(b.dataset.tab));
  $('chat-form').addEventListener('submit', sendChat);
  $('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chat-form').requestSubmit(); } });
  $('chat-target').addEventListener('change', updateHint);
  $('chat-clear').addEventListener('click', () => { state.messages = []; $('chat-log').replaceChildren(); });
  $('cmp-run').addEventListener('click', runCompare);
  $('img-run').addEventListener('click', runImage);
  $('setup-refresh').addEventListener('click', loadSetup);
  $('cmp-presets').append(...PRESETS.map((p) => el('button', { type: 'button', text: p.label, onclick: () => { $('cmp-prompt').value = p.text; } })));
  $('cmp-prompt').value = PRESETS[3].text;
  try {
    state.config = await (await api('/api/config')).json();
  } catch (e) {
    $('chat-hint').textContent = `Configuration could not be loaded: ${e.message}`;
    return;
  }
  $('foot-version').textContent = `Version ${state.config.version}`;
  const aigwOn = state.config.routes.aigw.enabled;
  const aigwRadio = document.querySelector('input[name="route"][value="aigw"]');
  aigwRadio.disabled = !aigwOn;
  $('route-aigw-label').classList.toggle('disabled', !aigwOn);
  if (!aigwOn) $('route-aigw-label').title = 'Scenario 2 is not set up yet (run the AI Gateway job of the deploy workflow).';
  for (const r of document.querySelectorAll('input[name="route"]')) {
    r.addEventListener('change', () => { state.route = r.value; state.messages = []; $('chat-log').replaceChildren(); fillTargetSelect(); });
  }
  fillTargetSelect();
  buildCompareTargets();
}

document.addEventListener('DOMContentLoaded', init);
