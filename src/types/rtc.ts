export type ServiceType = 'talk' | 'room' | 'cast';
export type ServiceView = 'hub' | 'talk' | 'room' | 'cast' | 'dashboard' | 'guide' | 'changelog';
export type LinkVisibility = 'public' | 'unlisted' | 'private';

/**
 * Hybrid Access Modes combining Google Duo, Google Meet, Zoom, Microsoft Teams & Jitsi:
 * - open: Public or Unlisted (Talk still enforces Auth0 login for both sides per Duo rule)
 * - pin: Private link unlocked with PIN/Passcode (Guests allowed with Nickname on Room/Cast)
 * - waiting_room: Private link requiring Host/Moderator admission in Waiting Room (Guests allowed with Nickname)
 * - sso_only: Private link requiring Auth0 SSO login (no PIN)
 * - allowlist: Private link requiring Auth0 SSO login + email OR active VZ Talk ID listed in allowedEmails
 */
export type AccessMode = 'open' | 'pin' | 'waiting_room' | 'sso_only' | 'allowlist';

export type Language = 'id' | 'en';
export type ThemePreference = 'dark' | 'light' | 'system';

export type RoomRole = 'host' | 'moderator' | 'collaborator' | 'participant';
export type CastRole = 'host' | 'moderator' | 'collaborator' | 'speaker' | 'listener';

export type ChatScope = 'everyone' | 'admins' | 'dm';
export type ChatExportPolicy = 'host_only' | 'admins_only' | 'everyone';

export type TalkIdStyle = 'bb_pin' | 'zangi_number';

export interface VzAuthUser {
  sub: string;
  legacyAuth0Sub?: string | null;
  name: string;
  nickname?: string;
  preferredUsername?: string;
  email: string;
  vzMail?: string | null;
  email_verified?: boolean;
  picture?: string;
  avatarInitials: string;
}

export interface VzAuthRuntimeConfig {
  issuer: string;
  domain: string;
  clientId: string;
  audience: string;
  talkDomain: string;
  roomDomain: string;
  castDomain: string;
  portalUrl: string;
  myAccountUrl: string;
}

export type Auth0RuntimeConfig = VzAuthRuntimeConfig;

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
  expiresAt?: string | null;
  lastUsedAt?: string | null;
}

export type RevocationReason =
  | 'owner_revoked'
  | 'owner_rotated'
  | 'admin_takedown'
  | 'anonymous_locked';

export interface TalkIdRecord {
  id: string;
  talkCode: string;
  normalizedCode: string;
  style: TalkIdStyle;
  label: string;
  ownerSub: string;
  displayName: string;
  status: 'active' | 'revoked';
  revokedAt?: string | null;
  replacedByCode?: string | null;
  requireKey: boolean;
  accessKeys: LinkAccessKey[];
  createdAt: string;
}

export interface TalkIdPublicResolution {
  found: boolean;
  talkCode: string;
  style: TalkIdStyle;
  label: string;
  displayName: string;
  requireKey: boolean;
  isActive: boolean;
  isRevoked?: boolean;
  callRoomSlug: string;
}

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
  e2eeEnabled?: boolean;
  exportPolicy?: ChatExportPolicy;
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
  e2eeEnabled?: boolean;
  exportPolicy?: ChatExportPolicy;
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
  talkIdBadge?: string;
  requestedAt: string;
}

export interface ChatAttachment {
  id: string;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  downloadUrl: string;
  isImage: boolean;
  isMedia?: boolean;
  vzDeskAppName?: string;
  vzDeskSubdomain?: string;
  vzDeskCategory?: string;
  vzDeskShortcutUrl?: string;
  encrypted?: boolean;
  ivBase64?: string;
  uploadedBy: string;
  uploadedAt: string;
  scope: ChatScope;
  targetId?: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole?: RoomRole | CastRole;
  text: string;
  timestamp: string;
  scope?: ChatScope;
  targetId?: string;
  targetName?: string;
  attachment?: ChatAttachment;
  encrypted?: boolean;
  ciphertextBase64?: string;
  ivBase64?: string;
  deleted?: boolean;
}

