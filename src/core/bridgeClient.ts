import type { BenchCommandExecutor } from './commandExecutor';
import { useBenchStore } from './store';

const SESSION_KEY = 'vrm-playground-session';
const LOCAL_BRIDGE_ORIGIN = 'http://127.0.0.1:3000';

interface BridgeStatusResponse {
  available?: boolean;
  requiresPairing?: boolean;
  hosted?: boolean;
  aiConnected?: boolean;
}

function consumePairTokenFromUrl(): string | null {
  try {
    const url = new URL(window.location.href);
    const pair = url.searchParams.get('pair')?.trim();
    if (!pair) return null;
    url.searchParams.delete('pair');
    const cleanUrl = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(window.history.state, '', cleanUrl);
    return pair;
  } catch {
    return null;
  }
}

function detectDeviceKind(): 'phone' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  return coarse || Math.min(window.innerWidth, window.innerHeight) < 768 ? 'phone' : 'desktop';
}

export class BenchBridgeClient {
  private readonly executor: BenchCommandExecutor;
  private socket: WebSocket | null = null;
  private token: string | null = null;
  private disposed = false;
  private welcomed = false;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private hosted = false;
  private localOrigin = '';

  constructor(executor: BenchCommandExecutor) {
    this.executor = executor;
  }

  public async start(): Promise<void> {
    if (this.disposed) return;

    const urlToken = consumePairTokenFromUrl();
    if (urlToken) {
      this.token = urlToken;
    }

    const status = await this.probeBridgeStatus();
    if (this.disposed) return;

    if (!status?.available) {
      useBenchStore.getState().setBridgeStatus('unavailable');
      return;
    }

    if (status.hosted) {
      // Hosted: prefer a local bridge on 127.0.0.1:3000 if running (full file access),
      // otherwise connect anonymously to the cloud Durable Object session.
      const switched = await this.tryConnectLocalOrigin();
      if (this.disposed || switched) return;

      this.connectCloudSession();
      return;
    }

    this.localOrigin = '';
    this.hosted = false;
    useBenchStore.getState().setBridgeMode('local');
    useBenchStore.getState().setLocalBridgeAvailable(true);

    if (!this.token) {
      if (!status.requiresPairing) {
        const localToken = await this.fetchLocalPairToken('');
        if (this.disposed) return;
        if (localToken) {
          this.token = localToken;
          useBenchStore.getState().setBridgeMcpUrl(`${window.location.origin}/mcp`);
        }
      }
    }

    if (!this.token) {
      useBenchStore.getState().setBridgeStatus('pairing_required');
      return;
    }

    this.connectSocket();
  }

  public submitPairingCode(code: string): void {
    const cleaned = code.trim().toUpperCase();
    if (!cleaned) {
      useBenchStore
        .getState()
        .setBridgeStatus('pairing_required', 'Enter the pairing code.');
      return;
    }
    this.token = cleaned;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.connectSocket();
  }

  public async recheckLocalBridge(): Promise<boolean> {
    if (this.disposed) return false;
    this.clearReconnectTimer();
    this.closeSocketOnly();
    const ok = await this.tryConnectLocalOrigin();
    if (!ok && !this.disposed) {
      this.connectCloudSession();
    }
    return ok;
  }

  public useCloudBridge(): void {
    if (this.disposed) return;
    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.connectCloudSession();
  }

  public regenerateCloudSession(): void {
    if (this.disposed) return;
    try {
      window.localStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage errors
    }
    this.token = '';
    this.reconnectAttempt = 0;
    useBenchStore.getState().setBridgeMcpUrl(null);
    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.connectCloudSession();
  }

  private connectCloudSession(): void {
    this.localOrigin = '';
    this.hosted = true;
    useBenchStore.getState().setLocalBridgeAvailable(false);
    useBenchStore.getState().setBridgeMode('cloud');
    try {
      this.token = window.localStorage.getItem(SESSION_KEY) ?? '';
    } catch {
      this.token = '';
    }
    this.connectSocket();
  }

  private async tryConnectLocalOrigin(): Promise<boolean> {
    const localStatus = await this.probeBridgeStatus(LOCAL_BRIDGE_ORIGIN, 1200);
    if (this.disposed || !localStatus?.available || localStatus.hosted) return false;
    const localToken = await this.fetchLocalPairToken(LOCAL_BRIDGE_ORIGIN);
    if (this.disposed || !localToken) return false;
    this.localOrigin = LOCAL_BRIDGE_ORIGIN;
    this.hosted = false;
    this.token = localToken;
    useBenchStore.getState().setLocalBridgeAvailable(true);
    useBenchStore.getState().setBridgeMode('local');
    useBenchStore.getState().setBridgeMcpUrl(`${LOCAL_BRIDGE_ORIGIN}/mcp`);
    this.connectSocket();
    return true;
  }

