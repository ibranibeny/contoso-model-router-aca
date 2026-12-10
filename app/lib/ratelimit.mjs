// Fixed-window limiter per client key. In-memory, per replica: a cost guard for the demo, not a security boundary
// (Azure AI Gateway enforces the token limits per caller identity).
export class RateLimiter {
  constructor({ limit, windowMs, now = () => Date.now() }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.now = now;
    this.hits = new Map();
  }

  take(key) {
    const t = this.now();
    const e = this.hits.get(key);
    if (!e || t - e.start >= this.windowMs) {
      this.hits.set(key, { start: t, count: 1 });
      this.#sweep(t);
      return { ok: true, retryAfterSec: 0 };
    }
    if (e.count >= this.limit) {
      return { ok: false, retryAfterSec: Math.ceil((e.start + this.windowMs - t) / 1000) };
    }
    e.count += 1;
    return { ok: true, retryAfterSec: 0 };
  }

  #sweep(t) {
    if (this.hits.size < 5000) return;
    for (const [k, v] of this.hits) if (t - v.start >= this.windowMs) this.hits.delete(k);
  }
}