export interface RoomPollOption {
  id: string;
  text: string;
}

export interface RoomPoll {
  id: string;
  mode: 'poll' | 'quiz';
  question: string;
  options: RoomPollOption[];
  correctOptionId?: string | null;
  allowMultiple: boolean;
  anonymous: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  status: 'open' | 'closed';
  votes: Record<string, string[]>;
}

export interface RoomQaItem {
  id: string;
  question: string;
  authorId: string;
  authorName: string;
  isAnonymous: boolean;
  createdAt: string;
  upvoterIds: string[];
  status: 'open' | 'answered' | 'dismissed';
  answerText?: string;
  answeredBy?: string;
}

export type SimulcastLayer = '720p@30' | '480p@24' | '360p@15' | 'audio-only';

export interface RoomParticipant {
  id: string;
  name: string;
  role: RoomRole;
  isLocal?: boolean;
  isLiveSocket?: boolean;
  isGuest?: boolean;
  talkIdBadge?: string;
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
  role: CastRole;
  micOn: boolean;
  isSpeaking: boolean;
  handRaised: boolean;
  accentColor: string;
  isLocal?: boolean;
}

export interface CastChannel {
  id: string;
  slug: string;
  name: string;
  creatorAlias: string;
  description: string;
  category: string;
  accentColor: string;
  visibility: 'public' | 'unlisted';
  ownerSub: string;
  createdAt: string;
  updatedAt?: string;
  isAutoGrouped?: boolean;
  episodeCount?: number;
  activeLiveCount?: number;
  totalPlays?: number;
}

export interface CastLiveSpace {
  id: string;
  slug: string;
  title: string;
  topic: string;
  hostName: string;
  ownerSub: string;
  channelId?: string | null;
  channelSlug?: string | null;
  channelName?: string | null;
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
  channelId?: string | null;
  channelSlug?: string | null;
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

export type ObsServiceScope = 'room' | 'cast';
export type ObsWidgetType = 'stage' | 'chat' | 'poll' | 'qa' | 'waveform';
export type ObsCapturePreset = '720p30' | '1080p60';

export interface ObsStageConfig {
  service: ObsServiceScope;
  slug: string;
  whipEndpointUrl: string;
  streamKey: string;
  overlayToken: string;
  whipActive: boolean;
  whipSessionId: string | null;
  whipIngestLabel: string;
  whipStartedAt: string | null;
  pinnedQaId: string | null;
  updatedAt: string;
}

export interface ObsWebSocketScene {
  sceneName: string;
  sceneIndex: number;
}

export interface ObsWebSocketStatus {
  connected: boolean;
  obsVersion?: string;
  obsWebSocketVersion?: string;
  currentProgramScene: string;
  scenes: ObsWebSocketScene[];
  streaming: boolean;
  recording: boolean;
  streamTimecode: string;
  recordTimecode: string;
}

export type EmbedTargetType = 'room' | 'cast_live' | 'cast_episode' | 'recording';
export type EmbedDomainPolicy = 'any' | 'allowlist';

export interface EmbedSiteToken {
  id: string;
  token: string;
  label: string;
  allowedDomain: string;
  maxUses: number | null;
  usedCount: number;
  createdAt: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
}

export interface EmbedStageConfig {
  targetType: EmbedTargetType;
  slug: string;
  enabled: boolean;
  domainPolicy: EmbedDomainPolicy;
  allowedDomains: string[];
  requireEmbedKey: boolean;
  allowGuestInteraction: boolean;
  defaultShowChat: boolean;
  defaultShowPolls: boolean;
  defaultShowQa: boolean;
  tokens: EmbedSiteToken[];
  updatedAt: string;
}

export interface EmbedDeveloperDomainPolicy {
  allowedDomains: string[];
  disallowedDomains: string[];
}

export interface EmbedDeveloperPolicySummary {
  hasGlobalAllowlist: boolean;
  globalAllowedDomains: string[];
  hasGlobalDisallowlist: boolean;
  globalDisallowedCount: number;
}



