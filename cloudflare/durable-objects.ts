/**
 * Cloudflare Durable Objects for VZ Talk, Room & Cast
 * Uses Hibernatable WebSockets API with:
 * - Server-authoritative RBAC roles (host, moderator, collaborator, participant/speaker/listener, waiting)
 * - Scoped chat routing (everyone, admins-only, direct 1:1 DM) + moderation delete
 * - Separate Polling / Quiz & Q&A state synchronized across all connected peers
 * - Zoom-style E2EE ECDH public key & encrypted room key relay
 * - Ephemeral R2 chat attachment tracking & automatic deletion when session ends or last peer leaves
 */

interface CfWebSocket extends WebSocket {
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

interface CfDurableObjectState {
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CfWebSocket[];
}

interface R2BucketLike {
  delete(key: string | string[]): Promise<void>;
}

interface DoEnv {
  RTC_MEDIA?: R2BucketLike;
}

type DoPeerRole =
  | 'host'
  | 'moderator'
  | 'collaborator'
  | 'participant'
  | 'speaker'
  | 'listener'
  | 'waiting'
  | 'obs_overlay'
  | 'embed_viewer';

interface PeerAttachment {
  clientId: string;
  name: string;
  role: DoPeerRole;
  verifiedSub?: string;
  verifiedLegacySub?: string;
  verifiedEmail?: string;
  embedInteractive?: boolean;
  talkIdBadge?: string;
  e2eePublicKeyJwk?: Record<string, unknown>;
  meta: Record<string, unknown>;
}

interface DoPollState {
  id: string;
  mode: 'poll' | 'quiz';
  question: string;
  options: Array<{ id: string; text: string }>;
  correctOptionId?: string | null;
  allowMultiple: boolean;
  anonymous: boolean;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  status: 'open' | 'closed';
  votes: Record<string, string[]>;
}

interface DoQaState {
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

function isAdminRole(role: DoPeerRole): boolean {
  return role === 'host' || role === 'moderator' || role === 'collaborator';
}

function isModeratorOrHost(role: DoPeerRole): boolean {
  return role === 'host' || role === 'moderator';
}

function isCollaboratorOrHost(role: DoPeerRole): boolean {
  return role === 'host' || role === 'collaborator';
}

abstract class BaseRealtimeRoomDO {
  protected state: CfDurableObjectState;
  protected env: DoEnv;
  protected isRecording = false;
  protected recordingStartedBy: string | null = null;
  protected exportPolicy: 'host_only' | 'admins_only' | 'everyone' = 'host_only';
  protected roomE2eeEnabled = false;
  protected polls: DoPollState[] = [];
  protected qaItems: DoQaState[] = [];
  protected publicChatHistory: Array<Record<string, unknown>> = [];
  protected obsState: {
    whipActive: boolean;
    whipSessionId: string | null;
    whipIngestLabel: string;
    whipStartedAt: string | null;
    pinnedQaId: string | null;
  } = {
    whipActive: false,
    whipSessionId: null,
    whipIngestLabel: 'Siaran Studio OBS (WHIP)',
    whipStartedAt: null,
    pinnedQaId: null,
  };
  protected ephemeralR2Keys = new Set<string>();

