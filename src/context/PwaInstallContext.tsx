import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { RtcAppIdentity } from '../utils/ogSvgGenerator';
import { detectPwaEnvironment, type PwaEnvironmentInfo } from '../utils/pwaPlatform';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PwaInstallContextValue {
  /** True when the browser's native one-click install prompt is ready */
  canPromptNative: boolean;
  /** True when the app is already running in standalone installed mode */
  isInstalled: boolean;
  /** True when running as installed standalone PWA OR user explicitly verified PWA mode */
  isPwaActive: boolean;
  /** True when user enabled PWA exclusive telemetry preview/verification toggle */
  pwaVerifiedMode: boolean;
  /** Enable or disable verified PWA telemetry mode */
  setPwaVerifiedMode: (enabled: boolean) => void;
  /** True when network connectivity is available */
  isOnline: boolean;
  /** Detected device platform, browser family, standalone, and iframe flags */
  env: PwaEnvironmentInfo;
  /** Whether the fallback iOS/Desktop manual install guide modal is open */
  guideOpen: boolean;
  /** Brand identity currently targeted by the guide modal */
  guideAppKey: RtcAppIdentity;
  /** Display name currently targeted by the guide modal */
  guideAppLabel: string;
  /** Triggers native install prompt if ready, otherwise opens the tailored guide modal */
  triggerInstall: (appLabel?: string, appKey?: RtcAppIdentity) => Promise<'accepted' | 'dismissed' | 'guide'>;
  closeGuide: () => void;
}

const PWA_VERIFIED_STORAGE_KEY = 'vz_rtc_pwa_verified_v1';

const PwaInstallContext = createContext<PwaInstallContextValue | null>(null);

export function PwaInstallProvider({ children }: { children: ReactNode }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [env, setEnv] = useState<PwaEnvironmentInfo>(() => detectPwaEnvironment());
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectPwaEnvironment().isStandalone);
  const [pwaVerifiedMode, setPwaVerifiedModeState] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(PWA_VERIFIED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideAppKey, setGuideAppKey] = useState<RtcAppIdentity>('hub');
  const [guideAppLabel, setGuideAppLabel] = useState('VZ RTC');

  const setPwaVerifiedMode = useCallback((enabled: boolean) => {
    setPwaVerifiedModeState(enabled);
    if (typeof window !== 'undefined') {
      try {
        if (enabled) {
          window.localStorage.setItem(PWA_VERIFIED_STORAGE_KEY, '1');
        } else {
          window.localStorage.removeItem(PWA_VERIFIED_STORAGE_KEY);
        }
      } catch {
        // ignore storage quota errors
      }
    }
  }, []);

  // Register lightweight WebRTC/Auth0-safe Service Worker once on startup
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    const isSecureOrigin =
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (!isSecureOrigin) return;

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => {
        // Non-fatal in restricted sandbox environments
      });
  }, []);

  // Listen for native PWA install events, display-mode changes, and online/offline transitions
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setEnv(detectPwaEnvironment());

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setGuideOpen(false);
    };

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    mediaQuery?.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      mediaQuery?.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const triggerInstall = useCallback(
    async (
      appLabel = 'VZ RTC',
      appKey: RtcAppIdentity = 'hub'
    ): Promise<'accepted' | 'dismissed' | 'guide'> => {
      setGuideAppLabel(appLabel);
      setGuideAppKey(appKey);

      if (deferredPrompt) {
        try {
          await deferredPrompt.prompt();
          const { outcome } = await deferredPrompt.userChoice;
          if (outcome === 'accepted') {
            setIsInstalled(true);
            setDeferredPrompt(null);
            return 'accepted';
          }
          setDeferredPrompt(null);
          return 'dismissed';
        } catch {
          setDeferredPrompt(null);
        }
      }

      setGuideOpen(true);
      return 'guide';
    },
    [deferredPrompt]
  );

  const closeGuide = useCallback(() => {
    setGuideOpen(false);
  }, []);

  const isPwaActive = isInstalled || pwaVerifiedMode;

  const value = useMemo<PwaInstallContextValue>(
    () => ({
      canPromptNative: Boolean(deferredPrompt),
      isInstalled,
      isPwaActive,
      pwaVerifiedMode,
      setPwaVerifiedMode,
      isOnline,
      env,
      guideOpen,
      guideAppKey,
      guideAppLabel,
      triggerInstall,
      closeGuide,
    }),
    [
      deferredPrompt,
      isInstalled,
      isPwaActive,
      pwaVerifiedMode,
      setPwaVerifiedMode,
      isOnline,
      env,
      guideOpen,
      guideAppKey,
      guideAppLabel,
      triggerInstall,
      closeGuide,
    ]
  );

  return <PwaInstallContext.Provider value={value}>{children}</PwaInstallContext.Provider>;
}

export function usePwaInstall(): PwaInstallContextValue {
  const ctx = useContext(PwaInstallContext);
  if (!ctx) {
    throw new Error('usePwaInstall must be used inside PwaInstallProvider');
  }
  return ctx;
}
