import test from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter } from '../lib/ratelimit.mjs';

test('allows up to the limit in a window, then asks the caller to wait', () => {
  let t = 0;
  const rl = new RateLimiter({ limit: 2, windowMs: 1000, now: () => t });
  assert.equal(rl.take('a').ok, true);
  assert.equal(rl.take('a').ok, true);
  const third = rl.take('a');
  assert.equal(third.ok, false);
  assert.equal(third.retryAfterSec, 1);
  assert.equal(rl.take('b').ok, true);
  t = 1000;
  assert.equal(rl.take('a').ok, true);
});
