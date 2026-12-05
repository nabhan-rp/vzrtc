import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogIn,
  Pencil,
  PhoneCall,
  Plus,
  Power,
  Radio,
  Search,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import type { LinkVisibility, ManagedLink, ServiceType, ServiceView } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { buildCanonicalShareUrl, normalizeRoomCode } from '../utils/routing';

interface DashboardViewProps {
  onOpenLink: (service: ServiceType, slug: string) => void;
  onNavigate: (view: ServiceView) => void;
}

interface LinkFormState {
  id?: string;
  service: ServiceType;
  title: string;
  slug: string;
  description: string;
  visibility: LinkVisibility;
  pin: string;
  clearPin: boolean;
  waitingRoomEnabled: boolean;
  allowedEmailsText: string;
  expiresAt: string;
}

const EMPTY_FORM: LinkFormState = {
  service: 'room',
  title: '',
  slug: '',
  description: '',
  visibility: 'unlisted',
  pin: '',
  clearPin: false,
  waitingRoomEnabled: false,
  allowedEmailsText: '',
  expiresAt: '',
};

export function DashboardView({ onOpenLink, onNavigate }: DashboardViewProps) {
  const { user, isAuthenticated, isLoading: authLoading, login, signup, authFetch } = useAuth0Vz();

  const [links, setLinks] = useState<ManagedLink[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [serviceFilter, setServiceFilter] = useState<'all' | ServiceType>('all');
  const [visFilter, setVisFilter] = useState<'all' | LinkVisibility>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<LinkFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadMyLinks = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingLinks(true);
    try {
      const res = await authFetch('/api/links/mine');
      if (res.ok) {
        const data = (await res.json()) as { links?: ManagedLink[] };
        setLinks(data.links ?? []);
      }
    } finally {
      setLoadingLinks(false);
    }
  }, [authFetch, isAuthenticated]);

  useEffect(() => {
    void loadMyLinks();
  }, [loadMyLinks]);

  const filteredLinks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return links.filter((l) => {
      if (serviceFilter !== 'all' && l.service !== serviceFilter) return false;
      if (visFilter !== 'all' && l.visibility !== visFilter) return false;
      if (q && !l.title.toLowerCase().includes(q) && !l.slug.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [links, serviceFilter, visFilter, searchQuery]);

  const handleCopy = (link: ManagedLink) => {
    const url = buildCanonicalShareUrl(link.service, link.slug);
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedId(link.id);
    window.setTimeout(() => setCopiedId((prev) => (prev === link.id ? null : prev)), 2000);
  };

  const openCreateModal = (defaultService: ServiceType = 'room') => {
    setForm({
      ...EMPTY_FORM,
      service: defaultService,
      visibility: defaultService === 'talk' ? 'unlisted' : 'unlisted',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (link: ManagedLink) => {
    setForm({
      id: link.id,
      service: link.service,
      title: link.title,
      slug: link.slug,
      description: link.description,
      visibility: link.visibility,
      pin: '',
      clearPin: false,
      waitingRoomEnabled: link.waitingRoomEnabled,
      allowedEmailsText: link.allowedEmails.join(', '),
      expiresAt: link.expiresAt ? link.expiresAt.slice(0, 16) : '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      const payload = {
        service: form.service,
        title: form.title.trim(),
        slug: form.slug.trim() || undefined,
        description: form.description.trim(),
        visibility: form.service === 'talk' && form.visibility === 'public' ? 'unlisted' : form.visibility,
        pin: form.visibility === 'private' && form.pin.trim() ? form.pin.trim() : undefined,
        clearPin: form.clearPin,
        waitingRoomEnabled: form.visibility === 'private' && form.service === 'room' && form.waitingRoomEnabled,
        allowedEmails: form.visibility === 'private' ? form.allowedEmailsText : '',
        expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null,
      };

      const res = await authFetch(form.id ? `/api/links/${form.id}` : '/api/links', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as { link?: ManagedLink; error?: string };
      if (!res.ok) {
        setFormError(data.error || 'Gagal menyimpan tautan.');
        return;
      }

      if (data.link) {
        setLinks((prev) =>
          form.id ? prev.map((item) => (item.id === data.link!.id ? data.link! : item)) : [data.link!, ...prev]
        );
      }
      setModalOpen(false);
    } catch {
      setFormError('Terjadi kendala jaringan saat menyimpan tautan.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (link: ManagedLink) => {
    const res = await authFetch(`/api/links/${link.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !link.isActive }),
    });
    if (res.ok) {
      const data = (await res.json()) as { link?: ManagedLink };
      if (data.link) {
        setLinks((prev) => prev.map((item) => (item.id === link.id ? data.link! : item)));
      }
    }
  };

  const handleDelete = async (link: ManagedLink) => {
    const res = await authFetch(`/api/links/${link.id}`, { method: 'DELETE' });
    if (res.ok) {
      setLinks((prev) => prev.filter((item) => item.id !== link.id));
    }
  };

  if (authLoading) {
    return (
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-20 text-center">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-3" />
        <p className="text-sm text-slate-500 dark:text-slate-400">Memeriksa sesi akun vz.gay...</p>
      </div>
    );
  }

  // Strictly require Auth0 SSO for Dashboard Link Management
  if (!isAuthenticated || !user) {
    return (
      <div className="max-w-[1000px] mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-8">
        <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 sm:p-10 space-y-6">
          <div className="w-12 h-12 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" />
          </div>

          <div className="space-y-2 max-w-2xl">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Dashboard Kelola Tautan &amp; Kontrol Akses
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Masuk dengan akun <span className="font-medium text-slate-900 dark:text-white">vz.gay (Auth0 SSO)</span>{' '}
              untuk membuat tautan kustom pada <span className="font-mono text-xs">talk.vz.gay</span>,{' '}
              <span className="font-mono text-xs">room.vz.gay</span>, dan{' '}
              <span className="font-mono text-xs">cast.vz.gay</span>, mengatur visibilitas, kode PIN, Ruang Tunggu
              Host, hingga daftar undangan email SSO.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void login()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Masuk dengan Akun vz.gay</span>
            </button>
            <button
              type="button"
              onClick={() => void signup()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium transition-colors cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Daftar Akun Baru</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('cast')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <span>Jelajahi Direktori Cast Publik</span>
            </button>
          </div>

          <div className="grid sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200 dark:border-[#232732]">
            <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Globe className="w-4 h-4 text-emerald-500" />
                <span>Publik (Terindeks)</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Tampil di direktori terbuka dan feed RSS (untuk Cast). Tamu dapat bergabung dengan nama panggilan.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Link2 className="w-4 h-4 text-blue-500" />
                <span>Tidak Publik (Unlisted)</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Disembunyikan dari direktori &amp; mesin pencari. Hanya dapat diakses oleh pemilik tautan langsung.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Lock className="w-4 h-4 text-amber-500" />
                <span>Pribadi (Hybrid)</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Kunci dengan PIN tamu, Ruang Tunggu persetujuan Host, atau Allowlist Email SSO akun vz.gay.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const previewSlug = normalizeRoomCode(form.slug || form.title || 'tautan-anda');

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
            Dashboard Akses · {user.email || user.name}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Kelola Tautan Talk, Room &amp; Cast
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Atur visibilitas tautan, kode PIN, Ruang Tunggu Host, dan daftar undangan email SSO dari satu tempat.
          </p>
        </div>

        <button
          type="button"
          onClick={() => openCreateModal('room')}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Buat Tautan Baru</span>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'Semua Layanan' },
              { id: 'talk', label: 'VZ Talk' },
              { id: 'room', label: 'VZ Room' },
              { id: 'cast', label: 'VZ Cast' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setServiceFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                serviceFilter === tab.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter visibilitas tautan"
            value={visFilter}
            onChange={(e) => setVisFilter(e.target.value as 'all' | LinkVisibility)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="all">Semua Visibilitas</option>
            <option value="public">Publik (Terindeks)</option>
            <option value="unlisted">Tidak Publik (Unlisted)</option>
            <option value="private">Pribadi</option>
          </select>

          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari judul atau slug..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </div>

      {/* Managed Links List */}
      {loadingLinks ? (
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-12 text-center">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500 dark:text-slate-400">Memuat daftar tautan Anda...</p>
        </div>
      ) : filteredLinks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] p-12 text-center space-y-3">
          <Link2 className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Belum ada tautan yang cocok</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Buat tautan pertama Anda untuk VZ Talk, VZ Room, atau VZ Cast dengan pengaturan akses yang sesuai.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openCreateModal(serviceFilter === 'all' ? 'room' : serviceFilter)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Buat Tautan</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredLinks.map((link) => {
            const canonicalUrl = buildCanonicalShareUrl(link.service, link.slug);
            const ServiceIcon =
              link.service === 'talk' ? PhoneCall : link.service === 'room' ? Video : Radio;

            const accessSummary =
              link.visibility === 'public'
                ? 'Publik · Terindeks'
                : link.visibility === 'unlisted'
                  ? 'Tidak Publik · Hanya Tautan'
                  : link.accessMode === 'allowlist'
                    ? `Pribadi · Allowlist (${link.allowedEmails.length} email)`
                    : link.accessMode === 'pin'
                      ? 'Pribadi · Kunci PIN'
                      : link.accessMode === 'waiting_room'
                        ? 'Pribadi · Ruang Tunggu Host'
                        : 'Pribadi · Wajib Login SSO';

            return (
              <div
                key={link.id}
                className={`rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-opacity ${
                  link.isActive ? '' : 'opacity-65'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                    <ServiceIcon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                        {link.title}
                      </h3>
                      {!link.isActive && (
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-slate-200 dark:bg-[#232732] text-slate-600 dark:text-slate-400">
                          Nonaktif
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-xs text-blue-600 dark:text-blue-400 truncate">
                      {canonicalUrl}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{accessSummary}</span>
                      <span className="tabular-nums">{link.visitCount} kunjungan</span>
                      {link.expiresAt && (
                        <span>Kedaluwarsa {new Date(link.expiresAt).toLocaleDateString('id-ID')}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(link)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                  >
                    {copiedId === link.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Salin</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenLink(link.service, link.slug)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600/20 text-xs font-medium cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Buka</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditModal(link)}
                    aria-label={`Ubah tautan ${link.title}`}
                    className="p-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleToggleActive(link)}
                    aria-label={link.isActive ? 'Nonaktifkan tautan' : 'Aktifkan tautan'}
                    title={link.isActive ? 'Nonaktifkan tautan' : 'Aktifkan tautan'}
                    className="p-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDelete(link)}
                    aria-label={`Hapus tautan ${link.title}`}
                    className="p-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Link Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={form.id ? 'Ubah Tautan' : 'Buat Tautan Baru'}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] shadow-2xl overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {form.id ? 'Ubah Pengaturan Tautan' : 'Buat Tautan Baru'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Tutup modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              {/* Service Selector */}
              {!form.id && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Pilih Layanan &amp; Subdomain
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        { id: 'talk', label: 'VZ Talk', sub: 'talk.vz.gay' },
                        { id: 'room', label: 'VZ Room', sub: 'room.vz.gay' },
                        { id: 'cast', label: 'VZ Cast', sub: 'cast.vz.gay' },
                      ] as const
                    ).map((svc) => (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            service: svc.id,
                            visibility:
                              svc.id === 'talk' && prev.visibility === 'public'
                                ? 'unlisted'
                                : prev.visibility,
                          }))
                        }
                        className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          form.service === svc.id
                            ? 'border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400'
                            : 'border-slate-200 dark:border-[#262B38] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#171B24]'
                        }`}
                      >
                        <span className="block text-xs font-semibold">{svc.label}</span>
                        <span className="block font-mono text-[10px] opacity-75">{svc.sub}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Title & Slug */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Judul Ruang / Sesi
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={form.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="Contoh: Rapat Mingguan Produk"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {!form.id && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Slug Kustom (opsional)
                  </label>
                  <input
                    type="text"
                    value={form.slug}
                    onChange={(e) => setForm((prev) => ({ ...prev, slug: e.target.value }))}
                    placeholder="rapat-mingguan-produk"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    Pratinjau: {buildCanonicalShareUrl(form.service, previewSlug)}
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Catatan Singkat (opsional)
                </label>
                <input
                  type="text"
                  maxLength={280}
                  value={form.description}
                  onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="Agenda singkat atau instruksi untuk peserta"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Visibility Picker */}
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Visibilitas Tautan
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: 'public',
                        label: 'Publik',
                        desc: 'Terindeks',
                        disabled: form.service === 'talk',
                      },
                      {
                        id: 'unlisted',
                        label: 'Tidak Publik',
                        desc: 'Hanya tautan',
                        disabled: false,
                      },
                      {
                        id: 'private',
                        label: 'Pribadi',
                        desc: 'Terkunci',
                        disabled: false,
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={opt.disabled}
                      onClick={() => setForm((prev) => ({ ...prev, visibility: opt.id }))}
                      className={`p-2.5 rounded-lg border text-left transition-colors ${
                        opt.disabled
                          ? 'opacity-40 cursor-not-allowed border-slate-200 dark:border-[#232732]'
                          : form.visibility === opt.id
                            ? 'border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400 cursor-pointer'
                            : 'border-slate-200 dark:border-[#262B38] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#171B24] cursor-pointer'
                      }`}
                    >
                      <span className="block text-xs font-semibold">{opt.label}</span>
                      <span className="block text-[10px] opacity-75">{opt.desc}</span>
                    </button>
                  ))}
                </div>
                {form.service === 'talk' && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    VZ Talk 1:1 bersifat personal sehingga tidak diindeks ke direktori publik dan selalu mewajibkan login akun vz.gay.
                  </p>
                )}
              </div>

              {/* Private Access Policy Controls */}
              {form.visibility === 'private' && (
                <div className="rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-4 space-y-3.5">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-blue-500" />
                    <span>Pengaturan Akses Pribadi</span>
                  </p>

                  {form.service !== 'talk' && (
                    <div className="space-y-1">
                      <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                        <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                        <span>Kode PIN Tamu (opsional, 4–16 karakter)</span>
                      </label>
                      <input
                        type="text"
                        value={form.pin}
                        onChange={(e) => setForm((prev) => ({ ...prev, pin: e.target.value, clearPin: false }))}
                        placeholder="Contoh: 2026 atau kode khusus"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  )}

                  {form.service === 'room' && (
                    <label className="flex items-start gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.waitingRoomEnabled}
                        onChange={(e) => setForm((prev) => ({ ...prev, waitingRoomEnabled: e.target.checked }))}
                        className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      <span>
                        <strong className="block text-slate-900 dark:text-white">Aktifkan Ruang Tunggu (Waiting Room)</strong>
                        Tamu menunggu persetujuan Host sebelum masuk ke ruang rapat.
                      </span>
                    </label>
                  )}

                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      <span>Allowlist Email SSO (pisahkan dengan koma/baris baru)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={form.allowedEmailsText}
                      onChange={(e) => setForm((prev) => ({ ...prev, allowedEmailsText: e.target.value }))}
                      placeholder="nama@vz.gay, rekan@gmail.com"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Jika Allowlist diisi (atau PIN &amp; Ruang Tunggu dikosongkan), pengunjung wajib masuk dengan akun vz.gay (Auth0 SSO).
                    </p>
                  </div>
                </div>
              )}

              {/* Optional Expiry */}
              <div className="space-y-1">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Batas Waktu Tautan (opsional)</span>
                </label>
                <input
                  type="datetime-local"
                  value={form.expiresAt}
                  onChange={(e) => setForm((prev) => ({ ...prev, expiresAt: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {formError && (
                <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{form.id ? 'Simpan Perubahan' : 'Buat Tautan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
