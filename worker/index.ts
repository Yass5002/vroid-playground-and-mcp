import { COMMAND_CONTRACT_VERSION } from '../src/core/commands';
import { BridgeDO, type Env } from './BridgeDO';

export { BridgeDO };

const SESSION_RE = /^[a-f0-9]{32}$/;

function newSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function bridgeFor(env: Env, sessionId: string) {
  return env.BRIDGE.get(env.BRIDGE.idFromName(sessionId));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/bridge/status') {
      return Response.json({
        available: true,
        hosted: true,
        requiresPairing: false,
        contractVersion: COMMAND_CONTRACT_VERSION,
      });
    }

    // Browser tab: anonymous. A new tab gets a fresh session id (returned in the welcome message
    // and kept in localStorage); the id is the only secret and is part of the MCP URL.
    if (pathname === '/ws') {
      let sessionId = url.searchParams.get('s') ?? '';
      if (!SESSION_RE.test(sessionId)) sessionId = newSessionId();
      url.searchParams.set('s', sessionId);
      return bridgeFor(env, sessionId).fetch(new Request(url, request));
    }

    // MCP client: https://<host>/mcp/<sessionId> (Streamable HTTP, no headers needed).
    const mcp = pathname.match(/^\/mcp\/([a-f0-9]{32})$/);
    if (mcp) return bridgeFor(env, mcp[1]).fetch(request);
    if (pathname === '/mcp' || pathname.startsWith('/mcp/')) {
      return Response.json(
        { error: 'Open https://vroid.wtf.mom, click "Connect AI" and use the MCP URL it shows.' },
        { status: 404 },
      );
    }

    if (pathname.startsWith('/api/bridge/')) {
      return Response.json(
        { ok: false, error: { code: 'UNAVAILABLE', message: 'Not available on the hosted bridge.' } },
        { status: 404 },
      );
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
