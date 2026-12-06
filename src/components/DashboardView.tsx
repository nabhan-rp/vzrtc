import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  Globe,
  HardDrive,
  Hash,
  History,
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
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import type {
  ChatExportPolicy,
  LinkAccessKey,
  LinkVisibility,
  ManagedLink,
  RoomRecording,
  ServiceType,
  ServiceView,
} from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { ConfirmActionModal } from './ConfirmActionModal';
import { TalkIdManagerPanel } from './TalkIdManagerPanel';
import {
  buildCanonicalRecordingShareUrl,
  buildCanonicalShareUrl,
  buildLocalRecordingSharePath,
  buildSlugSuggestionFromTitle,
  formatDurationClock,
  generateRandomSlug,
  normalizeRoomCode,
} from '../utils/routing';

type PendingConfirmAction =
  | { kind: 'deactivate_link'; link: ManagedLink }
  | { kind: 'revoke_link'; link: ManagedLink }
  | { kind: 'rotate_link'; link: ManagedLink }
  | { kind: 'revoke_key'; link: ManagedLink; keyItem: LinkAccessKey }
  | { kind: 'delete_key'; link: ManagedLink; keyItem: LinkAccessKey }
  | { kind: 'delete_recording'; recording: RoomRecording };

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
  recordingEnabled: boolean;
  e2eeEnabled: boolean;
  exportPolicy: ChatExportPolicy;
  allowedEmailsText: string;
  requireKey: boolean;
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
  recordingEnabled: false,
  e2eeEnabled: false,
  exportPolicy: 'everyone',
  allowedEmailsText: '',
  requireKey: false,
  expiresAt: '',
};

