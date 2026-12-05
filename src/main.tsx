import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Auth0Provider, type AppState } from '@auth0/auth0-react';
import App from './App.tsx';
import './index.css';

// Official Auth0 Custom Domain & VZ Apps Ecosystem SPA Client ID
const AUTH0_DOMAIN = (import.meta.env.VITE_AUTH0_DOMAIN || 'accounts.vz.gay').trim();
const AUTH0_CLIENT_ID = (
  import.meta.env.VITE_AUTH0_CLIENT_ID || 'PqjsixbM2v5m1x9BWakveyXx8GuXj0Im'
).trim();
const AUTH0_AUDIENCE = (import.meta.env.VITE_AUTH0_AUDIENCE || '').trim();

/**
 * Sanitizes post-login returnTo targets strictly to same-origin relative paths
 * while stripping OAuth callback parameters (mirrors vzgreen/src/main.tsx).
 */
function sanitizeSafeReturnTarget(rawReturnTo: unknown): string {
  if (typeof rawReturnTo !== 'string') return window.location.pathname || '/';
  const trimmed = rawReturnTo.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) {
    return '/';
  }
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (parsed.origin !== window.location.origin) return '/';
    parsed.searchParams.delete('code');
    parsed.searchParams.delete('state');
    parsed.searchParams.delete('error');
    parsed.searchParams.delete('error_description');
    const qs = parsed.searchParams.toString();
    return `${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return '/';
  }
}

function handleAuth0RedirectCallback(appState?: AppState) {
  const safeTarget = sanitizeSafeReturnTarget(appState?.returnTo);
  window.history.replaceState({}, document.title, safeTarget);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Auth0Provider
      domain={AUTH0_DOMAIN}
      clientId={AUTH0_CLIENT_ID}
      authorizationParams={{
        redirect_uri: window.location.origin,
        scope: 'openid profile email',
        ...(AUTH0_AUDIENCE ? { audience: AUTH0_AUDIENCE } : {}),
      }}
      onRedirectCallback={handleAuth0RedirectCallback}
      cacheLocation="localstorage"
      useRefreshTokens={true}
    >
      <App />
    </Auth0Provider>
  </StrictMode>
);