  private async probeBridgeStatus(origin = '', timeoutMs = 4000): Promise<BridgeStatusResponse | null> {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetch(`${origin}/api/bridge/status`, {
        cache: 'no-store',
        signal: controller?.signal,
      });
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.includes('application/json')) return null;
      return (await response.json()) as BridgeStatusResponse;
    } catch {
      return null;
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  private async fetchLocalPairToken(origin = ''): Promise<string | null> {
    try {
      const response = await fetch(`${origin}/api/bridge/local-pair`, { cache: 'no-store' });
      if (!response.ok) return null;
      const payload = (await response.json()) as { token?: unknown };
      return typeof payload.token === 'string' && payload.token.length > 0 ? payload.token : null;
    } catch {
      return null;
    }
  }

  private connectSocket(): void {
    if (this.disposed || (!this.token && !this.hosted)) return;

    useBenchStore.getState().setBridgeStatus('connecting');
    this.welcomed = false;

    const wsBase = this.localOrigin
      ? this.localOrigin.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    const wsParam = this.hosted ? 's' : 'pair';
    const wsUrl = `${wsBase}/ws?${wsParam}=${encodeURIComponent(this.token ?? '')}`;

    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      useBenchStore.getState().setBridgeStatus('unavailable');
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.disposed || this.socket !== ws) return;
      this.reconnectAttempt = 0;
      ws.send(
        JSON.stringify({
          type: 'hello',
          device: detectDeviceKind(),
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
          },
        }),
      );
    };

    ws.onmessage = (event) => {
      if (this.disposed || this.socket !== ws) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'bridge:welcome' || msg.type === 'bridge:status') {
        this.welcomed = true;
        if (msg.type === 'bridge:welcome' && typeof msg.mcpUrl === 'string') {
          useBenchStore.getState().setBridgeMcpUrl(msg.mcpUrl);
          if (typeof msg.sessionId === 'string') {
            this.token = msg.sessionId;
            try {
              window.localStorage.setItem(SESSION_KEY, msg.sessionId);
            } catch {
              // Storage unavailable; session lasts until the tab closes
            }
          }
        }
        const aiConnected = Boolean(msg.aiConnected);
        useBenchStore.getState().setBridgeStatus(aiConnected ? 'ai_connected' : 'paired');
        return;
      }

      if (
        msg.type === 'command:request' &&
        typeof msg.requestId === 'string' &&
        typeof msg.command === 'string'
      ) {
        const requestId = msg.requestId;
        const command = msg.command;
        const input = msg.input ?? {};
        void this.executor.execute(command, input, { source: 'ai' }).then((result) => {
          if (this.disposed || ws.readyState !== WebSocket.OPEN) return;
          ws.send(
            JSON.stringify({
              type: 'command:response',
              requestId,
              result,
            }),
          );
        });
      }
    };

    ws.onclose = () => {
      if (this.disposed || this.socket !== ws) return;
      this.socket = null;

      if (!this.welcomed && this.localOrigin) {
        // Local bridge rejected or vanished -> fall back to cloud session
        this.connectCloudSession();
        return;
      }
      if (!this.welcomed && this.hosted) {
        useBenchStore.getState().setBridgeStatus('unavailable');
        this.reconnectTimer = window.setTimeout(() => {
          if (!this.disposed) this.connectSocket();
        }, 5000);
        return;
      }
      if (!this.welcomed) {
        // Rejected before welcome -> pairing code invalid or expired
        this.token = null;
        useBenchStore
          .getState()
          .setBridgeStatus('pairing_required', 'Pairing code was rejected. Check the code and try again.');
        return;
      }

      // Previously paired connection dropped -> quietly retry
      useBenchStore.getState().setBridgeStatus('connecting');
      const delay = Math.min(10_000, 1500 * Math.pow(1.6, this.reconnectAttempt));
      this.reconnectAttempt += 1;
      this.reconnectTimer = window.setTimeout(() => {
        if (!this.disposed) {
          void this.reconnectAfterDrop();
        }
      }, delay);
    };

    ws.onerror = () => {
      // Handled via onclose
    };
  }

  private async reconnectAfterDrop(): Promise<void> {
    const status = await this.probeBridgeStatus(this.localOrigin);
    if (this.disposed) return;
    if (!status?.available) {
      if (this.localOrigin) {
        this.connectCloudSession();
        return;
      }
      useBenchStore.getState().setBridgeStatus('unavailable');
      return;
    }
    if (this.hosted) {
      this.connectSocket();
      return;
    }
    if (!status.requiresPairing) {
      // Dev server may have restarted with a fresh in-memory pairing token on localhost
      const freshLocal = await this.fetchLocalPairToken(this.localOrigin);
      if (freshLocal) {
        this.token = freshLocal;
      }
    }
    if (this.token) {
      this.connectSocket();
    } else {
      useBenchStore.getState().setBridgeStatus('pairing_required');
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocketOnly(): void {
    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    this.closeSocketOnly();
  }
}
