import { useCallback, useEffect, useState } from 'react';
import { Auth0VzBridgeProvider } from './context/Auth0Context';
import { PwaInstallProvider } from './context/PwaInstallContext';
import { TopBar } from './components/TopBar';
import { Footer } from './components/Footer';
import { HubOverview } from './components/HubOverview';
import { VzTalkView } from './components/VzTalkView';
import { VzRoomView } from './components/VzRoomView';
import { VzCastView } from './components/VzCastView';
import { SharedRecordingView } from './components/SharedRecordingView';
import { DashboardView } from './components/DashboardView';
import { GuideView } from './components/GuideView';
import { ChangelogView } from './components/ChangelogView';
import { AccountModal } from './components/AccountModal';
import { PwaInstallGuideModal } from './components/PwaInstallGuideModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import type { LinkVisibility, ServiceType, ServiceView } from './types/rtc';
import { vzAudioEngine } from './utils/audioSynth';
import { rtcMemoryCollector } from './utils/memoryManager';
import type { RtcAppIdentity } from './utils/ogSvgGenerator';
import {
  resolveAppRoute,
  resolveCrossSubdomainRedirect,
  resolveServiceNavigationAction,
} from './utils/routing';
import { ObsBrowserSourceView } from './components/ObsBrowserSourceView';
import { WebEmbedPlayerView } from './components/WebEmbedPlayerView';
import { parseObsOverlayQuery } from './utils/obsIntegration';
import { parseEmbedQuery } from './utils/embedIntegration';
import { applyClientSeoMetadata, computeRtcSeoMetadata } from './utils/seoManager';

function AppShell() {
  const [route, setRoute] = useState(() =>
    resolveAppRoute(window.location.hostname, window.location.pathname)
  );
  const obsOverlay = parseObsOverlayQuery(
    window.location.search,
    route.view === 'cast' || route.subdomainMode === 'cast' ? 'cast' : 'room',
    route.entityCode
  );
  const embedQuery = parseEmbedQuery(
    window.location.search,
    route.recordingId
      ? 'recording'
      : route.view === 'cast' || route.subdomainMode === 'cast'
        ? 'cast_episode'
        : 'room',
    route.recordingId || route.entityCode || ''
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
      rtcMemoryCollector.runPassiveMemorySweep();
      vzAudioEngine.releaseIdleAudioContext();
      setRoute(resolveAppRoute(window.location.hostname, window.location.pathname));
      setActiveVisibility(undefined);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Automatic RAM & media garbage collection when tab becomes passive or closes
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) {
        rtcMemoryCollector.runPassiveMemorySweep();
        vzAudioEngine.releaseIdleAudioContext();
      }
    };
    const onPageHide = () => {
      rtcMemoryCollector.releaseAllMediaResources();
      vzAudioEngine.stopPodcastLoop();
      vzAudioEngine.releaseIdleAudioContext();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  // Dynamically synchronize full SEO head metadata, vector subdomain favicon, PWA manifest, OpenGraph card & JSON-LD
  useEffect(() => {
    const seo = computeRtcSeoMetadata({
      hostname: window.location.hostname,
      pathname: window.location.pathname,
      view: route.view,
      entityCode: route.entityCode,
      activeVisibility: route.recordingId ? 'unlisted' : activeVisibility,
    });
    applyClientSeoMetadata(seo);
  }, [route.view, route.subdomainMode, route.entityCode, route.recordingId, activeVisibility]);

  const navigate = useCallback((view: ServiceView, entityCode?: string) => {
    const action = resolveServiceNavigationAction(window.location.hostname, view, entityCode);
    if (action.mode === 'redirect') {
      rtcMemoryCollector.releaseAllMediaResources();
      window.location.href = action.href;
      return;
    }
    if (window.location.pathname !== action.path) {
      window.history.pushState({}, '', action.path);
    }
    rtcMemoryCollector.runPassiveMemorySweep();
    vzAudioEngine.releaseIdleAudioContext();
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

  const activeBrandKey: RtcAppIdentity =
    route.subdomainMode === 'talk' || route.subdomainMode === 'room' || route.subdomainMode === 'cast'
      ? route.subdomainMode
      : route.view === 'talk' || route.view === 'room' || route.view === 'cast'
        ? route.view
        : 'hub';

  const brandLabel =
    activeBrandKey === 'talk'
      ? 'VZ Talk'
      : activeBrandKey === 'room'
        ? 'VZ Room'
        : activeBrandKey === 'cast'
          ? 'VZ Cast'
          : 'VZ RTC';

  if (obsOverlay?.active) {
    return (
      <ObsBrowserSourceView
        service={obsOverlay.service}
        slug={obsOverlay.slug}
        widget={obsOverlay.widget}
        token={obsOverlay.token}
        compact={obsOverlay.compact}
      />
    );
  }

  if (embedQuery?.active) {
    return (
      <WebEmbedPlayerView
        targetType={embedQuery.targetType}
        slug={embedQuery.slug}
        embedKey={embedQuery.embedKey}
        showChat={embedQuery.showChat}
        showPolls={embedQuery.showPolls}
        showQa={embedQuery.showQa}
        theme={embedQuery.theme}
        compact={embedQuery.compact}
      />
    );
  }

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
        {route.view === 'room' && route.recordingId && (
          <SharedRecordingView
            recordingId={route.recordingId}
            onBack={() => navigate('room')}
          />
        )}
        {route.view === 'room' && !route.recordingId && (
          <VzRoomView
            initialRoomCode={route.entityCode}
            onDescriptorChange={(desc) => setActiveVisibility(desc?.visibility)}
            onNavigate={(v) => navigate(v)}
          />
        )}
        {route.view === 'cast' && (
          <VzCastView
            initialSlug={route.entityCode}
            initialChannelHandle={route.channelHandle}
            onVisibilityChange={(vis) => setActiveVisibility(vis)}
            onNavigate={navigate}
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
        brandKey={activeBrandKey}
        brandLabel={brandLabel}
      />

      <PwaInstallGuideModal />
      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <Auth0VzBridgeProvider>
      <PwaInstallProvider>
        <AppShell />
      </PwaInstallProvider>
    </Auth0VzBridgeProvider>
  );
}
