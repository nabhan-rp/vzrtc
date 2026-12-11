import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Language, ThemePreference, VzAuthRuntimeConfig, VzAuthUser } from '../types/rtc';
import {
  normalizeSsoEmail,
  pruneStaleOidcTransactions,
  sanitizeSsoReturnTo,
} from '../utils/ssoSecurity';
import {
  VZ_ACCOUNTS_DEFAULT_CLIENT_ID,
  VZ_ACCOUNTS_DEFAULT_ISSUER,
  VZ_MYACCOUNT_URL,
  VZ_OIDC_DEFAULT_SCOPE,
  buildVzAuthorizeUrl,
  buildVzLogoutUrl,
  decodeJwtPayloadUnsafe,
  derivePkceChallengeS256,
  generatePkceVerifier,
  generateRandomUrlSafeString,
  normalizeIssuerUrl,
} from '../utils/vzAccountsAuth';

interface VzOidcTransaction {
  verifier: string;
  nonce: string;
  redirectUri: string;
  returnTo: string;
  createdAt: number;
}

interface Auth0BridgeValue {
  user: VzAuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  authError: string | null;
  config: VzAuthRuntimeConfig;
  theme: ThemePreference;
  lang: Language;
  setTheme: (next: ThemePreference) => void;
  setLang: (next: Language) => void;
  login: () => Promise<void>;
  signup: () => Promise<void>;
  logout: () => void;
  getAccessToken: () => Promise<string | null>;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const TX_PREFIX = 'vz.oidc.txs.';
const TX_TTL_MS = 10 * 60 * 1000;

const DEFAULT_ISSUER = normalizeIssuerUrl(
  import.meta.env.VITE_VZ_ACCOUNTS_ISSUER || VZ_ACCOUNTS_DEFAULT_ISSUER
);

const DEFAULT_CONFIG: VzAuthRuntimeConfig = {
  issuer: DEFAULT_ISSUER,
  domain: new URL(DEFAULT_ISSUER).host,
  clientId: (import.meta.env.VITE_VZ_ACCOUNTS_CLIENT_ID || VZ_ACCOUNTS_DEFAULT_CLIENT_ID).trim(),
  audience: '',
  talkDomain: (import.meta.env.VITE_TALK_DOMAIN || 'talk.vz.gay').trim(),
  roomDomain: (import.meta.env.VITE_ROOM_DOMAIN || 'room.vz.gay').trim(),
  castDomain: (import.meta.env.VITE_CAST_DOMAIN || 'cast.vz.gay').trim(),
  portalUrl: 'https://vz.gay/services',
  myAccountUrl: (import.meta.env.VITE_MYACCOUNT_URL || VZ_MYACCOUNT_URL).trim(),
};

function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'VZ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getCallbackRedirectUri(): string {
  return `${window.location.origin}/auth/callback`;
}

function saveOidcTransaction(state: string, tx: VzOidcTransaction): void {
  try {
    window.sessionStorage.setItem(`${TX_PREFIX}${state}`, JSON.stringify(tx));
  } catch {
    // ignore storage errors in restricted contexts
  }
}

