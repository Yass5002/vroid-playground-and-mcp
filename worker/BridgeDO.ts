import { DurableObject } from 'cloudflare:workers';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  COMMAND_CONTRACT_VERSION,
  errorResult,
  type CommandName,
  type CommandResult,
} from '../src/core/commands';
import type {
  BridgeDispatchClient,
  ConnectedClientInfo,
  LoadLocalReferenceOptions,
} from '../server/bridge';
import { createBenchMcpServer } from '../server/mcpServer';

export interface Env {
  ASSETS: Fetcher;
  BRIDGE: DurableObjectNamespace<BridgeDO>;
  /** Pairing code a browser tab must present on /ws (short, typed on a phone). */
  VRM_BENCH_TOKEN: string;
  /** Bearer token an MCP client must present on /mcp. */
  MCP_TOKEN: string;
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
const REMOTE_FILE_HINT =
  'This is the hosted bridge: it has no local filesystem. Use a url or base64 buffer source, or open the app on a browser and load the file there.';

/**
 * One Durable Object instance holds every paired browser tab and serves the MCP endpoint,
 * so MCP tool calls are relayed to a live tab exactly like the local Node bridge does.
 */
export class BridgeDO extends DurableObject<Env> implements BridgeDispatchClient {
  private readonly clients = new Map<string, InternalClient>();
  private readonly pending = new Map<string, PendingCommand>();
  private lastAiActivityMs = 0;
  private failures = new Map<string, { count: number; until: number }>();

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/ws') return this.handleWs(request, url);
    if (url.pathname === '/mcp') return this.handleMcp(request);
    if (url.pathname === '/api/bridge/status') {
      return Response.json({
        available: true,
        contractVersion: COMMAND_CONTRACT_VERSION,
        requiresPairing: true,
        clientCount: this.clients.size,
        aiConnected: this.isAiConnected(),
      });
    }
    return new Response('Not found', { status: 404 });
  }

  // ---------------------------------------------------------------- browser WS
  private handleWs(request: Request, url: URL): Response {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    const now = Date.now();
    const fail = this.failures.get(ip);
    if (fail && fail.count >= 12 && fail.until > now) {
      return new Response('Too many attempts', { status: 429 });
    }
    const candidate = (url.searchParams.get('pair') ?? '').trim().toUpperCase();
    const expected = (this.env.VRM_BENCH_TOKEN ?? '').trim().toUpperCase();
    if (!expected || !timingSafeEqual(candidate, expected)) {
      const next = fail && fail.until > now ? fail.count + 1 : 1;
      this.failures.set(ip, { count: next, until: now + 60_000 });
      return new Response('Unauthorized', { status: 401 });
    }
    this.failures.delete(ip);

    const pair = new WebSocketPair();
    const [clientSide, socket] = [pair[0], pair[1]];
    socket.accept();
    this.registerClient(socket, request.headers.get('user-agent') ?? '');
    return new Response(null, { status: 101, webSocket: clientSide });
  }

