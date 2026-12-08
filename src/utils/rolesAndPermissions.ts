import type { CastRole, ChatExportPolicy, ChatMessage, RoomRole } from '../types/rtc';

export interface RoomPermissionSet {
  isAdmin: boolean;
  canAssignRoles: boolean;
  canChangeExportPolicy: boolean;
  canToggleRoomE2ee: boolean;
  canEndSessionForAll: boolean;
  canManageWaitingRoom: boolean;
  canModerateParticipants: boolean;
  canModerateChat: boolean;
  canDismissQa: boolean;
  canAnswerQa: boolean;
  canCreatePollQuiz: boolean;
  canRecordSession: boolean;
  canUseAdminChat: boolean;
  canPresentScreen: boolean;
  canManageObs: boolean;
}

export interface CastPermissionSet {
  isAdmin: boolean;
  canAssignRoles: boolean;
  canManageHandQueue: boolean;
  canModerateChat: boolean;
  canSpeakOnStage: boolean;
  canRecordLive: boolean;
  canPublishEpisode: boolean;
  canEndSpace: boolean;
  canManageObs: boolean;
}

export const ROOM_ROLE_META: Record<
  RoomRole,
  { label: string; shortLabel: string; summary: string }
> = {
  host: {
    label: 'Host',
    shortLabel: 'Host',
    summary: 'Kendali penuh ruang, peran, aturan ekspor, E2EE, dan pengakhiran sesi.',
  },
  moderator: {
    label: 'Moderator',
    shortLabel: 'Mod',
    summary: 'Mengelola Ruang Tunggu, peserta, moderasi obrolan, Q&A, dan obrolan Admin.',
  },
  collaborator: {
    label: 'Collaborator',
    shortLabel: 'Collab',
    summary: 'Presenter materi: berbagi layar, buat Polling & Kuis, jawab Q&A, rekam sesi, dan obrolan Admin.',
  },
  participant: {
    label: 'Peserta',
    shortLabel: 'Peserta',
    summary: 'Mengikuti sesi, kirim reaksi & obrolan, ikut Polling/Kuis, dan ajukan Q&A.',
  },
};

export const CAST_ROLE_META: Record<
  CastRole,
  { label: string; shortLabel: string; summary: string }
> = {
  host: {
    label: 'Host',
    shortLabel: 'Host',
    summary: 'Pemilik siaran dengan kendali penuh panggung, peran, rekaman, dan penerbitan.',
  },
  moderator: {
    label: 'Moderator',
    shortLabel: 'Mod',
    summary: 'Mengelola antrean angkat tangan, menaikkan/menurunkan pembicara, dan moderasi diskusi.',
  },
  collaborator: {
    label: 'Collaborator',
    shortLabel: 'Collab',
    summary: 'Penyiar pendamping di panggung yang dapat merekam siaran dan membantu materi episode.',
  },
  speaker: {
    label: 'Pembicara',
    shortLabel: 'Speaker',
    summary: 'Berbicara di panggung dengan mikrofon opt-in.',
  },
  listener: {
    label: 'Pendengar',
    shortLabel: 'Pendengar',
    summary: 'Menyimak siaran, mengirim tanggapan diskusi, dan mengangkat tangan untuk berbicara.',
  },
};

export const ROOM_REACTION_EMOJIS: ReadonlyArray<{ emoji: string; label: string }> = [
  { emoji: '👍', label: 'Setuju' },
  { emoji: '👏', label: 'Tepuk Tangan' },
  { emoji: '❤️', label: 'Suka' },
  { emoji: '😂', label: 'Tertawa' },
  { emoji: '😮', label: 'Terkejut' },
  { emoji: '🎉', label: 'Rayakan' },
  { emoji: '🔥', label: 'Keren' },
  { emoji: '🙌', label: 'Apresiasi' },
  { emoji: '💡', label: 'Ide Bagus' },
  { emoji: '✅', label: 'Selesai' },
  { emoji: '❓', label: 'Pertanyaan' },
  { emoji: '🚀', label: 'Meluncur' },
];

export function isRoomAdminRole(role: RoomRole): boolean {
  return role === 'host' || role === 'moderator' || role === 'collaborator';
}

export function isCastAdminRole(role: CastRole): boolean {
  return role === 'host' || role === 'moderator' || role === 'collaborator';
}

export function getRoomPermissions(role: RoomRole): RoomPermissionSet {
  const isHost = role === 'host';
  const isMod = role === 'moderator';
  const isCollab = role === 'collaborator';
  const isAdmin = isHost || isMod || isCollab;

  return {
    isAdmin,
    canAssignRoles: isHost,
    canChangeExportPolicy: isHost,
    canToggleRoomE2ee: isHost,
    canEndSessionForAll: isHost,
    canManageWaitingRoom: isHost || isMod,
    canModerateParticipants: isHost || isMod,
    canModerateChat: isHost || isMod,
    canDismissQa: isHost || isMod,
    canAnswerQa: isAdmin,
    canCreatePollQuiz: isHost || isCollab,
    canRecordSession: isHost || isCollab,
    canUseAdminChat: isAdmin,
    canPresentScreen: true,
    canManageObs: isHost || isCollab,
  };
}

export function getCastPermissions(role: CastRole): CastPermissionSet {
  const isHost = role === 'host';
  const isMod = role === 'moderator';
  const isCollab = role === 'collaborator';
  const isAdmin = isHost || isMod || isCollab;

  return {
    isAdmin,
    canAssignRoles: isHost,
    canManageHandQueue: isHost || isMod,
    canModerateChat: isHost || isMod,
    canSpeakOnStage: isHost || isCollab || role === 'speaker' || isMod,
    canRecordLive: isHost || isCollab,
    canPublishEpisode: isHost || isCollab,
    canEndSpace: isHost,
    canManageObs: isHost || isCollab,
  };
}

export function canUserExportChat(role: RoomRole, policy: ChatExportPolicy): boolean {
  if (policy === 'everyone') return true;
  if (policy === 'admins_only') return isRoomAdminRole(role);
  return role === 'host';
}

export function canUserSeeChatMessage(
  msg: Pick<ChatMessage, 'scope' | 'senderId' | 'targetId'>,
  viewerClientId: string,
  viewerRole: RoomRole
): boolean {
  const scope = msg.scope || 'everyone';
  if (scope === 'everyone') return true;
  if (scope === 'admins') {
    return isRoomAdminRole(viewerRole) || msg.senderId === viewerClientId;
  }
  // Direct Message (1:1 private)
  return msg.senderId === viewerClientId || msg.targetId === viewerClientId;
}

export function normalizeRoomRole(raw: unknown): RoomRole {
  if (raw === 'host' || raw === 'moderator' || raw === 'collaborator' || raw === 'participant') {
    return raw;
  }
  return 'participant';
}

export function normalizeCastRole(raw: unknown): CastRole {
  if (
    raw === 'host' ||
    raw === 'moderator' ||
    raw === 'collaborator' ||
    raw === 'speaker' ||
    raw === 'listener'
  ) {
    return raw;
  }
  return 'listener';
}
