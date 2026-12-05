import { WifiOff } from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { usePwaInstall } from '../context/PwaInstallContext';

/**
 * Compact, non-intrusive connectivity indicator displayed only when the browser loses network access.
 */
export function OfflineIndicator() {
  const { lang } = useAuth0Vz();
  const { isOnline } = usePwaInstall();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-600 text-white px-3.5 py-2 text-xs font-medium shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        {lang === 'id'
          ? 'Mode Offline — Koneksi internet terputus'
          : 'Offline Mode — Network connection lost'}
      </span>
    </div>
  );
}