  private registerClient(socket: WebSocket, userAgent: string): void {
    const clientId = `page-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const client: InternalClient = {
      clientId,
      device: /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) ? 'phone' : 'desktop',
      viewport: { width: 0, height: 0 },
      userAgent,
      connectedAt: nowIso,
      lastActiveAt: nowIso,
      lastActiveMs: Date.now(),
      socket,
    };
    this.clients.set(clientId, client);
    this.send(socket, {
      type: 'bridge:welcome',
      clientId,
      contractVersion: COMMAND_CONTRACT_VERSION,
      paired: true,
      aiConnected: this.isAiConnected(),
    });

    socket.addEventListener('message', (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(typeof event.data === 'string' ? event.data : '') as Record<string, unknown>;
      } catch {
        return;
      }
      client.lastActiveMs = Date.now();
      client.lastActiveAt = new Date(client.lastActiveMs).toISOString();

      if (msg.type === 'hello') {
        if (msg.device === 'phone' || msg.device === 'desktop') client.device = msg.device;
        const vp = msg.viewport as { width?: unknown; height?: unknown } | undefined;
        if (vp && typeof vp.width === 'number' && typeof vp.height === 'number') {
          client.viewport = { width: Math.round(vp.width), height: Math.round(vp.height) };
        }
        return;
      }
      if (msg.type === 'command:response' && typeof msg.requestId === 'string') {
        const entry = this.pending.get(msg.requestId);
        if (!entry) return;
        this.pending.delete(msg.requestId);
        clearTimeout(entry.timer);
        const result = msg.result as CommandResult | undefined;
        entry.resolve(
          result && typeof result === 'object' && 'ok' in result
            ? result
            : errorResult(
                entry.command,
                'INTERNAL_ERROR',
                'Malformed response received from the connected browser page.',
              ),
        );
      }
    });

    const onClose = () => {
      this.clients.delete(clientId);
      for (const [reqId, entry] of this.pending) {
        if (entry.clientId !== clientId) continue;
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
    };
    socket.addEventListener('close', onClose);
    socket.addEventListener('error', onClose);
  }

  private send(socket: WebSocket, payload: unknown): void {
    try {
      socket.send(JSON.stringify(payload));
    } catch {
      // closed; cleanup handled by close event
    }
  }

  private isAiConnected(): boolean {
    return this.lastAiActivityMs > 0 && Date.now() - this.lastAiActivityMs <= AI_ACTIVITY_TTL_MS;
  }

  private broadcastStatus(): void {
    const payload = { type: 'bridge:status', paired: true, aiConnected: this.isAiConnected() };
    for (const c of this.clients.values()) this.send(c.socket, payload);
  }

  private markAiActivity(): void {
    const was = this.isAiConnected();
    this.lastAiActivityMs = Date.now();
    if (!was) {
      this.broadcastStatus();
      setTimeout(() => this.broadcastStatus(), AI_ACTIVITY_TTL_MS + 1_000);
    }
  }

  // ----------------------------------------------------------------------- MCP
  private async handleMcp(request: Request): Promise<Response> {
    const auth = request.headers.get('authorization') ?? '';
    const expected = this.env.MCP_TOKEN ?? '';
    const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!expected || !timingSafeEqual(given, expected)) {
      return new Response(JSON.stringify({ error: 'Unauthorized: Bearer token required.' }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer' },
      });
    }
    // Stateless: a fresh server+transport per request; tab state lives in this DO.
    const server = createBenchMcpServer(this);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    this.markAiActivity();
    return transport.handleRequest(request);
  }

  // --------------------------------------------------------- BridgeDispatchClient
  async listClients(): Promise<ConnectedClientInfo[]> {
    return [...this.clients.values()]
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
    if (clientId) return this.clients.get(clientId) ?? null;
    let best: InternalClient | null = null;
    for (const c of this.clients.values()) {
      if (!best || c.lastActiveMs > best.lastActiveMs) best = c;
    }
    return best;
  }

  async dispatch(
    command: CommandName,
    input: Record<string, unknown> = {},
    options?: { clientId?: string; timeoutMs?: number },
  ): Promise<CommandResult> {
    this.markAiActivity();
    const target = this.pickClient(options?.clientId);
    if (!target) {
      return errorResult(
        command,
        'NO_CONNECTED_CLIENT',
        options?.clientId
          ? `Connected browser page "${options.clientId}" was not found.`
          : 'No VRM Playground browser tab is currently connected.',
        { hint: 'Open https://vroid.wtf.mom/ on your phone or PC and enter the pairing code.' },
      );
    }
    const requestId = crypto.randomUUID();
    const timeoutMs = options?.timeoutMs ?? (command === 'model.load' ? 60_000 : 25_000);
    return new Promise<CommandResult>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve(
          errorResult(
            command,
            'CLIENT_TIMEOUT',
            `Command "${command}" timed out after ${Math.round(timeoutMs / 1000)}s.`,
            { hint: 'Ensure the browser tab is active and not suspended in the background.' },
          ),
        );
      }, timeoutMs);
      this.pending.set(requestId, { command, clientId: target.clientId, resolve, timer });
      this.send(target.socket, { type: 'command:request', requestId, command, input });
    });
  }

  async loadLocalFile(): Promise<CommandResult> {
    return errorResult('model.load', 'FILE_ERROR', 'Local file paths are unavailable on the hosted bridge.', {
      hint: REMOTE_FILE_HINT,
    });
  }

  async loadLocalAnimationFile(): Promise<CommandResult> {
    return errorResult('animation.load', 'FILE_ERROR', 'Local file paths are unavailable on the hosted bridge.', {
      hint: REMOTE_FILE_HINT,
    });
  }

  async loadLocalReferenceMediaFile(
    _filePath: string,
    _options?: LoadLocalReferenceOptions,
  ): Promise<CommandResult> {
    return errorResult('reference.load', 'FILE_ERROR', 'Local file paths are unavailable on the hosted bridge.', {
      hint: REMOTE_FILE_HINT,
    });
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length || x.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
