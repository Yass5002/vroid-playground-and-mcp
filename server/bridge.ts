import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  COMMAND_CONTRACT_VERSION,
  errorResult,
  type CommandName,
  type CommandResult,
} from '../src/core/commands';
import {
  PairingRateLimiter,
  readLocalAnimationFile,
  readLocalSceneObjectFile,
  readLocalVrmFile,
  resolvePairingToken,
  timingSafeTokenEquals,
  validateLocalReferenceMediaFile,
  type ValidatedReferenceMediaFile,
} from './security';

export interface RegisteredReferenceMedia extends ValidatedReferenceMediaFile {
  id: string;
  registeredAt: number;
}

export interface LoadLocalReferenceOptions {
  clientId?: string;
  mode?: 'pip' | 'split' | 'ghost';
  opacity?: number;
  pipCorner?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  pipScale?: number;
  pipHeightRatio?: number | null;
  pipX?: number | null;
  pipY?: number | null;
  pipOpacity?: number;
  zoom?: number;
  panX?: number;
  panY?: number;
  mirror?: boolean;
  syncEnabled?: boolean;
  offsetSec?: number;
  muted?: boolean;
}

export interface ConnectedClientInfo {
  clientId: string;
  device: 'phone' | 'desktop';
  viewport: { width: number; height: number };
  userAgent: string;
  connectedAt: string;
  lastActiveAt: string;
}

interface InternalClient extends ConnectedClientInfo {
  socket: WebSocket;
  lastActiveMs: number;
}