export function DashboardView({ onOpenLink, onNavigate }: DashboardViewProps) {
  const { user, isAuthenticated, isLoading: authLoading, login, signup, authFetch } = useAuth0Vz();

  const [links, setLinks] = useState<ManagedLink[]>([]);
  const [revokedLinks, setRevokedLinks] = useState<ManagedLink[]>([]);
  const [roomRecordings, setRoomRecordings] = useState<RoomRecording[]>([]);
  const [downloadingRecId, setDownloadingRecId] = useState<string | null>(null);
  const [updatingRecId, setUpdatingRecId] = useState<string | null>(null);
  const [copiedRecShareId, setCopiedRecShareId] = useState<string | null>(null);
  const [editingRecAccessId, setEditingRecAccessId] = useState<string | null>(null);
  const [recPinDraft, setRecPinDraft] = useState('');
  const [recAccessError, setRecAccessError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'active' | 'history' | 'recordings' | 'talk_ids'>('active');
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [serviceFilter, setServiceFilter] = useState<'all' | ServiceType>('all');
  const [visFilter, setVisFilter] = useState<'all' | LinkVisibility>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedKeyToken, setCopiedKeyToken] = useState<string | null>(null);

  // Create / Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<LinkFormState>(EMPTY_FORM);
  const [defaultRandomSlug, setDefaultRandomSlug] = useState<string>(() => generateRandomSlug(8));
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Rotate Slug (Tombstone Revoke & Generate New Link) & Owner Reclaim Banner State
  const [rotatingId, setRotatingId] = useState<string | null>(null);
  const [reclaimingId, setReclaimingId] = useState<string | null>(null);
  const [rotationNotice, setRotationNotice] = useState<{
    linkId: string;
    service: ServiceType;
    title: string;
    previousSlug: string;
    newSlug: string;
  } | null>(null);
  const [reclaimNotice, setReclaimNotice] = useState<{
    service: ServiceType;
    slug: string;
    title: string;
  } | null>(null);

  // Personal Access Keys Modal (?key=pk_... VZ Forms & VZ Menfess style)
  const [keysModalLinkId, setKeysModalLinkId] = useState<string | null>(null);
  const [keyGenCount, setKeyGenCount] = useState<number>(5);
  const [keyMaxUses, setKeyMaxUses] = useState<number>(1);
  const [keyLabelPrefix, setKeyLabelPrefix] = useState<string>('Undangan');
  const [keysSaving, setKeysSaving] = useState(false);

  // Unified Confirmation Modal State for all destructive / access-impacting actions
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const requestConfirm = (action: PendingConfirmAction) => {
    setConfirmError(null);
    setPendingConfirm(action);
  };

  const loadMyLinks = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingLinks(true);
    try {
      const [linksRes, recRes] = await Promise.all([
        authFetch('/api/links/mine'),
        authFetch('/api/room/recordings'),
      ]);
      if (linksRes.ok) {
        const data = (await linksRes.json()) as { links?: ManagedLink[]; revokedLinks?: ManagedLink[] };
        setLinks(data.links ?? []);
        setRevokedLinks(data.revokedLinks ?? []);
      }
      if (recRes.ok) {
        const recData = (await recRes.json()) as { recordings?: RoomRecording[] };
        setRoomRecordings(recData.recordings ?? []);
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

  const filteredRevokedLinks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return revokedLinks.filter((l) => {
      if (serviceFilter !== 'all' && l.service !== serviceFilter) return false;
      if (q && !l.title.toLowerCase().includes(q) && !l.slug.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [revokedLinks, serviceFilter, searchQuery]);

  const reclaimableServiceSlugs = useMemo(
    () => revokedLinks.filter((l) => l.service === form.service && l.canReclaim !== false),
    [revokedLinks, form.service]
  );

  const activeKeysModalLink = useMemo(
    () => links.find((l) => l.id === keysModalLinkId) || null,
    [links, keysModalLinkId]
  );

  const handleCopy = (link: ManagedLink) => {
    const url = buildCanonicalShareUrl(link.service, link.slug);
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedId(link.id);
    window.setTimeout(() => setCopiedId((prev) => (prev === link.id ? null : prev)), 2000);
  };

  const handleCopyKeyUrl = (link: ManagedLink, keyStr: string) => {
    const url = buildCanonicalShareUrl(link.service, link.slug, keyStr);
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedKeyToken(keyStr);
    window.setTimeout(() => setCopiedKeyToken((prev) => (prev === keyStr ? null : prev)), 2000);
  };

  const openCreateModal = (defaultService: ServiceType = 'room', prefilledSlug: string = '') => {
    setDefaultRandomSlug(generateRandomSlug(8));
    setForm({
      ...EMPTY_FORM,
      service: defaultService,
      slug: prefilledSlug,
      visibility: 'unlisted',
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
      recordingEnabled: Boolean(link.recordingEnabled),
      e2eeEnabled: Boolean(link.e2eeEnabled),
      exportPolicy: link.exportPolicy || 'everyone',
      allowedEmailsText: link.allowedEmails.join(', '),
      requireKey: Boolean(link.requireKey),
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
      const customSlugTrimmed = form.slug.trim();
      const effectiveNewSlug = customSlugTrimmed ? normalizeRoomCode(customSlugTrimmed) : defaultRandomSlug;

      const payload = {
        service: form.service,
        title: form.title.trim(),
        slug: form.id ? (customSlugTrimmed ? normalizeRoomCode(customSlugTrimmed) : undefined) : effectiveNewSlug,
        description: form.description.trim(),
        visibility: form.service === 'talk' && form.visibility === 'public' ? 'unlisted' : form.visibility,
        pin: form.visibility === 'private' && form.pin.trim() ? form.pin.trim() : undefined,
        clearPin: form.clearPin,
        waitingRoomEnabled: form.visibility === 'private' && form.service === 'room' && form.waitingRoomEnabled,
        recordingEnabled: form.service === 'room' && form.recordingEnabled,
        e2eeEnabled: form.service === 'room' && form.e2eeEnabled,
        exportPolicy: form.service === 'room' ? form.exportPolicy : 'everyone',
        allowedEmails: form.visibility === 'private' ? form.allowedEmailsText : '',
        requireKey: form.requireKey,
        expiresAt: form.expiresAt ? new Date(form.expiresAt).toISOString() : null,
      };

      const res = await authFetch(form.id ? `/api/links/${form.id}` : '/api/links', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        link?: ManagedLink;
        reclaimedFromTombstone?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setFormError(data.error || 'Gagal menyimpan tautan.');
        return;
      }

      if (data.link) {
        if (data.reclaimedFromTombstone) {
          setReclaimNotice({
            service: data.link.service,
            slug: data.link.slug,
            title: data.link.title,
          });
        }
        await loadMyLinks();
      }
      setModalOpen(false);
    } catch {
      setFormError('Terjadi kendala jaringan saat menyimpan tautan.');
    } finally {
      setSaving(false);
    }
  };

  const handleRotateSlug = async (link: ManagedLink): Promise<{ ok: boolean; error?: string }> => {
    setRotatingId(link.id);
    try {
      const res = await authFetch(`/api/links/${link.id}/rotate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: errData.error || 'Gagal mengganti tautan baru.' };
      }
      const data = (await res.json()) as {
        link?: ManagedLink;
        previousSlug?: string;
        newSlug?: string;
      };
      if (data.link) {
        if (form.id === link.id) {
          setForm((prev) => ({ ...prev, slug: data.link!.slug }));
        }
        setRotationNotice({
          linkId: link.id,
          service: link.service,
          title: link.title,
          previousSlug: data.previousSlug || link.slug,
          newSlug: data.newSlug || data.link.slug,
        });
        await loadMyLinks();
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Kendala jaringan saat mengganti tautan baru.' };
    } finally {
      setRotatingId(null);
    }
  };

  const handleReclaimTombstone = async (tombstone: ManagedLink) => {
    setReclaimingId(tombstone.id);
    try {
      const res = await authFetch(`/api/links/${tombstone.id}/reclaim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json()) as { link?: ManagedLink };
        if (data.link) {
          setReclaimNotice({
            service: data.link.service,
            slug: data.link.slug,
            title: data.link.title,
          });
          setActiveTab('active');
          await loadMyLinks();
        }
      }
    } finally {
      setReclaimingId(null);
    }
  };

  const handleToggleActive = async (link: ManagedLink): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await authFetch(`/api/links/${link.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !link.isActive }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: errData.error || 'Gagal mengubah status tautan.' };
      }
      const data = (await res.json()) as { link?: ManagedLink };
      if (data.link) {
        setLinks((prev) => prev.map((item) => (item.id === link.id ? data.link! : item)));
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Kendala jaringan saat mengubah status tautan.' };
    }
  };

  const handleDelete = async (link: ManagedLink): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await authFetch(`/api/links/${link.id}`, { method: 'DELETE' });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: errData.error || 'Gagal mencabut permanen tautan.' };
      }
      if (keysModalLinkId === link.id) {
        setKeysModalLinkId(null);
      }
      await loadMyLinks();
      return { ok: true };
    } catch {
      return { ok: false, error: 'Kendala jaringan saat mencabut tautan.' };
    }
  };

  const handleManageKeysAction = async (
    linkId: string,
    payload: {
      action: 'generate' | 'revoke_key' | 'delete_key' | 'toggle_require';
      count?: number;
      labelPrefix?: string;
      maxUses?: number;
      key?: string;
      requireKey?: boolean;
    }
  ): Promise<{ ok: boolean; error?: string }> => {
    setKeysSaving(true);
    try {
      const res = await authFetch(`/api/links/${linkId}/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: errData.error || 'Gagal memperbarui kunci undangan.' };
      }
      const data = (await res.json()) as { link?: ManagedLink };
      if (data.link) {
        setLinks((prev) => prev.map((item) => (item.id === linkId ? data.link! : item)));
      }
      return { ok: true };
    } catch {
      return { ok: false, error: 'Kendala jaringan saat memperbarui kunci undangan.' };
    } finally {
      setKeysSaving(false);
    }
  };

  const handleDeleteRecording = async (recording: RoomRecording): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await authFetch(`/api/room/recordings/${encodeURIComponent(recording.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, error: errData.error || 'Gagal menghapus rekaman rapat.' };
      }
      setRoomRecordings((prev) => prev.filter((r) => r.id !== recording.id));
      return { ok: true };
    } catch {
      return { ok: false, error: 'Kendala jaringan saat menghapus rekaman.' };
    }
  };

  const handleDownloadRecording = async (recording: RoomRecording) => {
    setDownloadingRecId(recording.id);
    try {
      const res = await authFetch(recording.downloadUrl);
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const ext = recording.mimeType.includes('mp4') ? 'mp4' : 'webm';
      a.href = url;
      a.download = `${recording.roomSlug}-${recording.id}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally {
      setDownloadingRecId(null);
    }
  };

  const handleUpdateRecordingAccess = async (
    recording: RoomRecording,
    patch: { visibility?: 'private' | 'unlisted'; pin?: string; clearPin?: boolean }
  ) => {
    if (updatingRecId === recording.id) return;
    setRecAccessError(null);
    if (patch.pin && (patch.pin.length < 4 || patch.pin.length > 16)) {
      setRecAccessError('PIN rekaman harus terdiri dari 4 hingga 16 karakter.');
      return;
    }
    setUpdatingRecId(recording.id);
    try {
      const res = await authFetch(`/api/room/recordings/${encodeURIComponent(recording.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as { recording?: RoomRecording; error?: string };
      if (!res.ok || !data.recording) {
        setRecAccessError(data.error || 'Gagal memperbarui pengaturan akses rekaman.');
        return;
      }
      setRoomRecordings((prev) =>
        prev.map((item) => (item.id === recording.id ? data.recording! : item))
      );
      setRecPinDraft('');
      setEditingRecAccessId(null);
    } finally {
      setUpdatingRecId(null);
    }
  };

  const executePendingConfirm = async () => {
    if (!pendingConfirm || confirmBusy) return;
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      let result: { ok: boolean; error?: string } = { ok: false, error: 'Aksi tidak dikenali.' };
      switch (pendingConfirm.kind) {
        case 'deactivate_link':
          result = await handleToggleActive(pendingConfirm.link);
          break;
        case 'revoke_link':
          result = await handleDelete(pendingConfirm.link);
          break;
        case 'rotate_link':
          result = await handleRotateSlug(pendingConfirm.link);
          break;
        case 'revoke_key':
          result = await handleManageKeysAction(pendingConfirm.link.id, {
            action: 'revoke_key',
            key: pendingConfirm.keyItem.key,
          });
          break;
        case 'delete_key':
          result = await handleManageKeysAction(pendingConfirm.link.id, {
            action: 'delete_key',
            key: pendingConfirm.keyItem.key,
          });
          break;
        case 'delete_recording':
          result = await handleDeleteRecording(pendingConfirm.recording);
          break;
      }

      if (result.ok) {
        setPendingConfirm(null);
      } else {
        setConfirmError(result.error || 'Gagal menjalankan tindakan.');
      }
    } finally {
      setConfirmBusy(false);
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
              untuk membuat tautan ber-slug acak 8 karakter <em>case-sensitive</em> maupun slug kustom pada{' '}
              <span className="font-mono text-xs">talk.vz.gay</span>,{' '}
              <span className="font-mono text-xs">room.vz.gay</span>, dan{' '}
              <span className="font-mono text-xs">cast.vz.gay</span>, mencabut &amp; merotasi tautan (<em>tombstone</em>
              ), serta membuat kunci undangan sekali-pakai (<code className="font-mono text-xs">?key=</code>).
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
                Disembunyikan dari direktori &amp; mesin pencari. Slug bawaan menggunakan kode acak 8 karakter{' '}
                <em>case-sensitive</em> agar tidak mudah ditebak.
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Lock className="w-4 h-4 text-amber-500" />
                <span>Pribadi &amp; Kunci Undangan (?key=)</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Kunci dengan PIN tamu, Ruang Tunggu Host, Allowlist Email SSO, atau Kunci Tautan Undangan Sekali-Pakai (
                <code className="font-mono text-[11px]">?key=</code>).
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const titleSlugSuggestion = buildSlugSuggestionFromTitle(form.title);
  const isUsingCustomSlug = Boolean(form.slug.trim());
  const previewSlug = isUsingCustomSlug ? normalizeRoomCode(form.slug) : defaultRandomSlug;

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
            Buat tautan ber-slug acak 8 karakter <em>case-sensitive</em> (
            <code className="font-mono text-xs">A-Z</code>, <code className="font-mono text-xs">a-z</code>,{' '}
            <code className="font-mono text-xs">0-9</code>), cabut &amp; ganti tautan baru (<em>tombstone</em>{' '}
            anti-reuse), serta kelola kunci undangan sekali-pakai (<code className="font-mono text-xs">?key=</code>).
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

      {/* Tombstone Slug Rotation Feedback Banner */}
      {rotationNotice && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Tautan Lama Dicabut Permanen (Tombstone) &amp; Tautan Baru Siap Dipakai</span>
            </p>
            <p className="text-xs text-emerald-700 dark:text-emerald-200/90 leading-relaxed">
              Kode lama <code className="font-mono line-through opacity-75">{rotationNotice.previousSlug}</code> telah
              dikunci sebagai <em>tombstone</em> (0% peluang dipakai pengguna lain, namun tetap dapat Anda pulihkan di
              tab <strong>Riwayat Slug Saya</strong>). Tautan aktif untuk <strong>{rotationNotice.title}</strong> kini
              berpindah ke{' '}
              <code className="font-mono font-semibold">
                {buildCanonicalShareUrl(rotationNotice.service, rotationNotice.newSlug)}
              </code>
              .
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(buildCanonicalShareUrl(rotationNotice.service, rotationNotice.newSlug))
                  .catch(() => {});
                setCopiedId(rotationNotice.linkId);
                window.setTimeout(() => setCopiedId(null), 2000);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Salin URL Baru</span>
            </button>
            <button
              type="button"
              onClick={() => setRotationNotice(null)}
              aria-label="Tutup pemberitahuan"
              className="p-1.5 rounded-lg text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Owner Slug Reclaim Feedback Banner */}
      {reclaimNotice && (
        <div className="rounded-xl border border-blue-200 dark:border-blue-500/30 bg-blue-50/80 dark:bg-blue-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-semibold text-blue-800 dark:text-blue-300 flex items-center gap-1.5">
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>Slug Milik Anda Berhasil Dipulihkan &amp; Aktif Kembali</span>
            </p>
            <p className="text-xs text-blue-700 dark:text-blue-200/90 leading-relaxed">
              Slug <code className="font-mono font-semibold">{reclaimNotice.slug}</code> pada{' '}
              <strong>{reclaimNotice.title}</strong> telah diaktifkan kembali khusus untuk akun terverifikasi Anda (
              <code className="font-mono">
                {buildCanonicalShareUrl(reclaimNotice.service, reclaimNotice.slug)}
              </code>
              ).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setReclaimNotice(null)}
            aria-label="Tutup pemberitahuan pemulihan"
            className="p-1.5 rounded-lg text-blue-700 dark:text-blue-300 hover:bg-blue-500/20 self-end sm:self-auto cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Segmented Section Switcher: Tautan Aktif vs Riwayat Slug Saya vs Rekaman Rapat (7 Hari) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#232732] pb-3">
        <div className="inline-flex flex-wrap items-center p-1 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-100/80 dark:bg-[#0D1017]">
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'active'
                ? 'bg-white dark:bg-[#191E2A] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Link2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>Tautan Aktif</span>
            <span className="font-mono text-[11px] px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-[#262B38] text-slate-700 dark:text-slate-300 tabular-nums">
              {links.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'history'
                ? 'bg-white dark:bg-[#191E2A] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5 text-amber-500" />
            <span>Riwayat Slug Saya (Recycle Bin)</span>
            <span className="font-mono text-[11px] px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-[#262B38] text-slate-700 dark:text-slate-300 tabular-nums">
              {revokedLinks.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('recordings')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'recordings'
                ? 'bg-white dark:bg-[#191E2A] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5 text-rose-500" />
            <span>Rekaman Rapat (7 Hari)</span>
            <span className="font-mono text-[11px] px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-[#262B38] text-slate-700 dark:text-slate-300 tabular-nums">
              {roomRecordings.length}
            </span>
          </button>
          <button
            type="button"
            data-testid="dashboard-tab-talk-ids"
            onClick={() => setActiveTab('talk_ids')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'talk_ids'
                ? 'bg-white dark:bg-[#191E2A] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Hash className="w-3.5 h-3.5 text-emerald-500" />
            <span>VZ Talk ID (Maks. 5)</span>
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          {activeTab === 'active'
            ? 'Semua slug yang dicabut tetap dikunci dari pengguna lain dan dapat Anda pulihkan kapan saja.'
            : activeTab === 'history'
              ? 'Slug bekas milik Anda menampilkan 404 netral ke pengunjung & diblokir untuk orang lain, namun bisa Anda pakai ulang.'
              : activeTab === 'talk_ids'
                ? 'Kelola hingga 5 VZ Talk ID aktif (BlackBerry PIN / Nomor Zangi) untuk panggilan 1:1 dan Allowlist VZ Room tanpa mengekspos email SSO.'
                : 'Rekaman VZ Room disimpan sementara maksimal 7 hari untuk diunduh ke perangkat atau dicadangkan ke Google Drive, OneDrive, maupun Yandex Disk.'}
        </p>
      </div>

      {/* Filters Toolbar (shown on Active & History tabs) */}
      {activeTab !== 'recordings' && activeTab !== 'talk_ids' && (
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
          {activeTab === 'active' && (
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
          )}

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
      )}

      {/* Managed Links List OR Tombstone Slug History OR 7-Day Temporary Room Recordings OR VZ Talk ID Manager */}
      {activeTab === 'talk_ids' ? (
        <TalkIdManagerPanel />
      ) : loadingLinks ? (
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-12 text-center">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600 mx-auto mb-2" />
          <p className="text-xs text-slate-500 dark:text-slate-400">Memuat data dashboard Anda...</p>
        </div>
      ) : activeTab === 'recordings' ? (
        roomRecordings.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] p-12 text-center space-y-3">
            <HardDrive className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="space-y-1 max-w-md mx-auto">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Belum ada rekaman VZ Room yang tersimpan
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Rekaman VZ Room bersifat opt-in dan hanya disimpan sementara selama 7 hari. Aktifkan perekaman saat
                Anda menjadi Host di VZ Room, lalu unduh berkasnya ke perangkat atau cadangkan ke Google Drive,
                OneDrive, maupun Yandex Disk sebelum masa simpan berakhir.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {roomRecordings.map((rec) => {
              const isSharedUnlisted = rec.visibility === 'unlisted';
              const shareUrl = rec.shareUrl || buildCanonicalRecordingShareUrl(rec.id);
              const isEditingPin = editingRecAccessId === rec.id;
              return (
                <div
                  key={rec.id}
                  data-testid={`dashboard-recording-item-${rec.id}`}
                  className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-4 sm:p-5 space-y-3"
                >
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-start gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-lg border border-rose-500/30 bg-rose-500/10 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                        <Video className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-white truncate">
                            {rec.title}
                          </h3>
                          <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 tabular-nums">
                            {rec.remainingLabel || 'Maks 7 hari'}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                              isSharedUnlisted
                                ? 'border-indigo-500/35 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                                : 'border-slate-300 dark:border-[#2A3040] bg-slate-100 dark:bg-[#191E2A] text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {isSharedUnlisted ? (
                              <>
                                <EyeOff className="w-3 h-3" />
                                <span>Dibagikan · noindex, nofollow{rec.hasPin ? ' · PIN Aktif' : ''}</span>
                              </>
                            ) : (
                              <>
                                <Lock className="w-3 h-3" />
                                <span>Pribadi (Hanya Pemilik)</span>
                              </>
                            )}
                          </span>
                        </div>
                        <p className="font-mono text-xs text-blue-600 dark:text-blue-400 truncate">
                          {isSharedUnlisted ? shareUrl : `room.vz.gay/r/${rec.roomSlug} (Tautan Rekaman Pribadi)`}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          <span>{formatDurationClock(rec.durationSec)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{Math.max(0.01, rec.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-sans">
                            Otomatis 404 setelah {new Date(rec.expiresAt).toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isSharedUnlisted && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(shareUrl).catch(() => {});
                              setCopiedRecShareId(rec.id);
                              setTimeout(() => setCopiedRecShareId(null), 2000);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
                          >
                            {copiedRecShareId === rec.id ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedRecShareId === rec.id ? 'Disalin' : 'Salin Tautan 7 Hari'}</span>
                          </button>
                          <a
                            href={buildLocalRecordingSharePath(rec.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-400/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 text-xs font-medium whitespace-nowrap"
                          >
                            <span>Buka Pemutar</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </>
                      )}

                      <button
                        type="button"
                        disabled={updatingRecId === rec.id}
                        onClick={() =>
                          void handleUpdateRecordingAccess(rec, {
                            visibility: isSharedUnlisted ? 'private' : 'unlisted',
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer"
                      >
                        {updatingRecId === rec.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isSharedUnlisted ? (
                          <Lock className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                        <span>{isSharedUnlisted ? 'Ubah ke Pribadi' : 'Bagikan (noindex)'}</span>
                      </button>

                      {isSharedUnlisted && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRecAccessId(isEditingPin ? null : rec.id);
                            setRecPinDraft('');
                            setRecAccessError(null);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>{rec.hasPin ? 'Ubah / Hapus PIN' : 'Pasang PIN'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={downloadingRecId === rec.id}
                        onClick={() => void handleDownloadRecording(rec)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
                      >
                        {downloadingRecId === rec.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>Unduh</span>
                      </button>

                      <a
                        href="https://drive.google.com/drive/my-drive"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap"
                      >
                        <span>Google Drive</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>

                      <a
                        href="https://onedrive.live.com/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap"
                      >
                        <span>OneDrive</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>

                      <a
                        href="https://disk.yandex.com/"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap"
                      >
                        <span>Yandex Disk</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>

                      <button
                        type="button"
                        onClick={() => requestConfirm({ kind: 'delete_recording', recording: rec })}
                        aria-label={`Hapus rekaman ${rec.title}`}
                        title="Hapus rekaman sekarang"
                        className="p-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isEditingPin && (
                    <div className="pt-3 border-t border-slate-200 dark:border-[#232732] flex flex-wrap items-center gap-2">
                      <input
                        type="password"
                        value={recPinDraft}
                        onChange={(e) => setRecPinDraft(e.target.value)}
                        placeholder="PIN baru (4-16 karakter)..."
                        aria-label="PIN baru untuk tautan rekaman 7 hari"
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-slate-50 dark:bg-[#0D1017] text-xs font-mono text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={updatingRecId === rec.id || !recPinDraft.trim()}
                        onClick={() =>
                          void handleUpdateRecordingAccess(rec, {
                            visibility: 'unlisted',
                            pin: recPinDraft.trim(),
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium cursor-pointer"
                      >
                        Simpan PIN
                      </button>
                      {rec.hasPin && (
                        <button
                          type="button"
                          disabled={updatingRecId === rec.id}
                          onClick={() =>
                            void handleUpdateRecordingAccess(rec, {
                              visibility: 'unlisted',
                              clearPin: true,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
                        >
                          Hapus PIN
                        </button>
                      )}
                      {recAccessError && (
                        <span className="text-xs text-rose-600 dark:text-rose-400">{recAccessError}</span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : activeTab === 'history' ? (
        filteredRevokedLinks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] p-12 text-center space-y-3">
            <History className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="space-y-1 max-w-md mx-auto">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Belum ada riwayat slug yang dicabut atau diganti
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Setiap slug yang Anda cabut atau rotasi akan tersimpan di sini sebagai <em>tombstone</em> agar tidak
                bisa dipakai pengguna lain, namun tetap bisa Anda pulihkan atau pakai ulang kapan saja.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredRevokedLinks.map((tombstone) => {
              const canonicalUrl = buildCanonicalShareUrl(tombstone.service, tombstone.slug);
              const ServiceIcon =
                tombstone.service === 'talk' ? PhoneCall : tombstone.service === 'room' ? Video : Radio;
              const canReclaim = tombstone.canReclaim !== false;
              const reasonLabel =
                tombstone.revocationReason === 'admin_takedown'
                  ? 'Dicabut Moderasi Admin (Terkunci Permanen)'
                  : tombstone.revocationReason === 'anonymous_locked'
                    ? 'Tautan Anonim (Terkunci Permanen)'
                    : tombstone.revocationReason === 'owner_rotated'
                      ? 'Diganti Tautan Baru (Rotasi Slug)'
                      : 'Dicabut Pemilik (Recycle Bin)';

              return (
                <div
                  key={tombstone.id}
                  className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center text-amber-500 shrink-0">
                      <ServiceIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                          {tombstone.slug}
                        </span>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                            canReclaim
                              ? 'border-blue-500/30 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {canReclaim
                            ? 'Diblokir bagi Pengguna Lain · Bisa Anda Pakai Ulang'
                            : 'Terkunci Permanen bagi Semua Orang'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                        Judul sebelumnya: <span className="font-medium">{tombstone.title}</span>
                      </p>
                      <p className="font-mono text-[11px] text-slate-400 line-through truncate">{canonicalUrl}</p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>{reasonLabel}</span>
                        {tombstone.revokedAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Dicabut {new Date(tombstone.revokedAt).toLocaleString('id-ID')}</span>
                          </>
                        )}
                        {tombstone.replacedBySlug && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              Digantikan oleh <code className="font-mono">{tombstone.replacedBySlug}</code>
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canReclaim ? (
                      <>
                        <button
                          type="button"
                          disabled={reclaimingId === tombstone.id}
                          onClick={() => void handleReclaimTombstone(tombstone)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap cursor-pointer"
                        >
                          {reclaimingId === tombstone.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" />
                          )}
                          <span>Pulihkan Tautan</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openCreateModal(tombstone.service, tombstone.slug)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Pakai di Tautan Baru</span>
                        </button>
                      </>
                    ) : (
                      <span className="text-xs font-medium text-rose-600 dark:text-rose-400">
                        Tidak Dapat Dipulihkan
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : filteredLinks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] p-12 text-center space-y-3">
          <Link2 className="w-8 h-8 text-slate-400 mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">Belum ada tautan yang cocok</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Buat tautan pertama Anda untuk VZ Talk, VZ Room, atau VZ Cast dengan slug acak 8 karakter{' '}
              <em>case-sensitive</em> yang aman dari tebakan URL.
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

            const activeKeyCount = (link.accessKeys || []).filter(
              (k) => !k.isRevoked && k.usedCount < k.maxUses
            ).length;
            const totalKeyCount = (link.accessKeys || []).length;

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
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          · Nonaktif
                        </span>
                      )}
                      {link.requireKey && (
                        <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                          · Wajib ?key=
                        </span>
                      )}
                      {link.service === 'room' && link.recordingEnabled && (
                        <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                          · Rekaman 7 Hari
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-xs text-blue-600 dark:text-blue-400 truncate">
                      {canonicalUrl}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>{accessSummary}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{link.visitCount} kunjungan</span>
                      {totalKeyCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {activeKeyCount}/{totalKeyCount} kunci ?key= aktif
                          </span>
                        </>
                      )}
                      {link.expiresAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Kedaluwarsa {new Date(link.expiresAt).toLocaleDateString('id-ID')}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopy(link)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600/20 text-xs font-medium whitespace-nowrap cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Buka</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setKeysModalLinkId(link.id)}
                    title="Kelola Kunci Tautan Undangan Sekali-Pakai / Berkuota (?key=)"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-blue-500" />
                    <span className="tabular-nums">
                      Kunci ?key={totalKeyCount > 0 ? ` (${activeKeyCount})` : ''}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={rotatingId === link.id}
                    onClick={() => requestConfirm({ kind: 'rotate_link', link })}
                    title="Cabut slug lama (tombstone 0% reuse) & buat tautan acak 8 karakter baru"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${rotatingId === link.id ? 'animate-spin' : ''}`} />
                    <span>Ganti Tautan Baru</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditModal(link)}
                    aria-label={`Ubah tautan ${link.title}`}
                    title="Ubah pengaturan tautan"
                    className="p-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (link.isActive) {
                        requestConfirm({ kind: 'deactivate_link', link });
                      } else {
                        void handleToggleActive(link);
                      }
                    }}
                    aria-label={link.isActive ? 'Nonaktifkan tautan' : 'Aktifkan tautan'}
                    title={link.isActive ? 'Nonaktifkan sementara' : 'Aktifkan kembali'}
                    className={`p-2 rounded-lg border transition-colors cursor-pointer ${
                      link.isActive
                        ? 'border-slate-200 dark:border-[#262B38] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
                        : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => requestConfirm({ kind: 'revoke_link', link })}
                    aria-label={`Cabut permanen tautan ${link.title}`}
                    title="Cabut permanen (Tombstone Revoke — slug dikunci selamanya)"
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

            <form onSubmit={handleSave} className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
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

              {/* Title */}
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
                  placeholder="Contoh: Ngoding bareng"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {/* Custom Slug (Optional) + Clickable Blue Suggestion Chip + Owner Reclaim Chips + Random 8-Char Case-Sensitive Preview */}
              {!form.id ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Slug Kustom (opsional — kosongkan untuk kode acak 8 karakter)
                    </label>
                    {!isUsingCustomSlug && (
                      <button
                        type="button"
                        onClick={() => setDefaultRandomSlug(generateRandomSlug(8))}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Acak Ulang ({defaultRandomSlug})</span>
                      </button>
                    )}
                  </div>

                  <input
                    type="text"
                    value={form.slug}
                    onChange={(e) => setForm((prev) => ({ ...prev, slug: e.target.value }))}
                    placeholder={`Kosongkan untuk kode acak: ${defaultRandomSlug}`}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />

                  {/* Clickable Blue Suggestion Chip from Title (spaces -> hyphens) */}
                  {titleSlugSuggestion.length >= 3 && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Saran slug dari judul:
                      </span>
                      <button
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, slug: titleSlugSuggestion }))}
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 text-blue-600 dark:text-blue-400 font-mono text-xs font-medium transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>{titleSlugSuggestion}</span>
                      </button>
                      {isUsingCustomSlug && (
                        <button
                          type="button"
                          onClick={() => setForm((prev) => ({ ...prev, slug: '' }))}
                          className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
                        >
                          Reset ke kode acak ({defaultRandomSlug})
                        </button>
                      )}
                    </div>
                  )}

                  {/* Reclaimable Owner Tombstone Slugs Quick Chips */}
                  {reclaimableServiceSlugs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Pakai ulang slug lama Anda:
                      </span>
                      {reclaimableServiceSlugs.slice(0, 5).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setForm((prev) => ({ ...prev, slug: item.slug }))}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 text-blue-600 dark:text-blue-400 font-mono text-xs font-medium transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{item.slug}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <p className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    Pratinjau ({isUsingCustomSlug ? 'Slug Kustom' : 'Acak 8 Karakter Case-Sensitive'}):{' '}
                    <span className="text-blue-600 dark:text-blue-400 font-semibold">
                      {buildCanonicalShareUrl(form.service, previewSlug)}
                    </span>
                  </p>

                  {/* Explicit Security Explanation per User Feedback */}
                  <div className="rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-2.5 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed flex items-start gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-slate-900 dark:text-white">Tips Privasi &amp; Keamanan:</strong>{' '}
                      Menggunakan slug acak 8 karakter <em>case-sensitive</em> (kombinasi huruf besar, huruf kecil, dan
                      angka seperti <code className="font-mono">{defaultRandomSlug}</code>) jauh lebih aman dari
                      percobaan tebak tautan (<em>enumeration</em>) daripada slug kustom—kecuali slug kustom yang Anda
                      buat tidak bersifat umum dan tidak mudah ditebak.
                    </span>
                  </div>
                </div>
              ) : (
                /* In Edit Mode: Allow changing/reclaiming custom slug OR one-click Rotate Slug (Tombstone Revoke) */
                <div className="rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-slate-900 dark:text-white">
                      Slug Tautan (Bisa Diubah atau Pakai Ulang Slug Lama Anda)
                    </label>
                    <button
                      type="button"
                      disabled={rotatingId === form.id}
                      onClick={() => {
                        const target = links.find((l) => l.id === form.id);
                        if (target) requestConfirm({ kind: 'rotate_link', link: target });
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${rotatingId === form.id ? 'animate-spin' : ''}`} />
                      <span>Cabut &amp; Acak 8 Karakter Baru</span>
                    </button>
                  </div>

                  <input
                    type="text"
                    required
                    minLength={3}
                    value={form.slug}
                    onChange={(e) => setForm((prev) => ({ ...prev, slug: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />

                  {reclaimableServiceSlugs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Pakai ulang slug lama Anda:
                      </span>
                      {reclaimableServiceSlugs.slice(0, 5).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setForm((prev) => ({ ...prev, slug: item.slug }))}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600/15 hover:bg-blue-600/25 border border-blue-500/35 text-blue-600 dark:text-blue-400 font-mono text-xs font-medium transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>{item.slug}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <p className="font-mono text-[11px] text-blue-600 dark:text-blue-400 break-all">
                    {buildCanonicalShareUrl(form.service, normalizeRoomCode(form.slug) || form.slug)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Jika Anda mengganti slug, slug sebelumnya otomatis disimpan sebagai <em>tombstone</em> (diblokir
                    untuk pengguna lain, namun tetap bisa Anda pakai ulang lewat riwayat slug akun Anda).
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
                    VZ Talk 1:1 bersifat personal sehingga tidak diindeks ke direktori publik dan selalu mewajibkan
                    login akun vz.gay.
                  </p>
                )}
              </div>

              {/* Require Personal Key (?key=) Toggle */}
              <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-3.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.requireKey}
                  onChange={(e) => setForm((prev) => ({ ...prev, requireKey: e.target.checked }))}
                  className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>
                  <strong className="block text-slate-900 dark:text-white">
                    Wajibkan Kunci Tautan Undangan (?key=...)
                  </strong>
                  Peserta hanya dapat masuk jika membuka tautan yang dilengkapi parameter{' '}
                  <code className="font-mono">?key=pk_...</code> yang masih memiliki sisa kuota pakai (seperti tautan
                  personal VZ Forms &amp; VZ Menfess).
                </span>
              </label>

              {/* Opt-In 7-Day Room Recording + Room E2EE + Export Policy Controls (VZ Room only) */}
              {form.service === 'room' && (
                <div className="space-y-3">
                  <label className="flex items-start gap-2.5 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/10 p-3.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.recordingEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, recordingEnabled: e.target.checked }))}
                      className="mt-0.5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                    />
                    <span>
                      <strong className="block text-rose-800 dark:text-rose-200">
                        Aktifkan Rekaman Rapat (Opt-In · Simpan Sementara 7 Hari)
                      </strong>
                      Menampilkan pemberitahuan <em>&ldquo;Rapat ini sedang direkam oleh penyelenggara&rdquo;</em> pada
                      halaman sebelum masuk (PIN / tautan), Ruang Tunggu, dan seluruh peserta aktif.
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 p-3.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.e2eeEnabled}
                      onChange={(e) => setForm((prev) => ({ ...prev, e2eeEnabled: e.target.checked }))}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>
                      <strong className="block text-emerald-800 dark:text-emerald-200">
                        Aktifkan Mode E2EE Ruang (AES-256-GCM + Kode Keamanan 40 Digit)
                      </strong>
                      Mengenkripsi pesan obrolan dan berkas sementara sesi langsung di perangkat peserta.
                    </span>
                  </label>

                  <div className="space-y-1">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Aturan Ekspor Percakapan (.txt / .json / .csv / .zip)
                    </label>
                    <select
                      value={form.exportPolicy}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, exportPolicy: e.target.value as ChatExportPolicy }))
                      }
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs text-slate-900 dark:text-white cursor-pointer"
                    >
                      <option value="everyone">Semua Peserta Boleh Ekspor</option>
                      <option value="admins_only">Hanya Admin (Host, Moderator, Collaborator)</option>
                      <option value="host_only">Hanya Host</option>
                    </select>
                  </div>
                </div>
              )}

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
                        <strong className="block text-slate-900 dark:text-white">
                          Aktifkan Ruang Tunggu (Waiting Room)
                        </strong>
                        Tamu menunggu persetujuan Host atau Moderator sebelum masuk ke ruang rapat.
                      </span>
                    </label>
                  )}

                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                      <span>Allowlist Email SSO &amp;/atau VZ Talk ID (pisahkan koma/baris baru)</span>
                    </label>
                    <textarea
                      rows={2}
                      value={form.allowedEmailsText}
                      onChange={(e) => setForm((prev) => ({ ...prev, allowedEmailsText: e.target.value }))}
                      placeholder="nama@vz.gay, VZ-8A4F-9C2E, 748-291-6034"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Anda dapat mengundang anggota memakai alamat Email SSO maupun salah satu <strong>VZ Talk ID</strong> aktif milik mereka (misal ID khusus Publik VZ Room) agar email pribadi tidak perlu dibagikan.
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

      {/* Modal: One-Time / Quota-Limited Personal Access Keys (?key=pk_...) */}
      {activeKeysModalLink && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Kunci Undangan ?key= untuk ${activeKeysModalLink.title}`}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto"
        >
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] shadow-2xl overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Kunci Tautan Undangan Sekali-Pakai / Berkuota (?key=)
                </h2>
                <p className="font-mono text-xs text-blue-600 dark:text-blue-400">
                  {buildCanonicalShareUrl(activeKeysModalLink.service, activeKeysModalLink.slug)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setKeysModalLinkId(null)}
                aria-label="Tutup modal kunci undangan"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Buat tautan undangan unik dengan parameter ringkas{' '}
                <code className="font-mono text-slate-900 dark:text-white">?key=pk_...</code> (seperti pada{' '}
                <strong>VZ Forms</strong> &amp; <strong>VZ Menfess</strong>). Anda dapat mengatur kuota pemakaian{' '}
                <strong>1 kali pakai</strong> maupun batas tertentu per kunci; kunci otomatis hangus begitu kuota
                terpenuhi.
              </p>

              {/* Toggle: Require ?key= to enter */}
              <label className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-3.5 text-xs cursor-pointer">
                <div className="space-y-0.5">
                  <span className="font-semibold text-slate-900 dark:text-white block">
                    Wajibkan Kunci Undangan (?key=) untuk Masuk ke Ruangan
                  </span>
                  <span className="text-slate-500 dark:text-slate-400 block">
                    Jika diaktifkan, peserta yang hanya membuka URL utama tanpa <code className="font-mono">?key=</code>{' '}
                    aktif akan ditolak.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(activeKeysModalLink.requireKey)}
                  onChange={(e) =>
                    void handleManageKeysAction(activeKeysModalLink.id, {
                      action: 'toggle_require',
                      requireKey: e.target.checked,
                    })
                  }
                  className="mt-1 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
              </label>

              {/* Key Generator Controls */}
              <div className="grid sm:grid-cols-12 gap-2.5 items-end rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-3.5">
                <div className="sm:col-span-3 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Jumlah Kunci
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={keyGenCount}
                    onChange={(e) => setKeyGenCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs font-mono tabular-nums text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-3 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Kuota Pakai / Kunci
                  </label>
                  <select
                    value={keyMaxUses}
                    onChange={(e) => setKeyMaxUses(Number(e.target.value) || 1)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs font-medium text-slate-900 dark:text-white"
                  >
                    <option value={1}>1x (Sekali Pakai)</option>
                    <option value={2}>2x Pakai</option>
                    <option value={3}>3x Pakai</option>
                    <option value={5}>5x Pakai</option>
                    <option value={10}>10x Pakai</option>
                    <option value={25}>25x Pakai</option>
                    <option value={100}>100x Pakai</option>
                  </select>
                </div>

                <div className="sm:col-span-3 space-y-1">
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Label Awalan
                  </label>
                  <input
                    type="text"
                    value={keyLabelPrefix}
                    onChange={(e) => setKeyLabelPrefix(e.target.value)}
                    placeholder="Undangan"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-3">
                  <button
                    type="button"
                    disabled={keysSaving}
                    onClick={() =>
                      void handleManageKeysAction(activeKeysModalLink.id, {
                        action: 'generate',
                        count: keyGenCount,
                        maxUses: keyMaxUses,
                        labelPrefix: keyLabelPrefix,
                        requireKey: true,
                      })
                    }
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
                  >
                    {keysSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>Buat Kunci</span>
                  </button>
                </div>
              </div>

              {/* Keys Table */}
              {(activeKeysModalLink.accessKeys || []).length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-[#2A3040] p-8 text-center space-y-1">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Belum ada kunci tautan undangan (?key=)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Tekan tombol Buat Kunci di atas untuk menerbitkan tautan undangan sekali-pakai atau berkuota.
                  </p>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-[#262B38] overflow-hidden">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-[#0D1017] border-b border-slate-200 dark:border-[#262B38] text-slate-500 dark:text-slate-400">
                        <th className="text-left px-3 py-2 font-medium">Label</th>
                        <th className="text-left px-3 py-2 font-medium">Parameter ?key=</th>
                        <th className="text-left px-3 py-2 font-medium">Kuota</th>
                        <th className="text-left px-3 py-2 font-medium">Status</th>
                        <th className="text-right px-3 py-2 font-medium">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-[#232732]">
                      {(activeKeysModalLink.accessKeys || []).map((item) => {
                        const isExhausted = item.usedCount >= item.maxUses;
                        const statusText = item.isRevoked
                          ? 'Dicabut'
                          : isExhausted
                            ? 'Hangus (Terpakai)'
                            : item.maxUses === 1
                              ? 'Aktif (1x Pakai)'
                              : 'Aktif';
                        const statusColor =
                          item.isRevoked || isExhausted
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400';

                        return (
                          <tr key={item.key}>
                            <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-white">
                              {item.label}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-[11px] text-blue-600 dark:text-blue-400">
                              ?key={item.key}
                            </td>
                            <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {item.usedCount} / {item.maxUses}
                            </td>
                            <td className={`px-3 py-2.5 font-medium ${statusColor}`}>{statusText}</td>
                            <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                disabled={item.isRevoked || isExhausted}
                                onClick={() => handleCopyKeyUrl(activeKeysModalLink, item.key)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-[#2A3040] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] disabled:opacity-40 cursor-pointer"
                              >
                                {copiedKeyToken === item.key ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-500" />
                                    <span>Tersalin</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Salin URL</span>
                                  </>
                                )}
                              </button>
                              {!item.isRevoked && !isExhausted && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    requestConfirm({
                                      kind: 'revoke_key',
                                      link: activeKeysModalLink,
                                      keyItem: item,
                                    })
                                  }
                                  className="px-2 py-1 rounded-md text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
                                >
                                  Cabut
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  requestConfirm({
                                    kind: 'delete_key',
                                    link: activeKeysModalLink,
                                    keyItem: item,
                                  })
                                }
                                aria-label={`Hapus kunci ${item.key}`}
                                className="px-1.5 py-1 rounded-md text-[11px] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              >
                                Hapus
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Unified Confirmation Pop-Up Modal for all sensitive actions */}
      {pendingConfirm && (() => {
        if (pendingConfirm.kind === 'deactivate_link') {
          return (
            <ConfirmActionModal
              open
              tone="warning"
              title="Nonaktifkan Tautan Sementara?"
              description="Pengunjung yang membuka tautan ini akan diblokir sementara hingga Anda mengaktifkannya kembali."
              consequenceNote="Slug, pengaturan PIN/Allowlist, dan daftar kunci undangan ?key= Anda tetap tersimpan aman dan tidak dihapus."
              targetTitle={pendingConfirm.link.title}
              targetCode={buildCanonicalShareUrl(pendingConfirm.link.service, pendingConfirm.link.slug)}
              confirmLabel="Ya, Nonaktifkan"
              busy={confirmBusy}
              error={confirmError}
              onConfirm={executePendingConfirm}
              onCancel={() => {
                if (!confirmBusy) setPendingConfirm(null);
              }}
            />
          );
        }
        if (pendingConfirm.kind === 'revoke_link') {
          return (
            <ConfirmActionModal
              open
              tone="danger"
              title="Cabut Permanen Tautan Ini?"
              description="Tautan akan segera berhenti berfungsi dan menampilkan halaman 404 netral kepada setiap pengunjung."
              consequenceNote="Slug lama dikunci permanen sebagai tombstone (tidak dapat dipakai pengguna lain), namun tetap dapat Anda pulihkan kapan saja melalui tab Riwayat Slug Saya."
              targetTitle={pendingConfirm.link.title}
              targetCode={buildCanonicalShareUrl(pendingConfirm.link.service, pendingConfirm.link.slug)}
              confirmLabel="Ya, Cabut Permanen"
              busy={confirmBusy}
              error={confirmError}
              onConfirm={executePendingConfirm}
              onCancel={() => {
                if (!confirmBusy) setPendingConfirm(null);
              }}
            />
          );
        }
        if (pendingConfirm.kind === 'rotate_link') {
          return (
            <ConfirmActionModal
              open
              tone="warning"
              title="Ganti dengan Tautan Acak Baru?"
              description="URL lama akan langsung dicabut permanen (tombstone) sehingga undangan sebelumnya tidak lagi berlaku, lalu digantikan oleh slug acak 8 karakter baru."
              consequenceNote="Judul ruangan, kebijakan akses (PIN, Ruang Tunggu, Allowlist), dan kunci ?key= Anda tetap dipertahankan pada URL baru. Slug lama tetap dapat Anda pulihkan dari Riwayat Slug Saya."
              targetTitle={pendingConfirm.link.title}
              targetCode={buildCanonicalShareUrl(pendingConfirm.link.service, pendingConfirm.link.slug)}
              confirmLabel="Ya, Ganti Tautan Baru"
              busy={confirmBusy}
              error={confirmError}
              onConfirm={executePendingConfirm}
              onCancel={() => {
                if (!confirmBusy) setPendingConfirm(null);
              }}
            />
          );
        }
        if (pendingConfirm.kind === 'revoke_key') {
          return (
            <ConfirmActionModal
              open
              tone="warning"
              title="Cabut Kunci Undangan ?key= Ini?"
              description="Siapa pun yang memegang tautan dengan kunci undangan ini tidak akan bisa lagi masuk ke ruangan."
              consequenceNote="Riwayat kunci tetap tercatat dengan status Dicabut di daftar kunci tautan Anda."
              targetTitle={pendingConfirm.keyItem.label}
              targetCode={`?key=${pendingConfirm.keyItem.key}`}
              targetMeta={`Kuota terpakai: ${pendingConfirm.keyItem.usedCount} / ${pendingConfirm.keyItem.maxUses}`}
              confirmLabel="Ya, Cabut Kunci"
              busy={confirmBusy}
              error={confirmError}
              onConfirm={executePendingConfirm}
              onCancel={() => {
                if (!confirmBusy) setPendingConfirm(null);
              }}
            />
          );
        }
        if (pendingConfirm.kind === 'delete_recording') {
          return (
            <ConfirmActionModal
              open
              tone="danger"
              title="Hapus Permanen Rekaman Rapat Ini?"
              description="Berkas rekaman sementara akan segera dihapus dari penyimpanan media VZ Room sebelum masa retensi 7 hari berakhir."
              consequenceNote="Pastikan Anda sudah mengunduh atau mencadangkan berkas ini ke Google Drive, OneDrive, atau Yandex Disk sebelum menghapusnya."
              targetTitle={pendingConfirm.recording.title}
              targetCode={`room.vz.gay/r/${pendingConfirm.recording.roomSlug}`}
              targetMeta={`${(pendingConfirm.recording.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB · ${formatDurationClock(pendingConfirm.recording.durationSec)}`}
              confirmLabel="Ya, Hapus Rekaman"
              busy={confirmBusy}
              error={confirmError}
              onConfirm={executePendingConfirm}
              onCancel={() => {
                if (!confirmBusy) setPendingConfirm(null);
              }}
            />
          );
        }
        return (
          <ConfirmActionModal
            open
            tone="danger"
            title="Hapus Permanen Kunci Undangan ?key=?"
            description="Kunci undangan ini akan dihapus secara permanen dari daftar dan langsung tidak dapat digunakan lagi."
            consequenceNote="Tindakan ini tidak dapat dibatalkan. Anda dapat membuat kunci baru kapan saja jika masih dibutuhkan."
            targetTitle={pendingConfirm.keyItem.label}
            targetCode={`?key=${pendingConfirm.keyItem.key}`}
            targetMeta={`Kuota terpakai: ${pendingConfirm.keyItem.usedCount} / ${pendingConfirm.keyItem.maxUses}`}
            confirmLabel="Ya, Hapus Kunci"
            busy={confirmBusy}
            error={confirmError}
            onConfirm={executePendingConfirm}
            onCancel={() => {
              if (!confirmBusy) setPendingConfirm(null);
            }}
          />
        );
      })()}
    </div>
  );
}
