import { useState } from 'react';
import { Check, Copy, Lock, ShieldCheck, X } from 'lucide-react';
import {
  detectWebRtcEncodedTransformSupport,
  type E2eeSecurityFingerprint,
} from '../utils/e2eeCrypto';

interface E2eeShieldModalProps {
  open: boolean;
  onClose: () => void;
  contextTitle: string;
  mode: 'talk' | 'room';
  fingerprint: E2eeSecurityFingerprint | null;
  peerName?: string;
}

export function E2eeShieldModal({
  open,
  onClose,
  contextTitle,
  mode,
  fingerprint,
  peerName,
}: E2eeShieldModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const transformSupport = detectWebRtcEncodedTransformSupport();

  const handleCopyCode = () => {
    if (!fingerprint) return;
    navigator.clipboard?.writeText(fingerprint.formattedCode).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verifikasi Enkripsi Ujung-ke-Ujung"
      data-testid="e2ee-shield-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-600/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Enkripsi Ujung-ke-Ujung (E2EE)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px]">
                {contextTitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela verifikasi E2EE"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {mode === 'talk'
              ? `Panggilan 1:1${peerName ? ` bersama ${peerName}` : ''} dilindungi kunci sesi sementara ECDH P-256 + AES-256-GCM. Server sinyal tidak dapat membaca pesan maupun kunci sesi Anda.`
              : 'Mode E2EE Ruang aktif. Seluruh obrolan dan lampiran berkas sementara dienkripsi di perangkat peserta menggunakan kunci sesi ruang AES-256-GCM sebelum dikirim.'}
          </p>

          {/* Security Code (Zoom-style 40-digit 8x5 blocks) */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-500/5 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                Kode Keamanan 40 Digit
              </span>
              {fingerprint && (
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Disalin' : 'Salin Kode'}</span>
                </button>
              )}
            </div>

            {fingerprint ? (
              <>
                <div
                  data-testid="e2ee-security-code-grid"
                  className="grid grid-cols-4 gap-2 font-mono text-xs sm:text-sm font-semibold tabular-nums text-slate-900 dark:text-white text-center"
                >
                  {fingerprint.digitsBlocks.map((block, idx) => (
                    <div
                      key={`${idx}-${block}`}
                      className="py-1.5 px-1 rounded-lg border border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#0D1017]"
                    >
                      {block}
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-emerald-500/20">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    Simbol Verifikasi Cepat (SAS)
                  </span>
                  <div
                    data-testid="e2ee-sas-symbols"
                    className="flex items-center gap-2 text-base select-none"
                    aria-label="Empat simbol verifikasi SAS"
                  >
                    {fingerprint.sasSymbols.map((sym, i) => (
                      <span key={`${sym}-${i}`}>{sym}</span>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Menunggu pertukaran kunci publik ECDH P-256 dengan lawan bicara untuk menghasilkan kode keamanan 40 digit...
              </p>
            )}
          </div>

          {/* Cryptographic Layer Summary */}
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] p-3.5 space-y-1.5 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <Lock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Lapisan Enkripsi Aktif</span>
            </div>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              Pertukaran Kunci: <span className="font-mono text-slate-800 dark:text-slate-200">ECDH P-256 · HKDF-SHA256</span>
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              Sandi Pesan &amp; Berkas: <span className="font-mono text-slate-800 dark:text-slate-200">AES-256-GCM (IV 96-bit)</span>
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              Kanal Media: <span className="font-mono text-slate-800 dark:text-slate-200">{transformSupport.label}</span>
            </p>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Bandingkan 40 digit atau 4 simbol di atas secara lisan dengan peserta lain. Jika sama persis, jalur komunikasi Anda bebas dari penyadapan perantara.
          </p>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-[#232732] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
}
