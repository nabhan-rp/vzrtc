/**
 * Pure TTL PIN Brute-Force Rate Limiter
 * Mirrors Cloudflare Workers KV (RTC_CACHE_KV, key: rtc:pinrl:<ip>:<service>:<slug>)
 * Allows up to maxAttempts failed PIN verifications within windowMs before returning blocked.
 */

export interface PinRateLimitEntry {
  count: number;
  resetAt: number;
}

export interface PinRateLimitCheck {
  blocked: boolean;
  retryAfterSec: number;
  remainingAttempts: number;
}

export class PinRateLimiter {
  private readonly store = new Map<string, PinRateLimitEntry>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(maxAttempts = 5, windowMs = 60_000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): PinRateLimitCheck {
    const entry = this.store.get(key);
    if (!entry || now >= entry.resetAt) {
      if (entry) this.store.delete(key);
      return {
        blocked: false,
        retryAfterSec: 0,
        remainingAttempts: this.maxAttempts,
      };
    }

    if (entry.count >= this.maxAttempts) {
      return {
        blocked: true,
        retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
        remainingAttempts: 0,
      };
    }

    return {
      blocked: false,
      retryAfterSec: 0,
      remainingAttempts: Math.max(0, this.maxAttempts - entry.count),
    };
  }

  recordFailure(key: string, now = Date.now()): PinRateLimitEntry {
    const existing = this.store.get(key);
    if (!existing || now >= existing.resetAt) {
      const next: PinRateLimitEntry = { count: 1, resetAt: now + this.windowMs };
      this.store.set(key, next);
      return next;
    }
    const next: PinRateLimitEntry = { count: existing.count + 1, resetAt: existing.resetAt };
    this.store.set(key, next);
    return next;
  }

  clear(key: string): void {
    this.store.delete(key);
  }
}