  constructor(state: CfDurableObjectState, env: DoEnv = {}) {
    this.state = state;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Internal control endpoint from Worker to register/purge ephemeral R2 chat files tied to this room session
    if (url.pathname === '/internal/ephemeral-file' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { r2Key?: string };
      if (typeof body.r2Key === 'string' && body.r2Key.startsWith('room/ephemeral/')) {
        this.ephemeralR2Keys.add(body.r2Key);
      }
      return Response.json({ ok: true, count: this.ephemeralR2Keys.size });
    }

    if (url.pathname === '/internal/ephemeral-cleanup' && request.method === 'POST') {
      const deleted = await this.purgeEphemeralFiles();
      return Response.json({ ok: true, deleted });
    }

    if (url.pathname === '/internal/obs-state' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Partial<typeof this.obsState>;
      this.obsState = {
        whipActive: typeof body.whipActive === 'boolean' ? body.whipActive : this.obsState.whipActive,
        whipSessionId:
          body.whipSessionId !== undefined ? body.whipSessionId : this.obsState.whipSessionId,
        whipIngestLabel:
          typeof body.whipIngestLabel === 'string' && body.whipIngestLabel.trim()
            ? body.whipIngestLabel.trim().slice(0, 60)
            : this.obsState.whipIngestLabel,
        whipStartedAt:
          body.whipStartedAt !== undefined ? body.whipStartedAt : this.obsState.whipStartedAt,
        pinnedQaId: body.pinnedQaId !== undefined ? body.pinnedQaId : this.obsState.pinnedQaId,
      };
      this.broadcastActive({ type: 'obs-state', ...this.obsState });
      return Response.json({ ok: true, obsState: this.obsState });
    }

    if (url.pathname === '/internal/obs-snapshot' && request.method === 'GET') {
      const peers = this.state
        .getWebSockets()
        .map((sock) => sock.deserializeAttachment() as PeerAttachment)
        .filter(
          (a) =>
            Boolean(a && a.role !== 'waiting' && a.role !== 'obs_overlay' && a.role !== 'embed_viewer')
        );
      return Response.json({
        peers,
        polls: this.polls,
        qaItems: this.qaItems,
        publicChat: this.publicChatHistory,
        obsState: this.obsState,
        isRecording: this.isRecording,
      });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const clientId = url.searchParams.get('clientId') || crypto.randomUUID();
    const verifiedSub = (request.headers.get('X-VZ-Verified-Sub') || '').trim() || undefined;
    const verifiedLegacySub = (request.headers.get('X-VZ-Verified-Legacy-Sub') || '').trim() || undefined;
    const verifiedEmail = (request.headers.get('X-VZ-Verified-Email') || '').trim() || undefined;
    const verifiedName = (request.headers.get('X-VZ-Verified-Name') || '').trim();
    const verifiedRoleHeader = (request.headers.get('X-VZ-Verified-Role') || '').trim();
    const requestedName = (url.searchParams.get('name') || '').trim();
    const name = (verifiedName || requestedName || 'Peserta').slice(0, 80);
    const talkIdBadge = url.searchParams.get('talkId') || undefined;
    const rawRole = verifiedRoleHeader || url.searchParams.get('role');
    const role: DoPeerRole =
      rawRole === 'host' ||
      rawRole === 'moderator' ||
      rawRole === 'collaborator' ||
      rawRole === 'speaker' ||
      rawRole === 'listener' ||
      rawRole === 'waiting' ||
      rawRole === 'obs_overlay' ||
      rawRole === 'embed_viewer'
        ? rawRole
        : 'participant';
    const embedInteractive =
      role === 'embed_viewer' ? url.searchParams.get('embedInteractive') !== '0' : undefined;

    // @ts-expect-error Cloudflare Workers WebSocketPair global
    const pair = new WebSocketPair();
    const [clientSocket, serverSocket] = Object.values(pair) as [WebSocket, CfWebSocket];

    this.state.acceptWebSocket(serverSocket, [clientId]);
    serverSocket.serializeAttachment({
      clientId,
      name,
      role,
      verifiedSub,
      verifiedLegacySub,
      verifiedEmail,
      embedInteractive,
      talkIdBadge,
      meta: { micOn: false, camOn: false, handRaised: false },
    } satisfies PeerAttachment);

    if (role === 'waiting') {
      if (this.isRecording) {
        serverSocket.send(
          JSON.stringify({
            type: 'recording-state',
            isRecording: true,
            startedBy: this.recordingStartedBy || 'Penyelenggara',
          })
        );
      }
      this.broadcastToRoles(['host', 'moderator'], {
        type: 'waiting-knock',
        clientId,
        name,
        talkIdBadge,
      });
    } else {
      const attachments = this.state
        .getWebSockets()
        .map((sock) => sock.deserializeAttachment() as PeerAttachment)
        .filter(Boolean);
      const peers = attachments.filter(
        (a) => a.role !== 'waiting' && a.role !== 'obs_overlay' && a.role !== 'embed_viewer'
      );
      const waitingList = isModeratorOrHost(role)
        ? attachments
            .filter((a) => a.role === 'waiting')
            .map((a) => ({ clientId: a.clientId, name: a.name, talkIdBadge: a.talkIdBadge }))
        : [];

      serverSocket.send(
        JSON.stringify({
          type: 'init',
          clientId,
          role,
          peers,
          waitingList,
          isRecording: this.isRecording,
          recordingStartedBy: this.recordingStartedBy,
          exportPolicy: this.exportPolicy,
          e2eeEnabled: this.roomE2eeEnabled,
          polls: this.polls,
          qaItems: this.qaItems,
          publicChat: this.publicChatHistory,
          obsState: this.obsState,
        })
      );
      if (role !== 'obs_overlay' && role !== 'embed_viewer') {
        this.broadcastActive(
          { type: 'peer-joined', clientId, name, role, talkIdBadge },
          serverSocket
        );
      }
    }

    // @ts-expect-error Cloudflare Workers ResponseInit.webSocket
    return new Response(null, { status: 101, webSocket: clientSocket });
  }

  async webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    const sender = ws.deserializeAttachment() as PeerAttachment | null;
    if (!sender) return;
    // OBS Browser Source overlays are strictly read-only listeners
    if (sender.role === 'obs_overlay') return;

    try {
      const data = JSON.parse(message) as Record<string, unknown>;
      const type = String(data.type || '');

      // Embedded web viewers may only interact via public chat (everyone), reactions, poll votes, and Q&A when enabled
      if (sender.role === 'embed_viewer') {
        if (sender.embedInteractive === false) return;
        const allowedForEmbed =
          type === 'chat' ||
          type === 'reaction' ||
          type === 'poll-vote' ||
          type === 'qa-submit' ||
          type === 'qa-upvote';
        if (!allowedForEmbed) return;
        if (type === 'chat' && data.scope && data.scope !== 'everyone') return;
        if (typeof data.senderName === 'string' && data.senderName.trim()) {
          sender.name = data.senderName.trim().slice(0, 40);
          ws.serializeAttachment(sender);
        }
      }

      if (type === 'obs-pin-qa') {
        if (!isCollaboratorOrHost(sender.role)) return;
        this.obsState.pinnedQaId =
          typeof data.qaId === 'string' && data.qaId.trim() ? data.qaId.trim() : null;
        this.broadcastActive({ type: 'obs-state', ...this.obsState });
        return;
      }

      // Waiting Room admission / denial (Host OR Moderator)
      if ((type === 'admit-guest' || type === 'deny-guest') && typeof data.targetId === 'string') {
        if (!isModeratorOrHost(sender.role)) return;
        for (const sock of this.state.getWebSockets()) {
          const att = sock.deserializeAttachment() as PeerAttachment | null;
          if (att?.clientId === data.targetId) {
            if (type === 'admit-guest') {
              att.role = 'participant';
              sock.serializeAttachment(att);
              sock.send(JSON.stringify({ type: 'waiting-admitted' }));
              this.broadcastActive(
                {
                  type: 'peer-joined',
                  clientId: att.clientId,
                  name: att.name,
                  role: 'participant',
                  talkIdBadge: att.talkIdBadge,
                },
                sock
              );
            } else {
              sock.send(JSON.stringify({ type: 'waiting-denied' }));
              sock.close(4003, 'Denied by moderator/host');
            }
            break;
          }
        }
        return;
      }

      if (sender.role === 'waiting') return;

      // Host-only role assignment (Host -> Moderator / Collaborator / Participant / Speaker / Listener)
      if (type === 'role-assign' && typeof data.targetId === 'string' && typeof data.role === 'string') {
        if (sender.role !== 'host') return;
        const nextRole = data.role as DoPeerRole;
        if (
          nextRole !== 'moderator' &&
          nextRole !== 'collaborator' &&
          nextRole !== 'participant' &&
          nextRole !== 'speaker' &&
          nextRole !== 'listener'
        ) {
          return;
        }
        for (const sock of this.state.getWebSockets()) {
          const att = sock.deserializeAttachment() as PeerAttachment | null;
          if (att?.clientId === data.targetId && att.role !== 'host') {
            att.role = nextRole;
            sock.serializeAttachment(att);
            this.broadcastActive({
              type: 'role-updated',
              targetId: att.clientId,
              role: nextRole,
              assignedBy: sender.name,
            });
            break;
          }
        }
        return;
      }

      // Moderator or Host participant moderation (mute or remove)
      if ((type === 'mute-peer' || type === 'kick-peer') && typeof data.targetId === 'string') {
        if (!isModeratorOrHost(sender.role)) return;
        for (const sock of this.state.getWebSockets()) {
          const att = sock.deserializeAttachment() as PeerAttachment | null;
          if (att?.clientId === data.targetId && att.role !== 'host') {
            if (type === 'mute-peer') {
              att.meta = { ...att.meta, micOn: false };
              sock.serializeAttachment(att);
              sock.send(JSON.stringify({ type: 'force-muted', by: sender.name }));
              this.broadcastActive({
                type: 'state-update',
                fromId: att.clientId,
                meta: { micOn: false },
              });
            } else {
              sock.send(JSON.stringify({ type: 'kicked', by: sender.name }));
              sock.close(4004, 'Removed by moderator/host');
            }
            break;
          }
        }
        return;
      }

      // Host-only chat export policy
      if (type === 'chat-export-policy' && typeof data.exportPolicy === 'string') {
        if (sender.role !== 'host') return;
        if (
          data.exportPolicy === 'host_only' ||
          data.exportPolicy === 'admins_only' ||
          data.exportPolicy === 'everyone'
        ) {
          this.exportPolicy = data.exportPolicy;
          this.broadcastActive({
            type: 'room-policy-updated',
            exportPolicy: this.exportPolicy,
            e2eeEnabled: this.roomE2eeEnabled,
          });
        }
        return;
      }

      // Host-only Room E2EE toggle
      if (type === 'room-e2ee-toggle' && typeof data.enabled === 'boolean') {
        if (sender.role !== 'host') return;
        this.roomE2eeEnabled = data.enabled;
        this.broadcastActive({
          type: 'room-policy-updated',
          exportPolicy: this.exportPolicy,
          e2eeEnabled: this.roomE2eeEnabled,
        });
        return;
      }

      // E2EE ECDH public key announcement & direct encrypted key-wrap relay
      if (type === 'e2ee-pubkey' && data.publicKeyJwk && typeof data.publicKeyJwk === 'object') {
        sender.e2eePublicKeyJwk = data.publicKeyJwk as Record<string, unknown>;
        ws.serializeAttachment(sender);
        this.broadcastActive(
          {
            type: 'e2ee-pubkey',
            fromId: sender.clientId,
            fromName: sender.name,
            publicKeyJwk: sender.e2eePublicKeyJwk,
          },
          ws
        );
        return;
      }

      if (type === 'e2ee-room-key' && typeof data.targetId === 'string') {
        this.sendToClient(data.targetId, {
          ...data,
          fromId: sender.clientId,
          fromName: sender.name,
        });
        return;
      }

      // Recording state (Host OR Collaborator)
      if (type === 'recording-state' && typeof data.isRecording === 'boolean') {
        if (!isCollaboratorOrHost(sender.role)) return;
        this.isRecording = data.isRecording;
        this.recordingStartedBy = data.isRecording ? sender.name : null;
        this.broadcastAll({
          type: 'recording-state',
          isRecording: this.isRecording,
          startedBy: this.recordingStartedBy,
        });
        return;
      }

      // Host-only end session for everyone (also purges ephemeral R2 chat files immediately)
      if (type === 'end-session') {
        if (sender.role !== 'host') return;
        await this.purgeEphemeralFiles();
        this.broadcastAll({ type: 'session-ended', by: sender.name });
        for (const sock of this.state.getWebSockets()) {
          try {
            sock.close(1000, 'Session ended by host');
          } catch {
            // ignore
          }
        }
        return;
      }

      // Zoom-style Scoped Chat Routing (everyone | admins | dm)
      if (type === 'chat') {
        const rawScope = data.scope === 'admins' || data.scope === 'dm' ? data.scope : 'everyone';
        if (rawScope === 'admins' && !isAdminRole(sender.role)) {
          return; // Participants cannot post to Admin-only channel
        }
        const chatPayload: Record<string, unknown> = {
          type: 'chat',
          id: typeof data.id === 'string' ? data.id : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          senderId: sender.clientId,
          senderName: sender.name,
          senderRole: sender.role,
          text: typeof data.text === 'string' ? data.text.slice(0, 4000) : '',
          timestamp:
            typeof data.timestamp === 'string'
              ? data.timestamp
              : new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          scope: rawScope,
          targetId: typeof data.targetId === 'string' ? data.targetId : undefined,
          targetName: typeof data.targetName === 'string' ? data.targetName : undefined,
          attachment: data.attachment && typeof data.attachment === 'object' ? data.attachment : undefined,
          encrypted: Boolean(data.encrypted),
          ciphertextBase64: typeof data.ciphertextBase64 === 'string' ? data.ciphertextBase64 : undefined,
          ivBase64: typeof data.ivBase64 === 'string' ? data.ivBase64 : undefined,
        };

        if (rawScope === 'everyone') {
          this.publicChatHistory.push(chatPayload);
          if (this.publicChatHistory.length > 40) {
            this.publicChatHistory.splice(0, this.publicChatHistory.length - 40);
          }
          this.broadcastActive(chatPayload);
        } else if (rawScope === 'admins') {
          this.broadcastToRoles(['host', 'moderator', 'collaborator'], chatPayload);
        } else if (rawScope === 'dm' && typeof data.targetId === 'string') {
          ws.send(JSON.stringify(chatPayload));
          if (data.targetId !== sender.clientId) {
            this.sendToClient(data.targetId, chatPayload);
          }
        }
        return;
      }

      // Chat message deletion moderation (Host OR Moderator)
      if (type === 'chat-delete' && typeof data.messageId === 'string') {
        if (!isModeratorOrHost(sender.role)) return;
        this.publicChatHistory = this.publicChatHistory.filter((m) => m.id !== data.messageId);
        this.broadcastActive({
          type: 'chat-deleted',
          messageId: data.messageId,
          deletedBy: sender.name,
        });
        return;
      }

      // Polling & Quiz Engine (Create/Close: Host OR Collaborator; Vote: any active peer)
      if (type === 'poll-create' && data.poll && typeof data.poll === 'object') {
        if (!isCollaboratorOrHost(sender.role)) return;
        const rawPoll = data.poll as Partial<DoPollState>;
        if (!rawPoll.question || !Array.isArray(rawPoll.options) || rawPoll.options.length < 2) return;
        const poll: DoPollState = {
          id: typeof rawPoll.id === 'string' ? rawPoll.id : `poll-${Date.now()}`,
          mode: rawPoll.mode === 'quiz' ? 'quiz' : 'poll',
          question: String(rawPoll.question).slice(0, 280),
          options: rawPoll.options.slice(0, 8).map((o, idx) => ({
            id: typeof o.id === 'string' ? o.id : `opt-${idx + 1}`,
            text: String(o.text || '').slice(0, 140),
          })),
          correctOptionId: typeof rawPoll.correctOptionId === 'string' ? rawPoll.correctOptionId : null,
          allowMultiple: Boolean(rawPoll.allowMultiple && rawPoll.mode !== 'quiz'),
          anonymous: Boolean(rawPoll.anonymous),
          createdBy: sender.clientId,
          createdByName: sender.name,
          createdAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          status: 'open',
          votes: {},
        };
        if (!this.polls.some((p) => p.id === poll.id)) {
          this.polls.unshift(poll);
          this.broadcastActive({ type: 'poll-created', poll });
        }
        return;
      }

      if (type === 'poll-vote' && typeof data.pollId === 'string' && Array.isArray(data.optionIds)) {
        const poll = this.polls.find((p) => p.id === data.pollId);
        if (!poll || poll.status !== 'open') return;
        const validIds = new Set(poll.options.map((o) => o.id));
        const chosen = data.optionIds
          .filter((id): id is string => typeof id === 'string' && validIds.has(id));
        if (chosen.length === 0) return;
        poll.votes[sender.clientId] = poll.allowMultiple ? Array.from(new Set(chosen)) : [chosen[0]];
        this.broadcastActive({ type: 'poll-updated', poll });
        return;
      }

      if (type === 'poll-close' && typeof data.pollId === 'string') {
        if (!isCollaboratorOrHost(sender.role)) return;
        const poll = this.polls.find((p) => p.id === data.pollId);
        if (!poll) return;
        poll.status = 'closed';
        this.broadcastActive({ type: 'poll-updated', poll });
        return;
      }

      // Q&A Section (Separate from Chat)
      if (type === 'qa-submit' && typeof data.question === 'string') {
        const text = data.question.trim().slice(0, 400);
        if (!text) return;
        const item: DoQaState = {
          id: typeof data.id === 'string' ? data.id : `qa-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          question: text,
          authorId: sender.clientId,
          authorName: data.isAnonymous ? 'Peserta Anonim' : sender.name,
          isAnonymous: Boolean(data.isAnonymous),
          createdAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          upvoterIds: [sender.clientId],
          status: 'open',
        };
        if (!this.qaItems.some((q) => q.id === item.id)) {
          this.qaItems.unshift(item);
          this.broadcastActive({ type: 'qa-created', item });
        }
        return;
      }

      if (type === 'qa-upvote' && typeof data.qaId === 'string') {
        const item = this.qaItems.find((q) => q.id === data.qaId);
        if (!item) return;
        const idx = item.upvoterIds.indexOf(sender.clientId);
        if (idx === -1) item.upvoterIds.push(sender.clientId);
        else item.upvoterIds.splice(idx, 1);
        this.broadcastActive({ type: 'qa-updated', item });
        return;
      }

      if (type === 'qa-answer' && typeof data.qaId === 'string') {
        if (!isAdminRole(sender.role)) return;
        const item = this.qaItems.find((q) => q.id === data.qaId);
        if (!item) return;
        item.status = 'answered';
        item.answerText = typeof data.answerText === 'string' ? data.answerText.trim().slice(0, 600) : '';
        item.answeredBy = sender.name;
        this.broadcastActive({ type: 'qa-updated', item });
        return;
      }

      if (type === 'qa-dismiss' && typeof data.qaId === 'string') {
        if (!isModeratorOrHost(sender.role)) return;
        const item = this.qaItems.find((q) => q.id === data.qaId);
        if (!item) return;
        item.status = 'dismissed';
        this.broadcastActive({ type: 'qa-updated', item });
        return;
      }

      // Standard peer state & WebRTC signaling
      if (type === 'state-update' && data.meta && typeof data.meta === 'object') {
        sender.meta = { ...sender.meta, ...(data.meta as Record<string, unknown>) };
        ws.serializeAttachment(sender);
      }

      this.broadcastActive(
        { ...data, fromId: sender.clientId, fromName: sender.name, fromRole: sender.role },
        type === 'reaction' ? undefined : ws
      );
    } catch {
      // Ignore malformed payloads
    }
  }

  async webSocketClose(ws: CfWebSocket): Promise<void> {
    const sender = ws.deserializeAttachment() as PeerAttachment | null;
    if (sender && sender.role !== 'obs_overlay' && sender.role !== 'embed_viewer') {
      this.broadcastActive(
        {
          type: sender.role === 'waiting' ? 'waiting-left' : 'peer-left',
          clientId: sender.clientId,
          name: sender.name,
        },
        ws
      );
    }

    // Automatic ephemeral R2 chat file cleanup once the last active peer disconnects!
    const remainingActive = this.state.getWebSockets().filter((sock) => {
      if (sock === ws) return false;
      const att = sock.deserializeAttachment() as PeerAttachment | null;
      return Boolean(
        att && att.role !== 'waiting' && att.role !== 'obs_overlay' && att.role !== 'embed_viewer'
      );
    });
    if (remainingActive.length === 0) {
      await this.purgeEphemeralFiles();
      this.polls = [];
      this.qaItems = [];
      this.publicChatHistory = [];
      this.isRecording = false;
      this.recordingStartedBy = null;
    }
  }

  protected async purgeEphemeralFiles(): Promise<number> {
    const keys = Array.from(this.ephemeralR2Keys);
    this.ephemeralR2Keys.clear();
    if (keys.length === 0 || !this.env.RTC_MEDIA) return 0;
    try {
      await this.env.RTC_MEDIA.delete(keys);
    } catch {
      for (const k of keys) {
        try {
          await this.env.RTC_MEDIA.delete(k);
        } catch {
          // ignore individual cleanup errors
        }
      }
    }
    return keys.length;
  }

  protected sendToClient(targetClientId: string, payload: Record<string, unknown>): void {
    const serialized = JSON.stringify(payload);
    for (const sock of this.state.getWebSockets()) {
      const att = sock.deserializeAttachment() as PeerAttachment | null;
      if (att?.clientId === targetClientId) {
        try {
          sock.send(serialized);
        } catch {
          // ignore closed socket
        }
        break;
      }
    }
  }

  protected broadcastToRoles(roles: DoPeerRole[], payload: Record<string, unknown>): void {
    const allowed = new Set(roles);
    const serialized = JSON.stringify(payload);
    for (const sock of this.state.getWebSockets()) {
      const att = sock.deserializeAttachment() as PeerAttachment | null;
      if (!att || !allowed.has(att.role)) continue;
      try {
        sock.send(serialized);
      } catch {
        // ignore closed socket
      }
    }
  }

  protected broadcastAll(payload: Record<string, unknown>, exclude?: CfWebSocket): void {
    const serialized = JSON.stringify(payload);
    for (const sock of this.state.getWebSockets()) {
      if (exclude && sock === exclude) continue;
      try {
        sock.send(serialized);
      } catch {
        // Closed socket cleanup handled by runtime
      }
    }
  }

  protected broadcastActive(payload: Record<string, unknown>, exclude?: CfWebSocket): void {
    const serialized = JSON.stringify(payload);
    for (const sock of this.state.getWebSockets()) {
      if (exclude && sock === exclude) continue;
      const att = sock.deserializeAttachment() as PeerAttachment | null;
      if (att?.role === 'waiting') continue;
      try {
        sock.send(serialized);
      } catch {
        // Closed socket cleanup handled by runtime
      }
    }
  }
}

export class TalkSignalingDO extends BaseRealtimeRoomDO {}
export class ConferenceRoomDO extends BaseRealtimeRoomDO {}
export class CastStageDO extends BaseRealtimeRoomDO {}
