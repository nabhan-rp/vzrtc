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
import { useAuth0 } from '@auth0/auth0-react';
import type { Auth0RuntimeConfig, Language, ThemePreference, VzAuthUser } from '../types/rtc';
import { normalizeSsoEmail, pruneStaleAuth0Transactions, sanitizeSsoReturnTo } from '../utils/ssoSecurity';

interface Auth0BridgeValue {
  user: VzAuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  authError: string | null;
  config: Auth0RuntimeConfig;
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

const DEFAULT_CONFIG: Auth0RuntimeConfig = {
  domain: (import.meta.env.VITE_AUTH0_DOMAIN || 'accounts.vz.gay').trim(),
  clientId: (import.meta.env.VITE_AUTH0_CLIENT_ID || 'PqjsixbM2v5m1x9BWakveyXx8GuXj0Im').trim(),
  audience: (import.meta.env.VITE_AUTH0_AUDIENCE || '').trim(),
  talkDomain: (import.meta.env.VITE_TALK_DOMAIN || 'talk.vz.gay').trim(),
  roomDomain: (import.meta.env.VITE_ROOM_DOMAIN || 'room.vz.gay').trim(),
  castDomain: (import.meta.env.VITE_CAST_DOMAIN || 'cast.vz.gay').trim(),
  portalUrl: 'https://vz.gay/services',
};

function computeInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'VZ';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const Auth0BridgeContext = createContext<Auth0BridgeValue | null>(null);

export function Auth0VzBridgeProvider({ children }: { children: ReactNode }) {
  const {
    isLoading,
    isAuthenticated,
    user: rawAuth0User,
    error,
    loginWithRedirect,
    logout: auth0Logout,
    getAccessTokenSilently,
  } = useAuth0();

  const [config, setConfig] = useState<Auth0RuntimeConfig>(DEFAULT_CONFIG);
  const [loadingTimedOut, setLoadingTimedOut] = useState(false);

  // Hold verified access token strictly in volatile runtime memory (never written to custom storage/URL)
  const memoryTokenRef = useRef<{ token: string; expiresAt: number } | null>(null);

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

  // 6-second timeout guard (matches vzdesk Auth0BridgeContext) so preview origins never hang
  useEffect(() => {
    if (!isLoading) {
      setLoadingTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setLoadingTimedOut(true);
      pruneStaleAuth0Transactions();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  useEffect(() => {
    if (!isAuthenticated) {
      memoryTokenRef.current = null;
    }
  }, [isAuthenticated, rawAuth0User?.sub]);

  useEffect(() => {
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Partial<Auth0RuntimeConfig> | null) => {
        if (data?.domain) {
          setConfig((prev) => ({ ...prev, ...data }));
        }
      })
      .catch(() => {});
  }, []);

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

  const login = useCallback(async () => {
    const safeReturnTo = sanitizeSsoReturnTo(`${window.location.pathname}${window.location.search}`);
    await loginWithRedirect({
      appState: { returnTo: safeReturnTo },
      authorizationParams: {
        redirect_uri: window.location.origin,
        scope: 'openid profile email',
        ...(config.audience ? { audience: config.audience } : {}),
      },
    });
  }, [config.audience, loginWithRedirect]);

  const signup = useCallback(async () => {
    const safeReturnTo = sanitizeSsoReturnTo(`${window.location.pathname}${window.location.search}`);
    await loginWithRedirect({
      appState: { returnTo: safeReturnTo },
      authorizationParams: {
        redirect_uri: window.location.origin,
        scope: 'openid profile email',
        screen_hint: 'signup',
        ...(config.audience ? { audience: config.audience } : {}),
      },
    });
  }, [config.audience, loginWithRedirect]);

  const logout = useCallback(() => {
    memoryTokenRef.current = null;
    pruneStaleAuth0Transactions();
    auth0Logout({
      logoutParams: { returnTo: window.location.origin },
    });
  }, [auth0Logout]);

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    if (!isAuthenticated) return null;
    const cached = memoryTokenRef.current;
    if (cached && cached.expiresAt > Date.now()) {
      return cached.token;
    }
    try {
      const token = await getAccessTokenSilently({
        authorizationParams: {
          scope: 'openid profile email',
          ...(config.audience ? { audience: config.audience } : {}),
        },
      });
      if (token) {
        memoryTokenRef.current = {
          token,
          expiresAt: Date.now() + 2 * 60 * 1000,
        };
      }
      return token || null;
    } catch {
      memoryTokenRef.current = null;
      return null;
    }
  }, [config.audience, getAccessTokenSilently, isAuthenticated]);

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

  const mappedUser = useMemo<VzAuthUser | null>(() => {
    if (!isAuthenticated || !rawAuth0User?.sub) return null;
    const cleanEmail = normalizeSsoEmail(rawAuth0User.email);
    const displayName = rawAuth0User.name || rawAuth0User.nickname || cleanEmail || 'Pengguna vz.gay';
    return {
      sub: rawAuth0User.sub,
      name: displayName,
      nickname: rawAuth0User.nickname,
      email: cleanEmail,
      email_verified: rawAuth0User.email_verified,
      picture: rawAuth0User.picture,
      avatarInitials: computeInitials(displayName),
    };
  }, [isAuthenticated, rawAuth0User]);

  const value = useMemo<Auth0BridgeValue>(
    () => ({
      user: mappedUser,
      isLoading: isLoading && !loadingTimedOut,
      isAuthenticated: Boolean(isAuthenticated && mappedUser),
      authError: error ? error.message : null,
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
      mappedUser,
      isLoading,
      loadingTimedOut,
      isAuthenticated,
      error,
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
