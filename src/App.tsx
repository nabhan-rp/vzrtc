import { useCallback, useEffect, useState } from 'react';
import { Auth0VzBridgeProvider } from './context/Auth0Context';
import { TopBar } from './components/TopBar';
import { Footer } from './components/Footer';
import { HubOverview } from './components/HubOverview';
import { VzTalkView } from './components/VzTalkView';
import { VzRoomView } from './components/VzRoomView';
import { VzCastView } from './components/VzCastView';
import { DashboardView } from './components/DashboardView';
import { GuideView } from './components/GuideView';
import { ChangelogView } from './components/ChangelogView';
import { AccountModal } from './components/AccountModal';
import type { LinkVisibility, ServiceType, ServiceView } from './types/rtc';
import {
  resolveAppRoute,
  resolveCrossSubdomainRedirect,
  resolveRobotsMeta,
  resolveServiceNavigationAction,
} from './utils/routing';

function getPageTitle(view: ServiceView, entityCode?: string): string {
  switch (view) {
    case 'talk':
      return entityCode ? `${entityCode} — VZ Talk (talk.vz.gay)` : 'VZ Talk — Panggilan 1:1 Privat (talk.vz.gay)';
    case 'room':
      return entityCode ? `${entityCode} — VZ Room (room.vz.gay)` : 'VZ Room — Konferensi Video 100+ (room.vz.gay)';
    case 'cast':
      return entityCode ? `${entityCode} — VZ Cast (cast.vz.gay)` : 'VZ Cast — Direktori Podcast & Live Audio (cast.vz.gay)';
    case 'dashboard':
      return 'Dashboard Kelola Tautan — VZ Talk, Room & Cast';
    case 'guide':
      return 'Panduan Penggunaan — VZ Talk, Room & Cast';
    case 'changelog':
      return 'Changelog v0.2.0-dev — VZ Talk, Room & Cast';
    default:
      return 'VZ Talk, Room & Cast — Ekosistem Komunikasi Terpadu vz.gay';
  }
}

function AppShell() {
  const [route, setRoute] = useState(() =>
    resolveAppRoute(window.location.hostname, window.location.pathname)
  );
  const [activeVisibility, setActiveVisibility] = useState<LinkVisibility | undefined>(undefined);
  const [accountOpen, setAccountOpen] = useState(false);

  // Client-side guard: if someone opens a cross-subdomain URL (e.g. cast.vz.gay/talk),
  // immediately redirect to the canonical subdomain (https://talk.vz.gay/)
  useEffect(() => {
    const redirectUrl = resolveCrossSubdomainRedirect(
      window.location.hostname,
      window.location.pathname
    );
    if (redirectUrl) {
      window.location.replace(redirectUrl);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const redirectUrl = resolveCrossSubdomainRedirect(
        window.location.hostname,
        window.location.pathname
      );
      if (redirectUrl) {
        window.location.replace(redirectUrl);
        return;
      }
      setRoute(resolveAppRoute(window.location.hostname, window.location.pathname));
      setActiveVisibility(undefined);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Dynamically synchronize document <title> and <meta name="robots"> (noindex for unlisted/private/talk/dashboard)
  useEffect(() => {
    document.title = getPageTitle(route.view, route.entityCode);
    const robotsValue = resolveRobotsMeta(route.view, activeVisibility);
    let meta = document.querySelector('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', robotsValue);
  }, [route.view, route.entityCode, activeVisibility]);

  const navigate = useCallback((view: ServiceView, entityCode?: string) => {
    const action = resolveServiceNavigationAction(window.location.hostname, view, entityCode);
    if (action.mode === 'redirect') {
      window.location.href = action.href;
      return;
    }
    if (window.location.pathname !== action.path) {
      window.history.pushState({}, '', action.path);
    }
    setActiveVisibility(undefined);
    setRoute(resolveAppRoute(window.location.hostname, action.path));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleOpenManagedLink = useCallback(
    (service: ServiceType, slug: string) => {
      navigate(service, slug);
    },
    [navigate]
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] dark:bg-[#0B0D11] text-slate-900 dark:text-slate-100 transition-colors duration-200">
      <TopBar
        activeView={route.view}
        subdomainMode={route.subdomainMode}
        onNavigate={(v) => navigate(v)}
        onOpenAccount={() => setAccountOpen(true)}
      />

      <main className="flex-1">
        {route.view === 'hub' && <HubOverview onNavigate={navigate} />}
        {route.view === 'talk' && (
          <VzTalkView initialCallCode={route.entityCode} onNavigate={(v) => navigate(v)} />
        )}
        {route.view === 'room' && (
          <VzRoomView
            initialRoomCode={route.entityCode}
            onDescriptorChange={(desc) => setActiveVisibility(desc?.visibility)}
            onNavigate={(v) => navigate(v)}
          />
        )}
        {route.view === 'cast' && (
          <VzCastView
            initialSlug={route.entityCode}
            onVisibilityChange={(vis) => setActiveVisibility(vis)}
          />
        )}
        {route.view === 'dashboard' && (
          <DashboardView onOpenLink={handleOpenManagedLink} onNavigate={(v) => navigate(v)} />
        )}
        {route.view === 'guide' && <GuideView onNavigate={(v) => navigate(v)} />}
        {route.view === 'changelog' && <ChangelogView onNavigate={(v) => navigate(v)} />}
      </main>

      <Footer onNavigate={(v) => navigate(v)} />

      <AccountModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        onOpenDashboard={() => {
          setAccountOpen(false);
          navigate('dashboard');
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <Auth0VzBridgeProvider>
      <AppShell />
    </Auth0VzBridgeProvider>
  );
}
