import { useEffect, useId } from 'react';
import { AlertCircle, AlertTriangle, Loader2, ShieldAlert, X } from 'lucide-react';

export interface ConfirmActionModalProps {
  open: boolean;
  tone: 'warning' | 'danger';
  title: string;
  description: string;
  consequenceNote?: string;
  targetTitle?: string;
  targetCode?: string;
  targetMeta?: string;
  confirmLabel: string;
  cancelLabel?: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmActionModal({
  open,
  tone,
  title,
  description,
  consequenceNote,
  targetTitle,
  targetCode,
  targetMeta,
  confirmLabel,
  cancelLabel = 'Batal',
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmActionModalProps) {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const isDanger = tone === 'danger';
  const Icon = isDanger ? ShieldAlert : AlertTriangle;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onCancel();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 pt-5 pb-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isDanger
                  ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400'
                  : 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
              }`}
            >
              <Icon className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 pt-0.5">
              <h2
                id={titleId}
                className="font-display text-base font-bold text-slate-900 dark:text-white leading-snug"
              >
                {title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {isDanger ? 'Konfirmasi tindakan permanen' : 'Konfirmasi perubahan akses'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Tutup dialog konfirmasi"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#191E2A] disabled:opacity-40 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="px-5 pb-5 space-y-3.5">
          <p
            id={descId}
            className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed"
          >
            {description}
          </p>

          {(targetTitle || targetCode || targetMeta) && (
            <div className="rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] px-3.5 py-2.5 space-y-1">
              {targetTitle && (
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {targetTitle}
                </p>
              )}
              {targetCode && (
                <p className="font-mono text-xs text-blue-600 dark:text-blue-400 break-all">
                  {targetCode}
                </p>
              )}
              {targetMeta && (
                <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {targetMeta}
                </p>
              )}
            </div>
          )}

          {consequenceNote && (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {consequenceNote}
            </p>
          )}

          {error && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017]/80 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium text-white disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer ${
              isDanger
                ? 'bg-rose-600 hover:bg-rose-500'
                : 'bg-amber-600 hover:bg-amber-500'
            }`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