interface PendingCommand {
  command: string;
  clientId: string;
  resolve: (result: CommandResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

const AI_ACTIVITY_TTL_MS = 60_000;
const STDIO_PRESENCE_TTL_MS = 45_000;

export interface BridgeDispatchClient {
  dispatch(
    command: CommandName,
    input?: Record<string, unknown>,
    options?: { clientId?: string; timeoutMs?: number },
  ): Promise<CommandResult>;
  loadLocalFile(
    filePath: string,
    options?: { clientId?: string },
  ): Promise<CommandResult>;
  loadLocalAnimationFile(
    filePath: string,
    options?: { clientId?: string; autoPlay?: boolean },
  ): Promise<CommandResult>;
  loadLocalReferenceMediaFile(
    filePath: string,
    options?: LoadLocalReferenceOptions,
  ): Promise<CommandResult>;
  loadLocalSceneObjectFile(
    filePath: string,
    options?: {
      clientId?: string;
      replaceObjectId?: string;
      extraInput?: Record<string, unknown>;
    },
  ): Promise<CommandResult>;
  listClients(): Promise<ConnectedClientInfo[]>;
}

export class VrmBridgeHub implements BridgeDispatchClient {
  public readonly pairingToken: string;
  private readonly wss: WebSocketServer;
  private readonly rateLimiter = new PairingRateLimiter(12, 60_000);
  private readonly clients = new Map<string, InternalClient>();
  private readonly pending = new Map<string, PendingCommand>();
  private readonly referenceMediaFiles = new Map<string, RegisteredReferenceMedia>();

  private activeHttpSessions = 0;
  private readonly stdioHeartbeats = new Map<string, number>();
  private lastAiActivityMs = 0;
  private aiSweepTimer: ReturnType<typeof setInterval>;

  constructor() {
    this.pairingToken = resolvePairingToken();
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: 200 * 1024 * 1024, // Support large base64 VRM buffers
    });

    this.wss.on('connection', (socket, req) => {
      this.handleConnection(socket, req);
    });

    // Periodically clear stale AI activity or stdio heartbeats so the UI indicator stays accurate
    this.aiSweepTimer = setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [id, ts] of this.stdioHeartbeats.entries()) {
        if (now - ts > STDIO_PRESENCE_TTL_MS) {
          this.stdioHeartbeats.delete(id);
          changed = true;
        }
      }
      if (changed || (this.lastAiActivityMs > 0 && now - this.lastAiActivityMs > AI_ACTIVITY_TTL_MS)) {
        if (now - this.lastAiActivityMs > AI_ACTIVITY_TTL_MS) {
          this.lastAiActivityMs = 0;
        }
        this.broadcastBridgeStatus();
      }
    }, 5_000);
    this.aiSweepTimer.unref();
  }

  public isAiConnected(): boolean {
    const now = Date.now();
    const hasRecentActivity =
      this.lastAiActivityMs > 0 && now - this.lastAiActivityMs <= AI_ACTIVITY_TTL_MS;
    return this.activeHttpSessions > 0 || this.stdioHeartbeats.size > 0 || hasRecentActivity;
  }

  public setHttpSessionCount(count: number): void {
    const next = Math.max(0, count);
    if (next !== this.activeHttpSessions) {
      this.activeHttpSessions = next;
      this.broadcastBridgeStatus();
    }
  }

  public touchStdioClient(stdioId: string, connected: boolean): void {
    if (connected) {
      this.stdioHeartbeats.set(stdioId, Date.now());
    } else {
      this.stdioHeartbeats.delete(stdioId);
    }
    this.broadcastBridgeStatus();
  }

  public markAiActivity(): void {
    const wasConnected = this.isAiConnected();
    this.lastAiActivityMs = Date.now();
    if (!wasConnected) {
      this.broadcastBridgeStatus();
    }
  }

  public handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const rawUrl = req.url ?? '/';
    const parsed = new URL(rawUrl, 'http://localhost');
    if (parsed.pathname !== '/ws') {
      return false;
    }

    const remoteIp = req.socket.remoteAddress ?? 'unknown';
    if (this.rateLimiter.isBlocked(remoteIp)) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return true;
    }

    const candidate = parsed.searchParams.get('pair') ?? '';
    if (!timingSafeTokenEquals(candidate, this.pairingToken)) {
      this.rateLimiter.recordFailure(remoteIp);
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return true;
    }

    this.rateLimiter.reset(remoteIp);

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
    return true;
  }

  private handleConnection(socket: WebSocket, req: IncomingMessage): void {
    const clientId = `page-${crypto.randomBytes(4).toString('hex')}`;
    const userAgent = String(req.headers['user-agent'] ?? '');
    const isLikelyMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent);
    const nowIso = new Date().toISOString();

    const client: InternalClient = {
      clientId,
      device: isLikelyMobile ? 'phone' : 'desktop',
      viewport: { width: 0, height: 0 },
      userAgent,
      connectedAt: nowIso,
      lastActiveAt: nowIso,
      lastActiveMs: Date.now(),
      socket,
    };
    this.clients.set(clientId, client);

    this.sendJson(socket, {
      type: 'bridge:welcome',
      clientId,
      contractVersion: COMMAND_CONTRACT_VERSION,
      paired: true,
      aiConnected: this.isAiConnected(),
    });

    socket.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw)) as Record<string, unknown>;
      } catch {
        return;
      }

      client.lastActiveMs = Date.now();
      client.lastActiveAt = new Date(client.lastActiveMs).toISOString();

      if (msg.type === 'hello') {
        if (msg.device === 'phone' || msg.device === 'desktop') {
          client.device = msg.device;
        }
        if (
          msg.viewport &&
          typeof msg.viewport === 'object' &&
          typeof (msg.viewport as { width?: unknown }).width === 'number' &&
          typeof (msg.viewport as { height?: unknown }).height === 'number'
        ) {
          client.viewport = {
            width: Math.round((msg.viewport as { width: number }).width),
            height: Math.round((msg.viewport as { height: number }).height),
          };
        }
        return;
      }

      if (msg.type === 'command:response' && typeof msg.requestId === 'string') {
        const entry = this.pending.get(msg.requestId);
        if (!entry) return;
        this.pending.delete(msg.requestId);
        clearTimeout(entry.timer);
        const result = msg.result as CommandResult | undefined;
        if (result && typeof result === 'object' && 'ok' in result) {
          entry.resolve(result);
        } else {
          entry.resolve(
            errorResult(
              entry.command,
              'INTERNAL_ERROR',
              'Malformed response received from the connected browser page.',
            ),
          );
        }
      }
    });

    socket.on('close', () => {
      this.clients.delete(clientId);
      for (const [reqId, entry] of this.pending.entries()) {
        if (entry.clientId === clientId) {
          this.pending.delete(reqId);
          clearTimeout(entry.timer);
          entry.resolve(
            errorResult(
              entry.command,
              'NO_CONNECTED_CLIENT',
              'The connected browser page disconnected while executing the command.',
              { hint: 'Keep VRM Playground open in your browser and retry.' },
            ),
          );
        }
      }
    });

    socket.on('error', () => {
      // Handled by close event
    });
  }

  private sendJson(socket: WebSocket, payload: unknown): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }

  private broadcastBridgeStatus(): void {
    const payload = {
      type: 'bridge:status',
      paired: true,
      aiConnected: this.isAiConnected(),
    };
    for (const client of this.clients.values()) {
      this.sendJson(client.socket, payload);
    }
  }

  public getClientCount(): number {
    return this.clients.size;
  }

  public async listClients(): Promise<ConnectedClientInfo[]> {
    return Array.from(this.clients.values())
      .sort((a, b) => b.lastActiveMs - a.lastActiveMs)
      .map(({ clientId, device, viewport, userAgent, connectedAt, lastActiveAt }) => ({
        clientId,
        device,
        viewport,
        userAgent,
        connectedAt,
        lastActiveAt,
      }));
  }

  private pickClient(clientId?: string): InternalClient | null {
    if (clientId) {
      const exact = this.clients.get(clientId);
      if (exact && exact.socket.readyState === WebSocket.OPEN) return exact;
      return null;
    }
    let best: InternalClient | null = null;
    for (const client of this.clients.values()) {
      if (client.socket.readyState !== WebSocket.OPEN) continue;
      if (!best || client.lastActiveMs > best.lastActiveMs) {
        best = client;
      }
    }
    return best;
  }

  public async loadLocalFile(
    filePath: string,
    options?: { clientId?: string },
  ): Promise<CommandResult> {
    this.markAiActivity();
    const readRes = await readLocalVrmFile(filePath);
    if (!readRes.ok) {
      return errorResult('model.load', 'FILE_ERROR', readRes.message, {
        hint: readRes.hint,
      });
    }
    return await this.dispatch(
      'model.load',
      {
        source: 'buffer',
        fileName: readRes.data.fileName,
        base64: readRes.data.base64,
      },
      { clientId: options?.clientId, timeoutMs: 60_000 },
    );
  }

  public async loadLocalAnimationFile(
    filePath: string,
    options?: { clientId?: string; autoPlay?: boolean },
  ): Promise<CommandResult> {
    this.markAiActivity();
    const readRes = await readLocalAnimationFile(filePath);
    if (!readRes.ok) {
      return errorResult('animation.load', 'FILE_ERROR', readRes.message, {
        hint: readRes.hint,
      });
    }
    return await this.dispatch(
      'animation.load',
      {
        source: 'buffer',
        fileName: readRes.data.fileName,
        base64: readRes.data.base64,
        autoPlay: options?.autoPlay ?? true,
      },
      { clientId: options?.clientId, timeoutMs: 60_000 },
    );
  }

  public async loadLocalSceneObjectFile(
    filePath: string,
    options?: {
      clientId?: string;
      replaceObjectId?: string;
      extraInput?: Record<string, unknown>;
    },
  ): Promise<CommandResult> {
    this.markAiActivity();
    const command: CommandName = options?.replaceObjectId
      ? 'sceneObject.replaceMesh'
      : 'sceneObject.add';
    const readRes = await readLocalSceneObjectFile(filePath);
    if (!readRes.ok) {
      return errorResult(command, 'FILE_ERROR', readRes.message, {
        hint: readRes.hint,
      });
    }
    if (options?.replaceObjectId) {
      return await this.dispatch(
        'sceneObject.replaceMesh',
        {
          objectId: options.replaceObjectId,
          fileName: readRes.data.fileName,
          base64: readRes.data.base64,
          ...(readRes.data.mtlText ? { mtlText: readRes.data.mtlText } : {}),
        },
        { clientId: options?.clientId, timeoutMs: 60_000 },
      );
    }
    return await this.dispatch(
      'sceneObject.add',
      {
        ...(options?.extraInput ?? {}),
        source: 'buffer',
        fileName: readRes.data.fileName,
        base64: readRes.data.base64,
        ...(readRes.data.mtlText ? { mtlText: readRes.data.mtlText } : {}),
      },
      { clientId: options?.clientId, timeoutMs: 60_000 },
    );
  }

  public getRegisteredReferenceMedia(id: string): RegisteredReferenceMedia | null {
    if (!/^[a-f0-9]{24,32}$/i.test(id)) return null;
    return this.referenceMediaFiles.get(id) ?? null;
  }

  public async loadLocalReferenceMediaFile(
    filePath: string,
    options?: LoadLocalReferenceOptions,
  ): Promise<CommandResult> {
    this.markAiActivity();
    const validated = await validateLocalReferenceMediaFile(filePath);
    if (!validated.ok) {
      return errorResult('reference.load', 'FILE_ERROR', validated.message, {
        hint: validated.hint,
      });
    }

    const id = crypto.randomBytes(16).toString('hex');
    this.referenceMediaFiles.set(id, {
      ...validated.data,
      id,
      registeredAt: Date.now(),
    });
    // Keep only the most recent 16 ephemeral entries in memory
    if (this.referenceMediaFiles.size > 16) {
      const oldestKey = this.referenceMediaFiles.keys().next().value;
      if (oldestKey) this.referenceMediaFiles.delete(oldestKey);
    }

    return await this.dispatch(
      'reference.load',
      {
        url: `/api/bridge/reference-media/${id}`,
        kind: validated.data.kind,
        name: validated.data.fileName,
        isObjectUrl: false,
        ...(options?.mode !== undefined ? { mode: options.mode } : {}),
        ...(options?.opacity !== undefined ? { opacity: options.opacity } : {}),
        ...(options?.pipCorner !== undefined ? { pipCorner: options.pipCorner } : {}),
        ...(options?.pipScale !== undefined ? { pipScale: options.pipScale } : {}),
        ...(options?.pipHeightRatio !== undefined ? { pipHeightRatio: options.pipHeightRatio } : {}),
        ...(options?.pipX !== undefined ? { pipX: options.pipX } : {}),
        ...(options?.pipY !== undefined ? { pipY: options.pipY } : {}),
        ...(options?.pipOpacity !== undefined ? { pipOpacity: options.pipOpacity } : {}),
        ...(options?.zoom !== undefined ? { zoom: options.zoom } : {}),
        ...(options?.panX !== undefined ? { panX: options.panX } : {}),
        ...(options?.panY !== undefined ? { panY: options.panY } : {}),
        ...(options?.mirror !== undefined ? { mirror: options.mirror } : {}),
        ...(options?.syncEnabled !== undefined ? { syncEnabled: options.syncEnabled } : {}),
        ...(options?.offsetSec !== undefined ? { offsetSec: options.offsetSec } : {}),
        ...(options?.muted !== undefined ? { muted: options.muted } : {}),
      },
      { clientId: options?.clientId, timeoutMs: 25_000 },
    );
  }

  public async dispatch(
    command: CommandName,
    input: Record<string, unknown> = {},
    options?: { clientId?: string; timeoutMs?: number },
  ): Promise<CommandResult> {
    this.markAiActivity();

    const target = this.pickClient(options?.clientId);
    if (!target) {
      const msg = options?.clientId
        ? `Connected browser page "${options.clientId}" was not found.`
        : 'No VRM Playground browser tab is currently connected.';
      return errorResult(command, 'NO_CONNECTED_CLIENT', msg, {
        hint: 'Open http://localhost:3000/ on your PC or scan the terminal QR code on your phone.',
      });
    }

    const requestId = crypto.randomUUID();
    const timeoutMs = options?.timeoutMs ?? (command === 'model.load' ? 60_000 : 25_000);

    return await new Promise<CommandResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve(
          errorResult(
            command,
            'CLIENT_TIMEOUT',
            `Command "${command}" timed out after ${Math.round(timeoutMs / 1000)}s.`,
            {
              hint: 'Ensure the browser tab is active and not suspended in the background.',
            },
          ),
        );
      }, timeoutMs);

      this.pending.set(requestId, {
        command,
        clientId: target.clientId,
        resolve,
        timer,
      });

      this.sendJson(target.socket, {
        type: 'command:request',
        requestId,
        command,
        input,
      });
    });
  }

  public dispose(): void {
    clearInterval(this.aiSweepTimer);
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
    }
    this.pending.clear();
    for (const client of this.clients.values()) {
      client.socket.close();
    }
    this.clients.clear();
    this.wss.close();
  }
}
