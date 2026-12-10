// Contoso AI Chat - browser code. Plain DOM APIs only: model output is always rendered as text (textContent),
// never as HTML, so a model can't inject markup into the page.
'use strict';

// Output tokens including reasoning tokens that some models (Grok) report outside completion_tokens.
const outTokens = (u) => (u ? (u.completion_tokens ?? 0) + Math.max(0, (u.total_tokens ?? 0) - (u.prompt_tokens ?? 0) - (u.completion_tokens ?? 0)) : '?');
const $ = (id) => document.getElementById(id);
const state = { config: null, scenario: 1, messages: [], busy: false };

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
  if (meta.target) b.append(el('span', { class: 'badge', text: `alias ${meta.target}` }));
  if (meta.routerMode) b.append(el('span', { class: 'badge', text: `objective ${meta.routerMode}` }));
  if (meta.routerPick) b.append(el('span', { class: 'badge', text: `model router picked ${meta.routerPick}` }));
  if (meta.routerDetails?.model_router_details?.mode) b.append(el('span', { class: 'badge', text: `mode ${meta.routerDetails.model_router_details.mode}` }));
  if (meta.usage) b.append(el('span', { class: 'badge', text: `${meta.usage.prompt_tokens ?? '?'} in / ${outTokens(meta.usage)} out tokens` }));
  if (typeof meta.latencyMs === 'number') b.append(el('span', { class: 'badge', text: `${(meta.latencyMs / 1000).toFixed(2)} s` }));
  if (typeof meta.firstTokenMs === 'number') b.append(el('span', { class: 'badge', text: `first token ${(meta.firstTokenMs / 1000).toFixed(2)} s` }));
  b.append(el('span', { class: 'badge', text: fmtUsd(meta.cost) }));
  return b;
}

function allTargets() {
  return state.config?.targets || [];
}

function targets() {
  return allTargets().filter((t) => t.scenario === state.scenario || t.scenario === 0);
}

function labelOf(id) {
  return allTargets().find((t) => t.id === id)?.label || id;
}

function fillTargetSelect() {
  const sel = $('chat-target');
  const scenarioTargets = targets().filter((t) => t.scenario !== 0);
  const direct = targets().filter((t) => t.scenario === 0);
  const group = (label, list) => el('optgroup', { label }, ...list.map((t) => el('option', { value: t.id, text: `${t.id} - ${t.label}` })));
  sel.replaceChildren(
    group(state.scenario === 1 ? 'Scenario 1: model router deployments' : 'Scenario 2: gateway automatic selection', scenarioTargets),
    group('Direct models (baselines)', direct));
  updateHint();
}

function updateHint() {
  const t = allTargets().find((x) => x.id === $('chat-target').value);
  const objSel = $('chat-objective');
  objSel.disabled = !(t?.kind === 'auto');
  if (objSel.disabled) objSel.value = '';
  let hint = '';
  if (!t) hint = 'The gateway has no aliases configured yet.';
  else if (t.kind === 'router') hint = `AI Gateway alias "${t.id}" -> a Microsoft Foundry model router deployment whose routing mode is ${t.mode}. The mode is a setting of the deployment; the model router picks a model from its subset for every prompt.`;
  else if (t.kind === 'auto') hint = `AI Gateway alias "${t.id}" with automatic model selection (preview), objective ${t.mode}: model router ranks the alias's models for each prompt and the gateway calls your own deployment of the winner. The per-request objective overrides the alias's for one call.`;
  else if (t.kind === 'selfhosted') hint = 'AI Gateway alias "qwen" -> a custom model provider: Qwen on Azure Container Apps (Ollama, CPU, scales to zero, so the first answer can take a few minutes). Qwen is not in the model router pool.';
  else hint = `AI Gateway alias "${t.id}" -> one model deployment, no routing.`;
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
    target: $('chat-target').value,
    messages: state.messages,
    stream: $('chat-stream').checked
  };
  if (!$('chat-objective').disabled && $('chat-objective').value) body.objective = $('chat-objective').value;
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
  box.replaceChildren(el('legend', { text: 'Send the same prompt to (max 8)' }));
  const defaults = new Set(['router-balanced', 'router-quality', 'router-cost', 'auto-balanced', 'auto-quality', 'auto-cost', 'gpt-sol']);
  for (const t of allTargets()) {
    if (t.kind === 'selfhosted') continue;
    const cb = el('input', { type: 'checkbox', value: t.id });
    cb.checked = defaults.has(t.id);
    box.append(el('label', { class: 'check' }, cb, `${t.id}`));
  }
}

