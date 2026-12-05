import assert from 'node:assert/strict';
import test from 'node:test';
import { PinRateLimiter } from './pinRateLimit';

test('allows up to 5 failed PIN attempts and blocks the 6th within window', () => {
  const limiter = new PinRateLimiter(5, 60_000);
  const key = 'rtc:pinrl:127.0.0.1:room:rapat-pin-tim';
  const t0 = 1_700_000_000_000;

  for (let i = 0; i < 5; i += 1) {
    const check = limiter.check(key, t0 + i * 1000);
    assert.equal(check.blocked, false);
    assert.equal(check.remainingAttempts, 5 - i);
    limiter.recordFailure(key, t0 + i * 1000);
  }

  const blockedCheck = limiter.check(key, t0 + 10_000);
  assert.equal(blockedCheck.blocked, true);
  assert.equal(blockedCheck.remainingAttempts, 0);
  assert.equal(blockedCheck.retryAfterSec, 50);
});

test('resets block automatically after TTL window expires', () => {
  const limiter = new PinRateLimiter(5, 60_000);
  const key = 'rtc:pinrl:10.0.0.2:room:rapat-pin-tim';
  const t0 = 1_700_000_000_000;

  for (let i = 0; i < 5; i += 1) {
    limiter.recordFailure(key, t0);
  }
  assert.equal(limiter.check(key, t0 + 59_999).blocked, true);
  assert.equal(limiter.check(key, t0 + 60_000).blocked, false);
});

test('clears failed attempts immediately on valid PIN', () => {
  const limiter = new PinRateLimiter(5, 60_000);
  const key = 'rtc:pinrl:10.0.0.3:room:rapat-pin-tim';
  const t0 = 1_700_000_000_000;

  limiter.recordFailure(key, t0);
  limiter.recordFailure(key, t0 + 1000);
  assert.equal(limiter.check(key, t0 + 2000).remainingAttempts, 3);

  limiter.clear(key);
  assert.equal(limiter.check(key, t0 + 3000).remainingAttempts, 5);
});
