#!/usr/bin/env node
/**
 * Standalone local bridge: `npx -y vrm-playground-mcp`.
 *
 * - Serves the bridge (/ws, /mcp, /api/bridge/*) and the built app on http://127.0.0.1:<port>.
 * - Lets the hosted page (https://vroid.wtf.mom) detect and use this bridge (CORS allow-list).
 * - When launched by an MCP client (stdin is a pipe) it also speaks stdio MCP in-process, with
 *   full local file access. If the port is already taken it proxies to the running bridge instead.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createVrmBridgePlugin } from './bridgePlugin';
import { createBenchMcpServer } from './mcpServer';
import { ALLOWED_WEB_ORIGINS, isAllowedWebOrigin } from './security';

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const port = Number(argValue('--port') ?? process.env.VRM_BENCH_PORT ?? 3000);
const stdioMode = args.includes('--stdio') || (!args.includes('--no-stdio') && !process.stdin.isTTY);

// In stdio mode stdout is reserved for JSON-RPC.
const log = (msg: string) => process.stderr.write(`[vrm-playground-mcp] ${msg}\n`);

if (args.includes('--help') || args.includes('-h')) {
  log('Usage: vrm-playground-mcp [--port 3000] [--stdio | --no-stdio]');
  process.exit(0);
}

async function main(): Promise<void> {
  const handle = createVrmBridgePlugin();
  const app = express();
  const server = http.createServer(app);

  // CORS for the hosted page only (plus Private Network Access preflight).
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin && isAllowedWebOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'content-type');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
    }
    next();
  });

  // Reuse the exact middleware/upgrade handlers used by the Vite dev server.
  (handle.plugin.configureServer as unknown as (s: unknown) => void)({
    httpServer: server,
    middlewares: app,
  });

  const distDir = path.resolve(__dirname, '..', 'dist');
  if (fs.existsSync(path.join(distDir, 'index.html'))) {
    app.use(express.static(distDir));
    app.use((_req, res) => res.sendFile(path.join(distDir, 'index.html')));
  }

  const listening = await new Promise<boolean>((resolve) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') resolve(false);
      else {
        log(`Server error: ${err.message}`);
        process.exit(1);
      }
    });
    server.listen(port, '127.0.0.1', () => resolve(true));
  });

  if (!listening) {
    if (stdioMode) {
      log(`Port ${port} is busy; attaching to the bridge already running there.`);
      process.env.VRM_BENCH_URL ??= `http://127.0.0.1:${port}`;
      await import('./mcp-stdio');
      return;
    }
    log(`Port ${port} is already in use (is the bridge already running?). Use --port.`);
    process.exit(1);
  }

  log(`Bridge running at http://127.0.0.1:${port}  (MCP HTTP: http://127.0.0.1:${port}/mcp)`);
  log(`Open ${ALLOWED_WEB_ORIGINS[0] ?? `http://localhost:${port}`} or http://localhost:${port}; the page detects this bridge automatically.`);
  log(`Pairing code (only needed from another device): ${handle.getPairingToken()}`);

  if (stdioMode) {
    const mcp = createBenchMcpServer(handle.hub);
    await mcp.connect(new StdioServerTransport());
    log('MCP stdio ready.');
    const stdioId = `stdio-${process.pid}`;
    handle.hub.touchStdioClient(stdioId, true);
    const beat = setInterval(() => handle.hub.touchStdioClient(stdioId, true), 15_000);
    beat.unref();
    process.stdin.on('end', () => process.exit(0));
  }
  const stop = () => {
    handle.hub.dispose();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  log(`Fatal error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
