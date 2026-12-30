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
  'This is the hosted bridge: it has no local filesystem. Use a url source (or inline json for animations), or load the file in the open page yourself.';

/**
 * One Durable Object per session (the session id is an unguessable 128-bit token that is part of
 * the MCP URL). It holds that session's browser tabs and serves its MCP endpoint, so MCP tool
 * calls are relayed to the user's own live tab exactly like the local Node bridge does.
 */
export class BridgeDO extends DurableObject<Env> implements BridgeDispatchClient {
  private readonly clients = new Map<string, InternalClient>();
  private readonly pending = new Map<string, PendingCommand>();
  private lastAiActivityMs = 0;

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/ws') return this.handleWs(request, url);
    if (url.pathname.startsWith('/mcp/')) return this.handleMcp(request);
    return new Response('Not found', { status: 404 });
  }

  // ---------------------------------------------------------------- browser WS
  private handleWs(request: Request, url: URL): Response {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }
    if (this.clients.size >= 8) return new Response('Too many tabs for this session', { status: 429 });
    const sessionId = url.searchParams.get('s') ?? '';
    const pair = new WebSocketPair();
    const [clientSide, socket] = [pair[0], pair[1]];
    socket.accept();
    this.registerClient(socket, request.headers.get('user-agent') ?? '', sessionId, `${url.origin}/mcp/${sessionId}`);
    return new Response(null, { status: 101, webSocket: clientSide });
  }

  private registerClient(socket: WebSocket, userAgent: string, sessionId: string, mcpUrl: string): void {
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
      sessionId,
      mcpUrl,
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
        { hint: 'Ask the user to keep the VRM Playground page open (it shows the connect prompt for this exact session URL).' },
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

  async loadLocalSceneObjectFile(
    _filePath: string,
    options?: {
      clientId?: string;
      replaceObjectId?: string;
      extraInput?: Record<string, unknown>;
    },
  ): Promise<CommandResult> {
    const cmd = options?.replaceObjectId ? 'sceneObject.replaceMesh' : 'sceneObject.add';
    return errorResult(cmd, 'FILE_ERROR', 'Local file paths are unavailable on the hosted bridge.', {
      hint: REMOTE_FILE_HINT,
    });
  }
}
