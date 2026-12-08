import type { ObsWebSocketScene, ObsWebSocketStatus } from '../types/rtc';
import { computeObsWebSocketAuthResponse, validateLocalObsWebSocketUrl } from './obsIntegration';

export interface ObsWsClientCallbacks {
  onStatusChange: (status: ObsWebSocketStatus) => void;
  onError: (message: string) => void;
}

interface PendingReq {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: number;
}

/**
 * Lightweight zero-dependency browser client for OBS Studio WebSocket Protocol v5.
 * Connects directly from the Host/Collaborator browser to local OBS (ws://127.0.0.1:4455).
 * Credentials remain strictly in browser memory and are never transmitted to VZ RTC servers.
 */
export class ObsWebSocketV5Client {
  private ws: WebSocket | null = null;
  private pending = new Map<string, PendingReq>();
  private reqCounter = 0;
  private callbacks: ObsWsClientCallbacks;
  private status: ObsWebSocketStatus = {
    connected: false,
    currentProgramScene: '',
    scenes: [],
    streaming: false,
    recording: false,
    streamTimecode: '00:00:00',
    recordTimecode: '00:00:00',
  };

  constructor(callbacks: ObsWsClientCallbacks) {
    this.callbacks = callbacks;
  }

  public getStatus(): ObsWebSocketStatus {
    return this.status;
  }

  private emitStatus(patch: Partial<ObsWebSocketStatus>): void {
    this.status = { ...this.status, ...patch };
    this.callbacks.onStatusChange(this.status);
  }

  public disconnect(): void {
    for (const [, p] of this.pending.entries()) {
      window.clearTimeout(p.timer);
      p.reject(new Error('Koneksi OBS WebSocket diputus.'));
    }
    this.pending.clear();
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.emitStatus({
      connected: false,
      currentProgramScene: '',
      scenes: [],
      streaming: false,
      recording: false,
      streamTimecode: '00:00:00',
      recordTimecode: '00:00:00',
    });
  }

