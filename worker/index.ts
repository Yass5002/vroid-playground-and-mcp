import { BridgeDO, type Env } from './BridgeDO';

export { BridgeDO };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/ws' || pathname === '/mcp' || pathname === '/api/bridge/status') {
      // Single bridge instance: every paired tab and the MCP endpoint meet in one Durable Object.
      return env.BRIDGE.get(env.BRIDGE.idFromName('main')).fetch(request);
    }
    if (pathname.startsWith('/api/bridge/')) {
      // Local-only helpers (auto-pair, reference-media files) do not exist on the hosted bridge.
      return Response.json(
        { ok: false, error: { code: 'UNAVAILABLE', message: 'Not available on the hosted bridge.' } },
        { status: 404 },
      );
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
