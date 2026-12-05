/**
 * Cloudflare Durable Objects for VZ Talk, Room & Cast
 * Uses Hibernatable WebSockets API with Waiting Room admission (knock -> admit/deny).
 */

interface CfWebSocket extends WebSocket {
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

interface CfDurableObjectState {
  acceptWebSocket(ws: WebSocket, tags?: string[]): void;
  getWebSockets(tag?: string): CfWebSocket[];
}

interface PeerAttachment {
  clientId: string;
  name: string;
  role: 'host' | 'participant' | 'waiting';
  meta: Record<string, unknown>;
}

abstract class BaseRealtimeRoomDO {
  protected state: CfDurableObjectState;
  protected isRecording = false;
  protected recordingStartedBy: string | null = null;

  constructor(state: CfDurableObjectState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const url = new URL(request.url);
    const clientId = url.searchParams.get('clientId') || crypto.randomUUID();
    const name = url.searchParams.get('name') || 'Peserta';
    const rawRole = url.searchParams.get('role');
    const role: PeerAttachment['role'] =
      rawRole === 'host' || rawRole === 'waiting' ? rawRole : 'participant';

    // @ts-expect-error Cloudflare Workers WebSocketPair global
    const pair = new WebSocketPair();
    const [clientSocket, serverSocket] = Object.values(pair) as [WebSocket, CfWebSocket];

    this.state.acceptWebSocket(serverSocket, [clientId]);
    serverSocket.serializeAttachment({
      clientId,
      name,
      role,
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
      this.broadcastActive({ type: 'waiting-knock', clientId, name }, serverSocket);
    } else {
      const attachments = this.state
        .getWebSockets()
        .map((sock) => sock.deserializeAttachment() as PeerAttachment)
        .filter(Boolean);
      const peers = attachments.filter((a) => a.role !== 'waiting');
      const waitingList = attachments
        .filter((a) => a.role === 'waiting')
        .map((a) => ({ clientId: a.clientId, name: a.name }));

      serverSocket.send(
        JSON.stringify({
          type: 'init',
          clientId,
          peers,
          waitingList,
          isRecording: this.isRecording,
          recordingStartedBy: this.recordingStartedBy,
        })
      );
      this.broadcastActive({ type: 'peer-joined', clientId, name, role }, serverSocket);
    }

    // @ts-expect-error Cloudflare Workers ResponseInit.webSocket
    return new Response(null, { status: 101, webSocket: clientSocket });
  }

  async webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    const sender = ws.deserializeAttachment() as PeerAttachment | null;
    if (!sender) return;

    try {
      const data = JSON.parse(message) as Record<string, unknown>;
      if ((data.type === 'admit-guest' || data.type === 'deny-guest') && typeof data.targetId === 'string') {
        if (sender.role !== 'host') return;
        for (const sock of this.state.getWebSockets()) {
          const att = sock.deserializeAttachment() as PeerAttachment | null;
          if (att?.clientId === data.targetId) {
            if (data.type === 'admit-guest') {
              att.role = 'participant';
              sock.serializeAttachment(att);
              sock.send(JSON.stringify({ type: 'waiting-admitted' }));
              this.broadcastActive({ type: 'peer-joined', clientId: att.clientId, name: att.name, role: 'participant' }, sock);
            } else {
              sock.send(JSON.stringify({ type: 'waiting-denied' }));
              sock.close(4003, 'Denied by host');
            }
            break;
          }
        }
        return;
      }

      if (sender.role === 'waiting') return;

      if (data.type === 'recording-state' && typeof data.isRecording === 'boolean') {
        if (sender.role !== 'host') return;
        this.isRecording = data.isRecording;
        this.recordingStartedBy = data.isRecording ? sender.name : null;
        this.broadcastAll({
          type: 'recording-state',
          isRecording: this.isRecording,
          startedBy: this.recordingStartedBy,
        });
        return;
      }

      if (data.type === 'state-update' && data.meta && typeof data.meta === 'object') {
        sender.meta = { ...sender.meta, ...(data.meta as Record<string, unknown>) };
        ws.serializeAttachment(sender);
      }

      this.broadcastActive(
        { ...data, fromId: sender.clientId, fromName: sender.name },
        data.type === 'chat' || data.type === 'reaction' ? undefined : ws
      );
    } catch {
      // Ignore malformed payloads
    }
  }

  async webSocketClose(ws: CfWebSocket): Promise<void> {
    const sender = ws.deserializeAttachment() as PeerAttachment | null;
    if (sender) {
      this.broadcastActive(
        { type: sender.role === 'waiting' ? 'waiting-left' : 'peer-left', clientId: sender.clientId, name: sender.name },
        ws
      );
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
