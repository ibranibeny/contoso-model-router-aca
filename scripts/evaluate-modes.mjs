#!/usr/bin/env node
// Finds the right model router mode with data instead of opinion.
// Runs every prompt of scripts/prompts/eval-set.json through:
//   - the three model router deployments (Balanced, Quality, Cost) and the quality baseline (gpt-sol), via API Management
//   - optionally the AI Gateway aliases with automatic model selection (auto-balanced, auto-quality, auto-cost)
// then scores every answer with an LLM judge (same rubric, answers anonymised and shuffled) and writes
// results.json + report.md: quality, cost, latency and the models each mode picked, per category.
//
// Environment: APIM_BASE (https://<apim>.azure-api.net/ai), APIM_TOKEN (Entra token, audience cognitiveservices)
//              AIGW_BASE + AIGW_KEY (optional), JUDGE_TARGET (default gpt-sol), CONCURRENCY (default 2)
// Usage:       node scripts/evaluate-modes.mjs --out out/eval [--set scripts/prompts/eval-set.json] [--limit 6]
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateCost, normalizeModel } from '../app/lib/pricing.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : dflt; };
const OUT = arg('out', 'out/eval');
const SET = arg('set', path.join(HERE, 'prompts', 'eval-set.json'));
const LIMIT = Number(arg('limit', '0'));
const env = process.env;
const APIM = (env.APIM_BASE || '').replace(/\/+$/, '');
const AIGW = (env.AIGW_BASE || '').replace(/\/+$/, '');
const JUDGE = env.JUDGE_TARGET || 'gpt-sol';
const CONCURRENCY = Number(env.CONCURRENCY || 2);
const ROUTER_FEE = env.ROUTER_FEE_PER_1M_INPUT ? Number(env.ROUTER_FEE_PER_1M_INPUT) : null;

if (!APIM || !env.APIM_TOKEN) {
  console.error('Set APIM_BASE and APIM_TOKEN (see the header of this file).');
  process.exit(2);
}

const TARGETS = [
  { route: 'apim', id: 'router-balanced', kind: 'router' },
  { route: 'apim', id: 'router-quality', kind: 'router' },
  { route: 'apim', id: 'router-cost', kind: 'router' },
  { route: 'apim', id: 'gpt-sol', kind: 'baseline' }
];
if (AIGW && env.AIGW_KEY) {
  for (const id of ['auto-balanced', 'auto-quality', 'auto-cost']) TARGETS.push({ route: 'aigw', id, kind: 'auto' });
}

