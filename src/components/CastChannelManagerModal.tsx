import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  ExternalLink,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Rss,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { CastChannel } from '../types/rtc';
import {
  buildCanonicalChannelUrl,
  CAST_CHANNEL_ACCENTS,
  CAST_CHANNEL_CATEGORIES,
  suggestChannelHandleFromName,
  validateChannelHandleInput,
} from '../utils/castChannels';

interface CastChannelManagerModalProps {
  open: boolean;
  myChannels: CastChannel[];
  editingChannel?: CastChannel | null;
  initialMode?: 'list' | 'form';
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onChannelSaved: (channel: CastChannel, isEdit: boolean) => void;
  onChannelDeleted: (channelId: string) => void;
  onOpenChannel: (slug: string) => void;
  onOpenChannelRss: (channel: CastChannel) => void;
}

export function CastChannelManagerModal({
  open,
  myChannels,
  editingChannel = null,
  initialMode = 'list',
  authFetch,
  onClose,
  onChannelSaved,
  onChannelDeleted,
  onOpenChannel,
  onOpenChannelRss,
}: CastChannelManagerModalProps) {
  const [mode, setMode] = useState<'list' | 'form'>('list');
  const [editTarget, setEditTarget] = useState<CastChannel | null>(null);

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [creatorAlias, setCreatorAlias] = useState('');
  const [category, setCategory] = useState<string>('Umum');
  const [description, setDescription] = useState('');
  const [accentColor, setAccentColor] = useState<string>(CAST_CHANNEL_ACCENTS[0].hex);
  const [visibility, setVisibility] = useState<'public' | 'unlisted'>('public');

  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const resetForm = (target?: CastChannel | null) => {
    setError(null);
    setNotice(null);
    if (target) {
      setEditTarget(target);
      setName(target.name);
      setSlug(target.slug);
      setSlugTouched(true);
      setCreatorAlias(target.creatorAlias || target.name);
      setCategory(target.category || 'Umum');
      setDescription(target.description || '');
      setAccentColor(target.accentColor || CAST_CHANNEL_ACCENTS[0].hex);
      setVisibility(target.visibility === 'unlisted' ? 'unlisted' : 'public');
    } else {
      setEditTarget(null);
      setName('');
      setSlug('');
      setSlugTouched(false);
      setCreatorAlias('');
      setCategory('Umum');
      setDescription('');
      setAccentColor(CAST_CHANNEL_ACCENTS[0].hex);
      setVisibility('public');
    }
  };

  useEffect(() => {
    if (!open) return;
    if (editingChannel) {
      resetForm(editingChannel);
      setMode('form');
    } else if (initialMode === 'form' || myChannels.length === 0) {
      resetForm(null);
      setMode('form');
    } else {
      resetForm(null);
      setMode('list');
    }
  }, [open, editingChannel, initialMode, myChannels.length]);

  if (!open) return null;

  const suggestedSlug = suggestChannelHandleFromName(name);
  const handlePreview = slug.trim() ? slug.trim().replace(/^@+/, '').toLowerCase() : suggestedSlug;
  const handleValidation = handlePreview ? validateChannelHandleInput(handlePreview) : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (name.trim().length < 2) {
      setError('Nama channel minimal 2 karakter.');
      return;
    }

    const finalHandleCandidate = slug.trim() || suggestedSlug;
    const check = validateChannelHandleInput(finalHandleCandidate);
    if (!check.ok) {
      setError(check.message);
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = editTarget
        ? `/api/cast/channels/${encodeURIComponent(editTarget.id)}`
        : '/api/cast/channels';
      const method = editTarget ? 'PATCH' : 'POST';
      const res = await authFetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          slug: check.handle,
          creatorAlias: creatorAlias.trim() || name.trim(),
          category: category.trim() || 'Umum',
          description: description.trim(),
          accentColor,
          visibility,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        channel?: CastChannel;
        error?: string;
      };
      if (!res.ok || !data.channel) {
        setError(data.error || 'Gagal menyimpan Channel VZ Cast.');
        return;
      }
      onChannelSaved(data.channel, Boolean(editTarget));
      setNotice(
        editTarget
          ? `Channel "${data.channel.name}" (@${data.channel.slug}) berhasil diperbarui.`
          : `Channel baru "${data.channel.name}" (@${data.channel.slug}) berhasil dibuat!`
      );
      setMode('list');
      resetForm(null);
    } catch {
      setError('Tidak dapat menghubungi server saat menyimpan Channel.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (ch: CastChannel) => {
    setDeletingId(ch.id);
    setError(null);
    try {
      const res = await authFetch(`/api/cast/channels/${encodeURIComponent(ch.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || 'Gagal menghapus Channel.');
        return;
      }
      onChannelDeleted(ch.id);
      setNotice(`Channel "${ch.name}" dihapus dari daftar channel aktif.`);
    } catch {
      setError('Gagal menghubungi server untuk menghapus Channel.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cast-channel-manager-title"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        data-testid="cast-channel-manager-modal"
        className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-5 my-auto max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-[#232732] pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
              <Layers className="w-4 h-4" />
              <span>Multi-Channel VZ Cast (1 Akun SSO · Banyak Brand)</span>
            </div>
            <h2
              id="cast-channel-manager-title"
              className="font-display text-lg font-bold text-slate-900 dark:text-white"
            >
              {mode === 'form'
                ? editTarget
                  ? `Ubah Channel: ${editTarget.name}`
                  : 'Buat Channel VZ Cast Baru'
                : `Kelola Channel Saya (${myChannels.length})`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nama Channel, handle <span className="font-mono">@slug</span>, dan nama penyiar/alias sepenuhnya
              terpisah dari nama pribadi akun login SSO Anda.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal kelola channel"
            className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode switch */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#232732]">
            <button
              type="button"
              onClick={() => {
                setMode('list');
                setError(null);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'list'
                  ? 'bg-white dark:bg-[#1E2330] text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Daftar Channel Saya ({myChannels.length})
            </button>
            <button
              type="button"
              data-testid="channel-manager-new-tab"
              onClick={() => {
                resetForm(null);
                setMode('form');
              }}
              className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                mode === 'form' && !editTarget
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Buat Channel Baru</span>
            </button>
          </div>
        </div>

        {notice && (
          <div className="rounded-lg border border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        {mode === 'list' ? (
          <div className="space-y-3">
            {myChannels.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2A303E] p-8 text-center space-y-3">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Anda belum memiliki Channel VZ Cast khusus.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Buat satu atau beberapa Channel (seperti YouTube) agar episode podcast dan siaran Live Space Anda
                  tertata rapi dengan tautan <span className="font-mono">@handle</span> dan RSS feed sendiri.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    resetForm(null);
                    setMode('form');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Buat Channel Pertama</span>
                </button>
              </div>
            ) : (
              myChannels.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className="w-11 h-11 rounded-xl text-white font-display font-bold text-sm flex items-center justify-center shrink-0"
                      style={{ backgroundColor: ch.accentColor || '#2563EB' }}
                    >
                      {ch.name.slice(0, 2).toUpperCase()}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{ch.name}</p>
                        <span className="font-mono text-xs text-blue-600 dark:text-blue-400">@{ch.slug}</span>
                        {ch.visibility === 'unlisted' && (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400">· Tidak Publik</span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Alias Penyiar: <strong className="text-slate-700 dark:text-slate-200">{ch.creatorAlias}</strong> ·{' '}
                        {ch.category}
                      </p>
                      {ch.description && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">{ch.description}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenChannel(ch.slug);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#191E2A] cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Buka</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenChannelRss(ch)}
                      aria-label={`RSS Channel ${ch.name}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#191E2A] cursor-pointer"
                    >
                      <Rss className="w-3.5 h-3.5 text-amber-500" />
                      <span>RSS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetForm(ch);
                        setMode('form');
                      }}
                      aria-label={`Ubah channel ${ch.name}`}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:text-blue-600 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === ch.id}
                      onClick={() => void handleDelete(ch)}
                      aria-label={`Hapus channel ${ch.name}`}
                      className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                    >
                      {deletingId === ch.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="rounded-xl border border-blue-200 dark:border-blue-500/25 bg-blue-50/70 dark:bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-blue-600 dark:text-blue-400" />
              <span>
                Privasi identitas terjaga: Episode, Siaran Live Space, dan tag{' '}
                <code className="font-mono">&lt;itunes:author&gt;</code> RSS di channel ini akan memakai{' '}
                <strong>Nama Channel</strong> dan <strong>Nama Alias Penyiar</strong> di bawah, bukan nama akun SSO
                pribadi Anda.
              </span>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="cast-ch-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Nama Channel (Publik) *
                </label>
                <input
                  id="cast-ch-name"
                  data-testid="channel-name-input"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (!slugTouched && !editTarget) {
                      setSlug(suggestChannelHandleFromName(e.target.value));
                    }
                  }}
                  placeholder="Contoh: Kode Malam Studio"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="cast-ch-alias"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Nama Penyiar / Alias Kreator
                </label>
                <input
                  id="cast-ch-alias"
                  data-testid="channel-alias-input"
                  type="text"
                  value={creatorAlias}
                  onChange={(e) => setCreatorAlias(e.target.value)}
                  placeholder="Contoh: Tim Kode Malam (terpisah dari nama SSO)"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="cast-ch-slug"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Handle / Slug Channel (Format VZ Menfess: <span className="font-mono">@handle</span>) *
                </label>
                {suggestedSlug && slug !== suggestedSlug && (
                  <button
                    type="button"
                    onClick={() => {
                      setSlug(suggestedSlug);
                      setSlugTouched(true);
                    }}
                    className="text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Pakai @{suggestedSlug}
                  </button>
                )}
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-400">@</span>
                <input
                  id="cast-ch-slug"
                  data-testid="channel-slug-input"
                  type="text"
                  required
                  value={slug.replace(/^@+/, '')}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value.replace(/^@+/, '').toLowerCase());
                  }}
                  placeholder="kode.malam"
                  className="w-full pl-7 pr-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span className="font-mono text-slate-500 dark:text-slate-400">
                  URL: {handlePreview ? buildCanonicalChannelUrl(handlePreview) : 'https://cast.vz.gay/@handle-anda'}
                </span>
                {handleValidation && !handleValidation.ok && (
                  <span className="text-rose-500">{handleValidation.message}</span>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3.5">
              <div className="space-y-1.5">
                <label
                  htmlFor="cast-ch-category"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Kategori Utama
                </label>
                <select
                  id="cast-ch-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                >
                  {CAST_CHANNEL_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="cast-ch-visibility"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Visibilitas Channel
                </label>
                <select
                  id="cast-ch-visibility"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value === 'unlisted' ? 'unlisted' : 'public')}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                >
                  <option value="public">Publik (Tampil di Direktori Channel &amp; Pencarian AI)</option>
                  <option value="unlisted">Tidak Publik (Hanya dapat dibuka via URL @handle)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Warna Aksen Studio Channel
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {CAST_CHANNEL_ACCENTS.map((item) => (
                  <button
                    key={item.hex}
                    type="button"
                    onClick={() => setAccentColor(item.hex)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                      accentColor === item.hex
                        ? 'border-slate-900 dark:border-white bg-slate-100 dark:bg-[#1E2330] font-semibold text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: item.hex }} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="cast-ch-desc"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Deskripsi Channel
              </label>
              <textarea
                id="cast-ch-desc"
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ceritakan fokus topik, jadwal rilis episode, atau sesi Live Space rutin di channel ini..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              {myChannels.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    resetForm(null);
                    setMode('list');
                  }}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                >
                  Kembali
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                data-testid="channel-save-submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{editTarget ? 'Simpan Perubahan Channel' : 'Buat Channel Sekarang'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
