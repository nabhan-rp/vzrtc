/**
 * Akun VZ SSO Defense Hardening Utilities
 * - Same-origin `returnTo` path sanitization (blocks open-redirect & javascript:/data: injection)
 * - Canonical SSO email normalization
 * - Stale OIDC PKCE transaction cleanup so switching tabs/subdomains never leaves dead state
 */

/**
 * Normalizes an Akun VZ email address to lowercase trimmed form and validates basic structure.
 */
export function normalizeSsoEmail(rawEmail?: string | null): string {
  if (typeof rawEmail !== 'string') return '';
  const cleaned = rawEmail.trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@') || cleaned.length > 254) return '';
  return cleaned;
}

/**
 * Strictly sanitizes a post-login `returnTo` target so OIDC callbacks can NEVER be abused
 * for open redirects (`//evil.com`, `https://evil.com`, `javascript:alert(1)`, `data:...`, or backslash tricks).
 * Always returns a safe relative path starting with a single `/`.
 */
export function sanitizeSsoReturnTo(rawReturnTo?: unknown): string {
  if (typeof rawReturnTo !== 'string') return '/';
  const trimmed = rawReturnTo.trim();
  if (!trimmed) return '/';

  // Reject any control characters, backslashes, or protocol schemes
  if (/[\x00-\x1F\x7F\\]/.test(trimmed)) return '/';
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';

  try {
    const parsed = new URL(trimmed, 'https://rtc.vz.gay');
    if (parsed.origin !== 'https://rtc.vz.gay') return '/';
    const safePath = parsed.pathname.replace(/\/{2,}/g, '/');
    return `${safePath}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

/**
 * Prunes stale OIDC PKCE transaction markers (`vz.oidc.txs.*` and legacy `a0.spajs.txs.*`)
 * from `sessionStorage`/`localStorage` so repeated tab opening/closing never accumulates orphaned state.
 */
export function pruneStaleOidcTransactions(): number {
  let pruned = 0;
  if (typeof window === 'undefined') return pruned;
  const stores: Storage[] = [];
  try {
    if (window.sessionStorage) stores.push(window.sessionStorage);
  } catch {
    // ignore
  }
  try {
    if (window.localStorage) stores.push(window.localStorage);
  } catch {
    // ignore
  }

  for (const store of stores) {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key && (key.startsWith('vz.oidc.txs.') || key.startsWith('a0.spajs.txs.'))) {
          keysToRemove.push(key);
        }
      }
      for (const k of keysToRemove) {
        store.removeItem(k);
        pruned += 1;
      }
    } catch {
      // ignore
    }
  }
  return pruned;
}

/** Backward-compatible alias */
export const pruneStaleAuth0Transactions = pruneStaleOidcTransactions;
