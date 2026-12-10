// Input validation for the browser-facing API. Everything the browser sends is untrusted.
export class BadRequest extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const ROLES = new Set(['system', 'user', 'assistant']);
const MODES = new Set(['balanced', 'quality', 'cost']);
const EFFORTS = new Set(['low', 'medium', 'high']);
export const LIMITS = { messages: 24, contentChars: 8000, promptChars: 1500, compareTargets: 8, modelOverrides: 8 };

export function cleanMessages(messages) {
  if (!Array.isArray(messages) || messages.length === 0) throw new BadRequest('messages must be a non-empty array');
  if (messages.length > LIMITS.messages) throw new BadRequest(`at most ${LIMITS.messages} messages`);
  return messages.map((m, i) => {
    if (!m || typeof m !== 'object') throw new BadRequest(`message ${i} is not an object`);
    if (!ROLES.has(m.role)) throw new BadRequest(`message ${i} has an unsupported role`);
    if (typeof m.content !== 'string' || m.content.length === 0) throw new BadRequest(`message ${i} needs text content`);
    if (m.content.length > LIMITS.contentChars) throw new BadRequest(`message ${i} is longer than ${LIMITS.contentChars} characters`);
    return { role: m.role, content: m.content };
  });
}

export function cleanMode(mode, name = 'mode') {
  if (mode === undefined || mode === null || mode === '') return '';
  if (!MODES.has(mode)) throw new BadRequest(`${name} must be balanced, quality or cost`);
  return mode;
}

export function cleanEffort(effort) {
  if (effort === undefined || effort === null || effort === '') return '';
  if (!EFFORTS.has(effort)) throw new BadRequest('reasoningEffort must be low, medium or high');
  return effort;
}

export function cleanModelList(models) {
  if (models === undefined || models === null) return [];
  if (!Array.isArray(models) || models.length > LIMITS.modelOverrides) throw new BadRequest('models must be a short array of names');
  return models.map((n) => {
    if (typeof n !== 'string' || !/^[A-Za-z0-9._-]{2,64}$/.test(n)) throw new BadRequest('invalid model name in models');
    return n;
  });
}

export function cleanPrompt(prompt, max = LIMITS.promptChars) {
  if (typeof prompt !== 'string' || prompt.trim().length === 0) throw new BadRequest('prompt is required');
  if (prompt.length > max) throw new BadRequest(`prompt is longer than ${max} characters`);
  return prompt.trim();
}

export function pickTarget(targets, id) {
  const t = targets.find((x) => x.id === id);
  if (!t) throw new BadRequest('unknown target');
  return t;
}