  public async connect(rawUrl: string, password: string): Promise<ObsWebSocketStatus> {
    this.disconnect();
    const check = validateLocalObsWebSocketUrl(rawUrl);
    if (!check.valid || !check.normalizedUrl) {
      throw new Error(check.error || 'Alamat OBS WebSocket tidak valid.');
    }

    return new Promise<ObsWebSocketStatus>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(check.normalizedUrl!);
      this.ws = ws;

      const connectTimeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.disconnect();
          reject(
            new Error(
              'Tidak dapat menjangkau OBS Studio di alamat tersebut. Pastikan OBS Studio aktif dan Tools → WebSocket Server Settings sudah diaktifkan.'
            )
          );
        }
      }, 6000);

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(connectTimeout);
          this.disconnect();
          reject(
            new Error(
              'Koneksi ke OBS WebSocket gagal. Pastikan OBS Studio berjalan di perangkat ini (port bawaan 4455).'
            )
          );
        }
      };

      ws.onclose = () => {
        window.clearTimeout(connectTimeout);
        if (!settled) {
          settled = true;
          reject(new Error('OBS Studio menutup koneksi (periksa kata sandi WebSocket v5 Anda).'));
        }
        this.emitStatus({ connected: false });
      };

      ws.onmessage = async (ev) => {
        try {
          const frame = JSON.parse(String(ev.data)) as {
            op: number;
            d?: Record<string, unknown>;
          };

          // OpCode 0: Hello
          if (frame.op === 0 && frame.d) {
            const authInfo = frame.d.authentication as
              | { challenge?: string; salt?: string }
              | undefined;
            const identifyData: Record<string, unknown> = {
              rpcVersion: 1,
              eventSubscriptions: 0xffff,
            };
            if (authInfo?.challenge && authInfo?.salt) {
              if (!password) {
                settled = true;
                window.clearTimeout(connectTimeout);
                this.disconnect();
                reject(new Error('Server OBS WebSocket ini memerlukan kata sandi.'));
                return;
              }
              identifyData.authentication = await computeObsWebSocketAuthResponse(
                password,
                authInfo.salt,
                authInfo.challenge
              );
            }
            ws.send(JSON.stringify({ op: 1, d: identifyData }));
            return;
          }

          // OpCode 2: Identified
          if (frame.op === 2) {
            window.clearTimeout(connectTimeout);
            this.emitStatus({ connected: true });
            try {
              await this.refreshSnapshot();
            } catch {
              // keep connection alive even if a partial RPC fails
            }
            if (!settled) {
              settled = true;
              resolve(this.status);
            }
            return;
          }

          // OpCode 5: Event
          if (frame.op === 5 && frame.d) {
            const eventType = String(frame.d.eventType || '');
            const eventData = (frame.d.eventData as Record<string, unknown>) || {};
            if (eventType === 'CurrentProgramSceneChanged' && typeof eventData.sceneName === 'string') {
              this.emitStatus({ currentProgramScene: eventData.sceneName });
            } else if (eventType === 'StreamStateChanged' && typeof eventData.outputActive === 'boolean') {
              this.emitStatus({ streaming: eventData.outputActive });
            } else if (eventType === 'RecordStateChanged' && typeof eventData.outputActive === 'boolean') {
              this.emitStatus({ recording: eventData.outputActive });
            } else if (eventType === 'SceneListChanged' && Array.isArray(eventData.scenes)) {
              const scenes = (eventData.scenes as Array<{ sceneName?: string; sceneIndex?: number }>).map(
                (s, idx) => ({
                  sceneName: String(s.sceneName || `Scene ${idx + 1}`),
                  sceneIndex: typeof s.sceneIndex === 'number' ? s.sceneIndex : idx,
                })
              );
              this.emitStatus({ scenes });
            }
            return;
          }

          // OpCode 7: RequestResponse
          if (frame.op === 7 && frame.d) {
            const reqId = String(frame.d.requestId || '');
            const pending = this.pending.get(reqId);
            if (!pending) return;
            this.pending.delete(reqId);
            window.clearTimeout(pending.timer);
            const reqStatus = (frame.d.requestStatus as { result?: boolean; comment?: string }) || {};
            if (reqStatus.result) {
              pending.resolve((frame.d.responseData as Record<string, unknown>) || {});
            } else {
              pending.reject(new Error(reqStatus.comment || 'Permintaan OBS WebSocket ditolak.'));
            }
          }
        } catch (err) {
          this.callbacks.onError(err instanceof Error ? err.message : 'Gagal membaca frame OBS WebSocket.');
        }
      };
    });
  }

  public sendRequest(
    requestType: string,
    requestData?: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('OBS WebSocket belum terhubung.'));
    }
    this.reqCounter += 1;
    const requestId = `vz-obs-${Date.now()}-${this.reqCounter}`;

    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Timeout permintaan OBS: ${requestType}`));
      }, 5000);

      this.pending.set(requestId, { resolve, reject, timer });
      this.ws?.send(
        JSON.stringify({
          op: 6,
          d: {
            requestType,
            requestId,
            ...(requestData ? { requestData } : {}),
          },
        })
      );
    });
  }

  public async refreshSnapshot(): Promise<ObsWebSocketStatus> {
    const [verRes, sceneRes, streamRes, recRes] = await Promise.all([
      this.sendRequest('GetVersion').catch((): Record<string, unknown> => ({})),
      this.sendRequest('GetSceneList').catch((): Record<string, unknown> => ({})),
      this.sendRequest('GetStreamStatus').catch((): Record<string, unknown> => ({})),
      this.sendRequest('GetRecordStatus').catch((): Record<string, unknown> => ({})),
    ]);

    const rawScenes = Array.isArray(sceneRes.scenes)
      ? (sceneRes.scenes as Array<{ sceneName?: string; sceneIndex?: number }>)
      : [];
    const scenes: ObsWebSocketScene[] = rawScenes
      .map((s, idx) => ({
        sceneName: String(s.sceneName || `Scene ${idx + 1}`),
        sceneIndex: typeof s.sceneIndex === 'number' ? s.sceneIndex : idx,
      }))
      .reverse();

    this.emitStatus({
      connected: true,
      obsVersion: typeof verRes.obsVersion === 'string' ? verRes.obsVersion : undefined,
      obsWebSocketVersion:
        typeof verRes.obsWebSocketVersion === 'string' ? verRes.obsWebSocketVersion : undefined,
      currentProgramScene:
        typeof sceneRes.currentProgramSceneName === 'string' ? sceneRes.currentProgramSceneName : '',
      scenes,
      streaming: Boolean(streamRes.outputActive),
      recording: Boolean(recRes.outputActive),
      streamTimecode:
        typeof streamRes.outputTimecode === 'string' ? streamRes.outputTimecode.slice(0, 8) : '00:00:00',
      recordTimecode:
        typeof recRes.outputTimecode === 'string' ? recRes.outputTimecode.slice(0, 8) : '00:00:00',
    });

    return this.status;
  }

  public async switchScene(sceneName: string): Promise<void> {
    await this.sendRequest('SetCurrentProgramScene', { sceneName });
    this.emitStatus({ currentProgramScene: sceneName });
  }

  public async toggleStream(): Promise<boolean> {
    const res = await this.sendRequest('ToggleStream');
    const active = Boolean(res.outputActive);
    this.emitStatus({ streaming: active });
    return active;
  }

  public async toggleRecord(): Promise<boolean> {
    const res = await this.sendRequest('ToggleRecord');
    const active = Boolean(res.outputActive);
    this.emitStatus({ recording: active });
    return active;
  }
}