function consumeOidcTransaction(state: string): VzOidcTransaction | null {
  try {
    const key = `${TX_PREFIX}${state}`;
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    window.sessionStorage.removeItem(key);
    const parsed = JSON.parse(raw) as VzOidcTransaction;
    if (!parsed || typeof parsed.verifier !== 'string' || typeof parsed.redirectUri !== 'string') {
      return null;
    }
    if (Date.now() - Number(parsed.createdAt || 0) > TX_TTL_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function mapRawClaimsToUser(raw: Record<string, unknown>): VzAuthUser | null {
  const sub = typeof raw.sub === 'string' ? raw.sub.trim() : '';
  if (!sub) return null;
  const email = normalizeSsoEmail(typeof raw.email === 'string' ? raw.email : '');
  const vzMail = normalizeSsoEmail(
    typeof raw.vz_mail === 'string'
      ? raw.vz_mail
      : typeof raw.vzMail === 'string'
        ? raw.vzMail
        : ''
  );
  const preferredUsername =
    typeof raw.preferred_username === 'string'
      ? raw.preferred_username.trim()
      : typeof raw.nickname === 'string'
        ? raw.nickname.trim()
        : undefined;
  const legacyAuth0Sub =
    typeof raw.legacy_auth0_sub === 'string'
      ? raw.legacy_auth0_sub.trim()
      : typeof raw.legacyAuth0Sub === 'string'
        ? raw.legacyAuth0Sub.trim()
        : null;
  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  const displayName = rawName || preferredUsername || email || vzMail || 'Pengguna Akun VZ';
  const picture = typeof raw.picture === 'string' ? raw.picture.trim() : undefined;

  return {
    sub,
    legacyAuth0Sub: legacyAuth0Sub || null,
    name: displayName,
    nickname: preferredUsername,
    preferredUsername,
    email: email || vzMail,
    vzMail: vzMail || null,
    email_verified: typeof raw.email_verified === 'boolean' ? raw.email_verified : true,
    picture,
    avatarInitials: computeInitials(displayName),
  };
}

function sanitizeCallbackReturnPath(rawReturnTo: unknown): string {
  const safeBase = sanitizeSsoReturnTo(rawReturnTo);
  try {
    const parsed = new URL(safeBase, window.location.origin);
    if (parsed.origin !== window.location.origin) return '/';
    parsed.searchParams.delete('code');
    parsed.searchParams.delete('state');
    parsed.searchParams.delete('error');
    parsed.searchParams.delete('error_description');
    if (parsed.pathname === '/auth/callback' || parsed.pathname === '/auth/callback/') {
      return '/';
    }
    const qs = parsed.searchParams.toString();
    return `${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return '/';
  }
}

const Auth0BridgeContext = createContext<Auth0BridgeValue | null>(null);

export function Auth0VzBridgeProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<VzAuthRuntimeConfig>(DEFAULT_CONFIG);
  const [user, setUser] = useState<VzAuthUser | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Hold verified access & ID tokens strictly in volatile React memory (never localStorage)
  const memoryTokenRef = useRef<{
    accessToken: string;
    idToken?: string;
    expiresAt: number;
  } | null>(null);
  const popupRef = useRef<Window | null>(null);
  const configRef = useRef<VzAuthRuntimeConfig>(DEFAULT_CONFIG);
  configRef.current = config;

  const [theme, setThemeState] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem('vz_theme');
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore storage errors
    }
    return 'dark';
  });

  const [lang, setLangState] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('vz_lang');
      if (saved === 'en' || saved === 'id') return saved;
    } catch {
      // ignore
    }
    return 'id';
  });

  const exchangeAuthorizationCode = useCallback(
    async (code: string, state: string): Promise<{ ok: boolean; returnTo: string; error?: string }> => {
      const tx = consumeOidcTransaction(state);
      if (!tx) {
        return {
          ok: false,
          returnTo: '/',
          error: 'Sesi otorisasi tidak valid atau sudah kedaluwarsa. Silakan coba masuk kembali.',
        };
      }

      const activeConfig = configRef.current;
      try {
        const response = await fetch('/api/auth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code,
            code_verifier: tx.verifier,
            redirect_uri: tx.redirectUri,
            client_id: activeConfig.clientId,
          }),
        });

        const payload = (await response.json().catch(() => null)) as {
          access_token?: string;
          id_token?: string;
          expires_in?: number;
          user?: Record<string, unknown>;
          error?: string;
          error_description?: string;
        } | null;

        if (!response.ok || !payload?.access_token) {
          const errMsg =
            payload?.error_description ||
            payload?.error ||
            'Gagal menukar kode otorisasi dengan Akun VZ.';
          return { ok: false, returnTo: tx.returnTo, error: errMsg };
        }

        const expiresInSec = Math.max(60, Number(payload.expires_in || 3600));
        memoryTokenRef.current = {
          accessToken: payload.access_token,
          idToken: payload.id_token,
          expiresAt: Date.now() + (expiresInSec - 30) * 1000,
        };

        let resolvedUser = payload.user ? mapRawClaimsToUser(payload.user) : null;
        if (!resolvedUser && payload.id_token) {
          const decoded = decodeJwtPayloadUnsafe(payload.id_token);
          if (decoded) resolvedUser = mapRawClaimsToUser(decoded);
        }

        // Enrich via server-proxied /api/auth/userinfo when needed
        if (!resolvedUser || !resolvedUser.email) {
          try {
            const uiRes = await fetch('/api/auth/userinfo', {
              headers: { Authorization: `Bearer ${payload.access_token}` },
            });
            if (uiRes.ok) {
              const uiJson = (await uiRes.json()) as Record<string, unknown>;
              const enriched = mapRawClaimsToUser(uiJson);
              if (enriched) resolvedUser = enriched;
            }
          } catch {
            // fallback to decoded id_token claims if already present
          }
        }

        if (!resolvedUser) {
          memoryTokenRef.current = null;
          return {
            ok: false,
            returnTo: tx.returnTo,
            error: 'Profil Akun VZ tidak dapat dibaca setelah otorisasi.',
          };
        }

        setUser(resolvedUser);
        setAuthError(null);
        return { ok: true, returnTo: sanitizeCallbackReturnPath(tx.returnTo) };
      } catch {
        memoryTokenRef.current = null;
        return {
          ok: false,
          returnTo: tx.returnTo,
          error: 'Koneksi ke server Akun VZ terputus. Periksa jaringan lalu coba lagi.',
        };
      }
    },
    []
  );

  // Load runtime config and handle top-level redirect OIDC callback on mount
  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      try {
        const res = await fetch('/api/config');
        if (res.ok) {
          const data = (await res.json()) as Partial<VzAuthRuntimeConfig> | null;
          if (!cancelled && data) {
            setConfig((prev) => {
              const issuer = normalizeIssuerUrl(data.issuer || prev.issuer);
              const next: VzAuthRuntimeConfig = {
                ...prev,
                ...data,
                issuer,
                domain: data.domain || new URL(issuer).host,
                clientId: (data.clientId || prev.clientId || VZ_ACCOUNTS_DEFAULT_CLIENT_ID).trim(),
                myAccountUrl: (data.myAccountUrl || prev.myAccountUrl || VZ_MYACCOUNT_URL).trim(),
              };
              configRef.current = next;
              return next;
            });
          }
        }
      } catch {
        // use defaults
      }

      if (cancelled) return;

      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      const state = params.get('state');
      const oauthError = params.get('error');
      const oauthErrorDesc = params.get('error_description');

      if (oauthError) {
        pruneStaleOidcTransactions();
        setAuthError(oauthErrorDesc || `Otorisasi Akun VZ dibatalkan (${oauthError}).`);
        const cleanUrl = sanitizeCallbackReturnPath(window.location.pathname);
        window.history.replaceState({}, document.title, cleanUrl);
        setIsLoading(false);
        return;
      }

      if (code && state) {
        const result = await exchangeAuthorizationCode(code, state);
        if (!cancelled) {
          if (!result.ok && result.error) {
            setAuthError(result.error);
          }
          window.history.replaceState({}, document.title, result.returnTo || '/');
          setIsLoading(false);
        }
        return;
      }

      if (!cancelled) {
        setIsLoading(false);
      }
    };

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [exchangeAuthorizationCode]);

  // Listen for same-origin popup OIDC callback postMessage (essential inside AI Studio iframe)
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: string;
        code?: string;
        state?: string;
        error?: string;
        errorDescription?: string;
      } | null;
      if (!data || data.type !== 'VZ_OIDC_CALLBACK') return;

      try {
        popupRef.current?.close();
      } catch {
        // ignore
      }
      popupRef.current = null;

      if (data.error) {
        pruneStaleOidcTransactions();
        setAuthError(data.errorDescription || `Masuk Akun VZ dibatalkan (${data.error}).`);
        setIsLoading(false);
        return;
      }

      if (data.code && data.state) {
        setIsLoading(true);
        const result = await exchangeAuthorizationCode(data.code, data.state);
        if (!result.ok && result.error) {
          setAuthError(result.error);
        }
        setIsLoading(false);
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [exchangeAuthorizationCode]);

  useEffect(() => {
    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldBeDark = theme === 'dark' || (theme === 'system' && prefersDark);
      document.documentElement.classList.toggle('dark', shouldBeDark);
    };
    applyTheme();
    try {
      localStorage.setItem('vz_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem('vz_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  const setTheme = useCallback((next: ThemePreference) => setThemeState(next), []);
  const setLang = useCallback((next: Language) => setLangState(next), []);

  const startOidcFlow = useCallback(async (mode: 'login' | 'signup') => {
    setAuthError(null);
    const activeConfig = configRef.current;
    const verifier = generatePkceVerifier();
    const codeChallenge = await derivePkceChallengeS256(verifier);
    const state = generateRandomUrlSafeString(24);
    const nonce = generateRandomUrlSafeString(24);
    const redirectUri = getCallbackRedirectUri();
    const returnTo = sanitizeCallbackReturnPath(`${window.location.pathname}${window.location.search}`);

    saveOidcTransaction(state, {
      verifier,
      nonce,
      redirectUri,
      returnTo,
      createdAt: Date.now(),
    });

    const authorizeUrl = buildVzAuthorizeUrl({
      issuer: activeConfig.issuer,
      clientId: activeConfig.clientId,
      redirectUri,
      state,
      nonce,
      codeChallenge,
      scope: VZ_OIDC_DEFAULT_SCOPE,
      mode,
    });

    const isEmbeddedIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    if (isEmbeddedIframe) {
      const width = 520;
      const height = 680;
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
      const popup = window.open(
        authorizeUrl,
        'vz_accounts_oidc',
        `width=${width},height=${height},left=${left},top=${top},popup=yes`
      );
      if (popup) {
        popupRef.current = popup;
        return;
      }
    }

    window.location.assign(authorizeUrl);
  }, []);

  const login = useCallback(async () => {
    await startOidcFlow('login');
  }, [startOidcFlow]);

  const signup = useCallback(async () => {
    await startOidcFlow('signup');
  }, [startOidcFlow]);

  const logout = useCallback(() => {
    const prevTokens = memoryTokenRef.current;
    memoryTokenRef.current = null;
    setUser(null);
    setAuthError(null);
    pruneStaleOidcTransactions();

    if (prevTokens?.accessToken) {
      fetch('/api/auth/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: prevTokens.accessToken }),
      }).catch(() => {});
    }

    const isEmbeddedIframe = (() => {
      try {
        return window.self !== window.top;
      } catch {
        return true;
      }
    })();

    if (!isEmbeddedIframe) {
      const logoutUrl = buildVzLogoutUrl({
        issuer: configRef.current.issuer,
        clientId: configRef.current.clientId,
        postLogoutRedirectUri: window.location.origin,
        idTokenHint: prevTokens?.idToken,
      });
      window.location.assign(logoutUrl);
    }
  }, []);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    const cached = memoryTokenRef.current;
    if (!cached) return null;
    if (cached.expiresAt <= Date.now()) {
      memoryTokenRef.current = null;
      return null;
    }
    return cached.accessToken;
  }, []);

  const authFetch = useCallback(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      const token = await getAccessToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      return fetch(input, { ...init, headers });
    },
    [getAccessToken]
  );

  const value = useMemo<Auth0BridgeValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: Boolean(user && memoryTokenRef.current),
      authError,
      config,
      theme,
      lang,
      setTheme,
      setLang,
      login,
      signup,
      logout,
      getAccessToken,
      authFetch,
    }),
    [
      user,
      isLoading,
      authError,
      config,
      theme,
      lang,
      setTheme,
      setLang,
      login,
      signup,
      logout,
      getAccessToken,
      authFetch,
    ]
  );

  return <Auth0BridgeContext.Provider value={value}>{children}</Auth0BridgeContext.Provider>;
}

export function useAuth0Vz(): Auth0BridgeValue {
  const ctx = useContext(Auth0BridgeContext);
  if (!ctx) throw new Error('useAuth0Vz must be used within Auth0VzBridgeProvider');
  return ctx;
}

/** Semantic Akun VZ aliases */
export const VzAuthProvider = Auth0VzBridgeProvider;
export const useVzAuth = useAuth0Vz;
