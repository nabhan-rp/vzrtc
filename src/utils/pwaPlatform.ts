export type PwaPlatform = 'ios' | 'android' | 'desktop';
export type PwaBrowser = 'safari' | 'chrome' | 'edge' | 'firefox' | 'other';

export interface PwaEnvironmentInfo {
  platform: PwaPlatform;
  browser: PwaBrowser;
  isStandalone: boolean;
  isInIframe: boolean;
}

/**
 * Pure, testable parser for User-Agent & display mode to tailor
 * PWA install guidance across iOS Safari, Android Chrome, and Desktop browsers.
 */
export function detectPwaEnvironment(params?: {
  userAgent?: string;
  maxTouchPoints?: number;
  isStandalone?: boolean;
  isInIframe?: boolean;
}): PwaEnvironmentInfo {
  const ua = (
    params?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  ).toLowerCase();
  const touchPoints =
    params?.maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0);

  const isIPhoneIPad = /iphone|ipad|ipod/.test(ua) || (ua.includes('macintosh') && touchPoints > 1);
  const isAndroid = ua.includes('android');
  const platform: PwaPlatform = isIPhoneIPad ? 'ios' : isAndroid ? 'android' : 'desktop';

  let browser: PwaBrowser = 'other';
  if (ua.includes('edg/') || ua.includes('edga/') || ua.includes('edgios/')) {
    browser = 'edge';
  } else if (ua.includes('firefox') || ua.includes('fxios')) {
    browser = 'firefox';
  } else if (ua.includes('chrome') || ua.includes('crios')) {
    browser = 'chrome';
  } else if (ua.includes('safari')) {
    browser = 'safari';
  }

  let isStandalone = Boolean(params?.isStandalone);
  if (params?.isStandalone === undefined && typeof window !== 'undefined') {
    const mqStandalone =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches;
    const navStandalone =
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    isStandalone = mqStandalone || navStandalone;
  }

  let isInIframe = Boolean(params?.isInIframe);
  if (params?.isInIframe === undefined && typeof window !== 'undefined') {
    try {
      isInIframe = window.self !== window.top;
    } catch {
      isInIframe = true;
    }
  }

  return {
    platform,
    browser,
    isStandalone,
    isInIframe,
  };
}