async function chat(t, messages, maxTokens = 2000) {
  const started = performance.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 240_000);
  try {
    let r;
    if (t.route === 'aigw') {
      r = await fetch(`${AIGW}/models/openai/v1/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AIGW_KEY}` },
        body: JSON.stringify({ model: t.id, messages }),
        signal: ac.signal
      });
    } else {
      r = await fetch(`${APIM}/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.APIM_TOKEN}` },
        body: JSON.stringify({ target: t.id, messages, max_completion_tokens: maxTokens }),
        signal: ac.signal
      });
    }
    const ms = Math.round(performance.now() - started);
    const text = await r.text();
    if (!r.ok) return { ok: false, ms, error: `HTTP ${r.status}: ${text.slice(0, 300)}` };
    const j = JSON.parse(text);
    const model = j.model || '';
    return {
      ok: true,
      ms,
      model,
      family: normalizeModel(model),
      usage: j.usage || null,
      content: j.choices?.[0]?.message?.content ?? '',
      cost: estimateCost(model, j.usage, { routerFeePer1MInput: ROUTER_FEE, viaRouter: t.kind === 'router' })
    };
  } catch (e) {
    return { ok: false, ms: Math.round(performance.now() - started), error: String(e.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

const JUDGE_SYSTEM = [
  'You are a strict evaluator of answers to a user question.',
  'Score each answer from 1 to 10 for correctness, completeness and clarity, as a careful senior engineer would.',
  'If a reference answer is given, correctness against it matters most. Ignore length unless it hurts clarity.',
  'Reply with JSON only: {"scores":[{"id":"A","score":7,"reason":"one short sentence"}]}'
].join(' ');

async function judge(p, answers) {
  const ok = answers.filter((a) => a.res.ok);
  if (ok.length === 0) return new Map();
  const labels = 'ABCDEFGHIJ';
  const shuffled = ok.map((a) => ({ a, r: Math.random() })).sort((x, y) => x.r - y.r).map((x) => x.a);
  const byLabel = new Map(shuffled.map((a, i) => [labels[i], a.key]));
  const body = [`Question:\n${p.prompt}`, p.reference ? `Reference answer:\n${p.reference}` : '',
    ...shuffled.map((a, i) => `Answer ${labels[i]}:\n${a.res.content}`)].filter(Boolean).join('\n\n---\n\n');
  const res = await chat({ route: 'apim', id: JUDGE, kind: 'judge' }, [
    { role: 'system', content: JUDGE_SYSTEM }, { role: 'user', content: body }], 1500);
  const scores = new Map();
  if (!res.ok) return scores;
  const m = res.content.match(/\{[\s\S]*\}/);
  try {
    for (const s of JSON.parse(m ? m[0] : '{}').scores || []) {
      if (byLabel.has(s.id)) scores.set(byLabel.get(s.id), { score: Number(s.score), reason: String(s.reason || '').slice(0, 240) });
    }
  } catch { /* the judge answered something that isn't JSON: no scores for this prompt */ }
  scores.judgeCost = res.cost?.usd ?? null;
  return scores;
}

const pct = (arr, q) => {
  if (arr.length === 0) return null;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
const f = (n, d = 2) => (n === null || n === undefined || Number.isNaN(n) ? 'n/a' : Number(n).toFixed(d));

const set = JSON.parse(await readFile(SET, 'utf8'));
const prompts = LIMIT > 0 ? set.prompts.slice(0, LIMIT) : set.prompts;
await mkdir(OUT, { recursive: true });

const rows = [];
let judgeCost = 0;
for (const p of prompts) {
  const messages = [{ role: 'user', content: p.prompt }];
  const answers = await pool(TARGETS, CONCURRENCY, async (t) => ({ key: `${t.route}:${t.id}`, t, res: await chat(t, messages) }));
  const scores = await judge(p, answers);
  if (typeof scores.judgeCost === 'number') judgeCost += scores.judgeCost;
  for (const a of answers) {
    const s = scores.get(a.key);
    rows.push({
      prompt: p.id, category: p.category, route: a.t.route, target: a.t.id, kind: a.t.kind,
      ok: a.res.ok, error: a.res.error || null, model: a.res.model || null, family: a.res.family || null,
      ms: a.res.ms, usage: a.res.usage || null, costUsd: a.res.cost?.usd ?? null, score: s ? s.score : null,
      reason: s ? s.reason : null, answer: a.res.ok ? a.res.content.slice(0, 4000) : null
    });
  }
  console.log(`${p.id.padEnd(3)} ${answers.map((a) => `${a.t.id}=${a.res.ok ? `${a.res.family || '?'}:${scores.get(a.key)?.score ?? '-'}` : 'ERR'}`).join('  ')}`);
}

// Aggregate per target
const summaryRows = TARGETS.map((t) => {
  const r = rows.filter((x) => x.route === t.route && x.target === t.id);
  const okRows = r.filter((x) => x.ok);
  const scores = okRows.map((x) => x.score).filter((x) => typeof x === 'number');
  const costs = okRows.map((x) => x.costUsd);
  const knownCosts = costs.filter((x) => typeof x === 'number');
  const mix = {};
  for (const x of okRows) mix[x.family || 'unknown'] = (mix[x.family || 'unknown'] || 0) + 1;
  return {
    target: `${t.route}:${t.id}`, kind: t.kind, n: r.length, ok: okRows.length,
    avgScore: avg(scores), p50ms: pct(okRows.map((x) => x.ms), 0.5), p95ms: pct(okRows.map((x) => x.ms), 0.95),
    tokensIn: okRows.reduce((a, x) => a + (x.usage?.prompt_tokens || 0), 0),
    tokensOut: okRows.reduce((a, x) => a + (x.usage?.completion_tokens || 0), 0),
    costUsd: knownCosts.reduce((a, b) => a + b, 0), costComplete: knownCosts.length === costs.length, modelMix: mix
  };
});

const baseline = summaryRows.find((s) => s.target === `apim:${JUDGE}`) || summaryRows.find((s) => s.kind === 'baseline');
const byCategory = {};
for (const x of rows.filter((r) => r.ok)) {
  const k = `${x.category}|${x.route}:${x.target}`;
  byCategory[k] = byCategory[k] || { scores: [], models: {} };
  if (typeof x.score === 'number') byCategory[k].scores.push(x.score);
  byCategory[k].models[x.family] = (byCategory[k].models[x.family] || 0) + 1;
}

// The decision rule from Learn ("Evaluate model router"): start with Balanced; if quality falls short of your bar,
// switch to Quality; if quality is acceptable but savings are small, try Cost. Change one lever at a time.
const QUALITY_GAP = Number(env.QUALITY_GAP || 0.5);
const SMALL_SAVING = Number(env.SMALL_SAVING || 0.2);
const bal = summaryRows.find((s) => s.target === 'apim:router-balanced');
let advice = 'Not enough data for a recommendation.';
if (bal && baseline && bal.avgScore !== null && baseline.avgScore !== null && baseline.costUsd > 0) {
  const gap = baseline.avgScore - bal.avgScore;
  const saving = 1 - bal.costUsd / baseline.costUsd;
  if (gap > QUALITY_GAP) advice = `Balanced scores ${f(gap)} points below the baseline (more than ${QUALITY_GAP}): try the Quality mode, then re-run.`;
  else if (saving < SMALL_SAVING) advice = `Balanced is within ${QUALITY_GAP} points of the baseline but saves only ${f(saving * 100, 0)}%: try the Cost mode, then re-run.`;
  else advice = `Balanced is within ${QUALITY_GAP} points of the baseline and saves ${f(saving * 100, 0)}% of its cost: keep Balanced.`;
}

const result = { at: new Date().toISOString(), set: path.basename(SET), prompts: prompts.length, judge: JUDGE, judgeCostUsd: judgeCost, advice, summary: summaryRows, byCategory, rows };
await writeFile(path.join(OUT, 'results.json'), JSON.stringify(result, null, 2));

const md = [];
md.push(`# Model router mode evaluation (${result.at})`, '');
md.push(`${prompts.length} prompts from \`${result.set}\`, judge \`${JUDGE}\` (same rubric, answers anonymised and shuffled). Costs are estimates from list prices; "partial" means a model without a published price answered some prompts.`, '');
md.push(`**Recommendation:** ${advice}`, '');
md.push('| Target | Answered | Avg judge score | p50 / p95 latency | Tokens in / out | Est. cost (USD) | Models picked |', '|---|---|---|---|---|---|---|');
for (const s of summaryRows) {
  md.push(`| ${s.target} | ${s.ok}/${s.n} | ${f(s.avgScore)} | ${f(s.p50ms / 1000, 1)} s / ${f(s.p95ms / 1000, 1)} s | ${s.tokensIn} / ${s.tokensOut} | ${f(s.costUsd, 4)}${s.costComplete ? '' : ' (partial)'} | ${Object.entries(s.modelMix).map(([k, v]) => `${k} x${v}`).join(', ')} |`);
}
md.push('', '## By category', '', '| Category | Target | Avg score | Models |', '|---|---|---|---|');
for (const [k, v] of Object.entries(byCategory).sort()) {
  const [cat, tgt] = k.split('|');
  md.push(`| ${cat} | ${tgt} | ${f(avg(v.scores))} | ${Object.entries(v.models).map(([m, c]) => `${m} x${c}`).join(', ')} |`);
}
md.push('', `Judge cost: ${f(judgeCost, 4)} USD. Caveat: the judge is also the baseline model, which can favour its own answers; confirm close calls with Foundry evaluations.`);
await writeFile(path.join(OUT, 'report.md'), `${md.join('\n')}\n`);
console.log(`\n${advice}\nWrote ${path.join(OUT, 'results.json')} and report.md`);