async function runCompare() {
  const prompt = $('cmp-prompt').value.trim();
  const picked = [...$('cmp-targets').querySelectorAll('input:checked')].map((c) => c.value);
  if (!prompt || picked.length === 0) return;
  $('cmp-run').disabled = true;
  $('cmp-summary').textContent = `Running ${picked.length} requests${$('cmp-judge').checked ? ' and the judge' : ''}...`;
  $('cmp-results').replaceChildren();
  try {
    const r = await api('/api/compare', { prompt, targets: picked, judge: $('cmp-judge').checked });
    const j = await r.json();
    const scores = new Map((j.judge?.scores || []).map((s) => [s.target, s]));
    const rows = j.results.map((x) => el('tr', {},
      el('td', { text: x.target }),
      el('td', { text: x.ok ? x.model : 'failed' }),
      el('td', { text: x.ok ? (x.routerPick ? `${x.routerPick} (${x.routerMode})` : (x.kind === 'router' ? 'inside Foundry' : '')) : '' }),
      el('td', { text: x.ok ? `${(x.latencyMs / 1000).toFixed(2)} s` : '' }),
      el('td', { text: x.ok && x.usage ? `${x.usage.prompt_tokens} / ${outTokens(x.usage)}` : '' }),
      el('td', { text: x.ok ? fmtUsd(x.cost) : '' }),
      el('td', { text: scores.has(x.target) ? `${scores.get(x.target).score}/10` : '' })));
    const table = el('table', {},
      el('thead', {}, el('tr', {}, ...['Alias', 'Model that answered', 'Routing decision', 'Latency', 'Tokens in / out', 'Estimated cost', 'Judge'].map((h) => el('th', { text: h })))),
      el('tbody', {}, ...rows));
    const judgeNote = j.judge
      ? el('p', { class: 'meta', text: j.judge.error ? `Judge: ${j.judge.error}` : `Judge: ${j.judge.judgeTarget} (${j.judge.model}), ${fmtUsd(j.judge.cost)}` })
      : null;
    $('cmp-summary').replaceChildren(table, judgeNote || '');
    for (const x of j.results) {
      const s = scores.get(x.target);
      const card = el('article', { class: `card${x.ok ? '' : ' failed'}` },
        el('h3', { text: `${x.target} - ${labelOf(x.target)}` }),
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

function table(headers, rows) {
  return el('table', {},
    el('thead', {}, el('tr', {}, ...headers.map((h) => el('th', { text: h })))),
    el('tbody', {}, ...rows.map((cells) => el('tr', {}, ...cells.map((c) => el('td', { text: c ?? '' }))))));
}

async function loadSetup() {
  const body = $('setup-body');
  const aliases = $('setup-aliases');
  body.textContent = 'Loading...';
  aliases.textContent = '';
  try {
    const j = await (await api('/api/info')).json();
    aliases.replaceChildren(table(
      ['Alias (model value)', 'Backend models', 'Automatic selection objective', 'Routing order', 'Per-request overrides', 'Token limit'],
      (j.aliases || []).map((a) => [
        a.name,
        a.backends.map((m, i) => (a.selectors[i] ? `${m} (${a.selectors[i]})` : m)).join(', '),
        a.objective || 'off',
        a.selectionOrder.join(' -> ') || 'priority',
        a.overrides.join(', ') || 'none',
        a.policies.filter((p) => p.type === 'tokenLimit').map((p) => `${p.count} / ${p.period} per ${(p.counterKey || []).join('+') || 'all'}`).join('; ')
      ])));
    body.replaceChildren(table(
      ['Foundry resource', 'Deployment', 'Model', 'SKU / units', 'Routing mode - subset', 'State'],
      (j.deployments || []).map((d) => [
        d.account, d.name, `${d.model} ${d.version}`, `${d.sku} ${d.capacity ?? ''}`,
        d.routing ? `${d.routing.mode} - ${d.routing.models.join(', ') || 'full pool'}` : '', d.state
      ])));
    if ((j.errors || []).length) body.append(el('p', { class: 'meta', text: `Not readable: ${j.errors.join('; ')}` }));
  } catch (e) {
    body.textContent = `Could not read the routing settings: ${e.message}`;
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
  $('foot-version').textContent = `Version ${state.config.version} - gateway ${state.config.gateway.name || 'not configured'}`;
  const hasAuto = allTargets().some((t) => t.scenario === 2);
  const radio2 = document.querySelector('input[name="scenario"][value="2"]');
  radio2.disabled = !hasAuto;
  $('scenario-2-label').classList.toggle('disabled', !hasAuto);
  if (!hasAuto) $('scenario-2-label').title = 'No automatic model selection aliases on the gateway yet.';
  for (const r of document.querySelectorAll('input[name="scenario"]')) {
    r.addEventListener('change', () => { state.scenario = Number(r.value); state.messages = []; $('chat-log').replaceChildren(); fillTargetSelect(); });
  }
  fillTargetSelect();
  buildCompareTargets();
}

document.addEventListener('DOMContentLoaded', init);
