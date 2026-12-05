export type ServiceType = 'talk' | 'room' | 'cast';
export type ServiceView = 'hub' | 'talk' | 'room' | 'cast' | 'dashboard' | 'guide' | 'changelog';
export type LinkVisibility = 'public' | 'unlisted' | 'private';

/**
 * Hybrid Access Modes combining Google Duo, Google Meet, Zoom, Microsoft Teams & Jitsi:
 * - open: Public or Unlisted (Talk still enforces Auth0 login for both sides per Duo rule)
 * - pin: Private link unlocked with PIN/Passcode (Guests allowed with Nickname on Room/Cast)
 * - waiting_room: Private link requiring Host admission in Waiting Room (Guests allowed with Nickname)
 * - sso_only: Private link requiring Auth0 SSO login (no PIN)
 * - allowlist: Private link requiring Auth0 SSO login + email listed in allowedEmails
 */
export type AccessMode = 'open' | 'pin' | 'waiting_room' | 'sso_only' | 'allowlist';

export type Language = 'id' | 'en';
export type ThemePreference = 'dark' | 'light' | 'system';

export interface VzAuthUser {
  sub: string;
  name: string;
  nickname?: string;
  email: string;
  email_verified?: boolean;
  picture?: string;
  avatarInitials: string;
}

export interface Auth0RuntimeConfig {
  domain: string;
  clientId: string;
  audience: string;
  talkDomain: string;
  roomDomain: string;
  castDomain: string;
  portalUrl: string;
}

/**
 * One-Time / Quota-Limited Link Access Key (modeled after VZ Forms ?key=pk_... & VZ Menfess private links).
 */
export interface LinkAccessKey {
  key: string;
  label: string;
  maxUses: number;
  usedCount: number;
  isRevoked: boolean;
  createdAt: string;
  lastUsedAt?: string | null;
}

export type RevocationReason =
  | 'owner_revoked'
  | 'owner_rotated'
  | 'admin_takedown'
  | 'anonymous_locked';

export interface ManagedLink {
  id: string;
  service: ServiceType;
  slug: string;
  title: string;
  description: string;
  visibility: LinkVisibility;
  accessMode: AccessMode;
  hasPin: boolean;
  waitingRoomEnabled: boolean;
  allowedEmails: string[];
  ownerSub: string;
  ownerName: string;
  ownerEmail: string;
  isActive: boolean;
  isRevoked?: boolean;
  revokedAt?: string | null;
  revocationReason?: RevocationReason | null;
  replacedBySlug?: string | null;
  canReclaim?: boolean;
  requireKey?: boolean;
  accessKeys?: LinkAccessKey[];
  recordingEnabled?: boolean;
  expiresAt: string | null;
  createdAt: string;
  visitCount: number;
}

export interface LinkPublicDescriptor {
  id: string;
  service: ServiceType;
  slug: string;
  title: string;
  description: string;
  visibility: LinkVisibility;
  accessMode: AccessMode;
  hasPin: boolean;
  waitingRoomEnabled: boolean;
  allowlistEnabled: boolean;
  ownerName: string;
  isActive: boolean;
  isRevoked?: boolean;
  requireKey?: boolean;
  recordingEnabled?: boolean;
  activeKeysCount?: number;
  isExpired: boolean;
  requiresAuth: boolean;
  guestAllowed: boolean;
}

export type RecordingCaptureMode = 'audio_only' | 'screen_video';
export type RecordingShareVisibility = 'private' | 'unlisted';

export interface RoomRecording {
  id: string;
  roomSlug: string;
  ownerSub: string;
  ownerName?: string;
  title: string;
  visibility?: RecordingShareVisibility;
  hasPin?: boolean;
  mimeType: string;
  fileSizeBytes: number;
  durationSec: number;
  downloadUrl: string;
  shareUrl?: string;
  createdAt: string;
  expiresAt: string;
  remainingLabel: string;
}

export interface SharedRecordingPublicDescriptor {
  id: string;
  roomSlug: string;
  ownerName: string;
  title: string;
  visibility: RecordingShareVisibility;
  hasPin: boolean;
  mimeType: string;
  fileSizeBytes: number;
  durationSec: number;
  createdAt: string;
  expiresAt: string;
  remainingLabel: string;
  isExpired: boolean;
  requiresPin: boolean;
  streamUrl?: string;
  downloadUrl?: string;
}

export interface WaitingGuest {
  clientId: string;
  name: string;
  email?: string;
  requestedAt: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
}

export type SimulcastLayer = '720p@30' | '480p@24' | '360p@15' | 'audio-only';

export interface RoomParticipant {
  id: string;
  name: string;
  role: 'host' | 'participant';
  isLocal?: boolean;
  isLiveSocket?: boolean;
  isGuest?: boolean;
  micOn: boolean;
  camOn: boolean;
  screenSharing?: boolean;
  handRaised?: boolean;
  isSpeaking?: boolean;
  audioLevel: number;
  accentColor: string;
  locationLabel?: string;
}

export interface PaginatedParticipant extends RoomParticipant {
  videoSubscribed: boolean;
  audioSubscribed: boolean;
  simulcastLayer: SimulcastLayer;
}

export interface CastSpeaker {
  id: string;
  name: string;
  role: 'host' | 'co-host' | 'speaker' | 'listener';
  micOn: boolean;
  isSpeaking: boolean;
  handRaised: boolean;
  accentColor: string;
  isLocal?: boolean;
}

export interface CastLiveSpace {
  id: string;
  slug: string;
  title: string;
  topic: string;
  hostName: string;
  ownerSub: string;
  visibility: LinkVisibility;
  accessMode: AccessMode;
  hasPin?: boolean;
  startedAt: string;
  isRecording: boolean;
  speakers: CastSpeaker[];
  listenersCount: number;
}

export interface CastEpisode {
  id: string;
  slug: string;
  title: string;
  showName: string;
  hostName: string;
  ownerSub: string;
  description: string;
  category: string;
  visibility: LinkVisibility;
  accessMode: AccessMode;
  hasPin?: boolean;
  publishedAt: string;
  durationSec: number;
  fileSizeMb: number;
  format: 'OPUS' | 'M4A' | 'MP3';
  coverUrl: string;
  audioUrl?: string | null;
  hasAudioFile?: boolean;
  plays: number;
  synthSeed: number;
}

export interface ReactionBurst {
  id: string;
  emoji: string;
  senderName: string;
  createdAt: number;
}
