import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Plugin } from 'vite';
import {
  COMMAND_CONTRACT_VERSION,
  errorResult,
  isCommandName,
} from '../src/core/commands';
import { VrmBridgeHub } from './bridge';
import { createBenchMcpServer } from './mcpServer';
import { isLoopbackAddress, isTrustedLocalRequest } from './security';

interface HttpMcpSession {
  server: McpServer;
  transport: StreamableHTTPServerTransport;
}

const MAX_HTTP_BODY_BYTES = 10 * 1024 * 1024; // 10 MB for JSON-RPC / dispatch requests

async function readJsonBody(req: IncomingMessage): Promise<{ ok: true; body: unknown } | { ok: false; status: number; message: string }> {
  return await new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const finish = (res: { ok: true; body: unknown } | { ok: false; status: number; message: string }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_HTTP_BODY_BYTES) {
        finish({ ok: false, status: 413, message: 'Request body too large.' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        finish({ ok: true, body: {} });
        return;
      }
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        finish({ ok: true, body: JSON.parse(text) });
      } catch {
        finish({ ok: false, status: 400, message: 'Invalid JSON request body.' });
      }
    });

    req.on('error', () => {
      finish({ ok: false, status: 400, message: 'Failed to read request body.' });
    });
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function isInitializeMessage(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  if (Array.isArray(body)) {
    return body.some((item) => item && typeof item === 'object' && (item as { method?: unknown }).method === 'initialize');
  }
  return (body as { method?: unknown }).method === 'initialize';
}

export interface VrmBridgePluginHandle {
  plugin: Plugin;
  getPairingToken: () => string;
  hub: VrmBridgeHub;
}

export function createVrmBridgePlugin(): VrmBridgePluginHandle {
  const hub = new VrmBridgeHub();
  const mcpSessions = new Map<string, HttpMcpSession>();

  const updateSessionCount = () => {
    hub.setHttpSessionCount(mcpSessions.size);
  };

  const plugin: Plugin = {
    name: 'vrm-playground-bridge',
    configureServer(server) {
      server.httpServer?.on('upgrade', (req, socket, head) => {
        hub.handleUpgrade(req, socket, head);
      });

      server.httpServer?.on('close', () => {
        for (const session of mcpSessions.values()) {
          void session.transport.close();
          void session.server.close();
        }
        mcpSessions.clear();
        hub.dispose();
      });

      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '/';
        const parsed = new URL(rawUrl, 'http://localhost');
        const pathname = parsed.pathname;

        // 1. Public non-sensitive bridge availability probe (used by browser UI)
        if (pathname === '/api/bridge/status' && req.method === 'GET') {
          const isLocal = isLoopbackAddress(req.socket.remoteAddress);
          sendJson(res, 200, {
            available: true,
            contractVersion: COMMAND_CONTRACT_VERSION,
            requiresPairing: !isLocal,
            clientCount: hub.getClientCount(),
            aiConnected: hub.isAiConnected(),
          });
          return;
        }

        // 2. Localhost-only pairing handshake so same-PC browsers pair seamlessly without exposing token to LAN
        if (pathname === '/api/bridge/local-pair' && req.method === 'GET') {
          if (!isTrustedLocalRequest(req)) {
            sendJson(res, 403, {
              ok: false,
              error: {
                code: 'UNAUTHORIZED',
                message: 'Automatic local pairing is only allowed from localhost.',
              },
            });
            return;
          }
          sendJson(res, 200, { token: hub.pairingToken });
          return;
        }

        // 3. Localhost-only client listing (used by stdio MCP proxy)
        if (pathname === '/api/bridge/clients' && req.method === 'GET') {
          if (!isTrustedLocalRequest(req)) {
            sendJson(res, 403, errorResult('list_clients', 'UNAUTHORIZED', 'Loopback access only.'));
            return;
          }
          const clients = await hub.listClients();
          sendJson(res, 200, { ok: true, clients });
          return;
        }

        // 4. Localhost-only stdio MCP presence ping (keeps UI AI indicator accurate for stdio clients)
        if (pathname === '/api/bridge/stdio-presence' && req.method === 'POST') {
          if (!isTrustedLocalRequest(req)) {
            sendJson(res, 403, { ok: false });
            return;
          }
          const parsedBody = await readJsonBody(req);
          if (!parsedBody.ok) {
            sendJson(res, parsedBody.status, { ok: false, message: parsedBody.message });
            return;
          }
          const body = parsedBody.body as { stdioId?: unknown; connected?: unknown };
          if (typeof body.stdioId === 'string' && body.stdioId.length > 0) {
            hub.touchStdioClient(body.stdioId, body.connected !== false);
          }
          sendJson(res, 200, { ok: true, aiConnected: hub.isAiConnected() });
          return;
        }

        // 4b. Localhost-only Range-capable streaming for registered local reference videos/images
        if (pathname.startsWith('/api/bridge/reference-media/') && (req.method === 'GET' || req.method === 'HEAD')) {
          if (!isTrustedLocalRequest(req)) {
            sendJson(res, 403, errorResult('reference.load', 'UNAUTHORIZED', 'Loopback access only.'));
            return;
          }
          const mediaId = pathname.slice('/api/bridge/reference-media/'.length);
          const entry = hub.getRegisteredReferenceMedia(mediaId);
          if (!entry) {
            res.statusCode = 404;
            res.setHeader('Cache-Control', 'no-store');
            res.end('Reference media not found');
            return;
          }

          let stat: fs.Stats;
          try {
            stat = await fs.promises.stat(entry.resolvedPath);
          } catch {
            res.statusCode = 404;
            res.end('Reference media file unavailable');
            return;
          }

          const totalSize = stat.size;
          const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
          res.setHeader('Content-Type', entry.mimeType);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          res.setHeader('Cache-Control', 'no-store');

          if (rangeHeader) {
            const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
            if (!match) {
              res.statusCode = 416;
              res.setHeader('Content-Range', `bytes */${totalSize}`);
              res.end();
              return;
            }
            const start = match[1] ? Number.parseInt(match[1], 10) : 0;
            const end = match[2] ? Math.min(totalSize - 1, Number.parseInt(match[2], 10)) : totalSize - 1;
            if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
              res.statusCode = 416;
              res.setHeader('Content-Range', `bytes */${totalSize}`);
              res.end();
              return;
            }
            res.statusCode = 206;
            res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
            res.setHeader('Content-Length', String(end - start + 1));
            if (req.method === 'HEAD') {
              res.end();
              return;
            }
            const stream = fs.createReadStream(entry.resolvedPath, { start, end });
            stream.on('error', () => {
              if (!res.headersSent) res.statusCode = 500;
              res.end();
            });
            stream.pipe(res);
            return;
          }

          res.statusCode = 200;
          res.setHeader('Content-Length', String(totalSize));
          if (req.method === 'HEAD') {
            res.end();
            return;
          }
          const stream = fs.createReadStream(entry.resolvedPath);
          stream.on('error', () => {
            if (!res.headersSent) res.statusCode = 500;
            res.end();
          });
          stream.pipe(res);
          return;
        }

        // 5. Localhost-only command dispatch endpoint (used by stdio MCP server)
        if (pathname === '/api/bridge/dispatch' && req.method === 'POST') {
          if (!isTrustedLocalRequest(req)) {
            sendJson(res, 403, errorResult('dispatch', 'UNAUTHORIZED', 'Loopback access only.'));
            return;
          }
          const parsedBody = await readJsonBody(req);
          if (!parsedBody.ok) {
            sendJson(
              res,
              parsedBody.status,
              errorResult('dispatch', 'VALIDATION_ERROR', parsedBody.message),
            );
            return;
          }

          const body = parsedBody.body as {
            command?: unknown;
            input?: unknown;
            localFilePath?: unknown;
            localAnimationPath?: unknown;
            localSceneObjectPath?: unknown;
            replaceObjectId?: unknown;
            extraInput?: unknown;
            localReferencePath?: unknown;
            referenceOptions?: Record<string, unknown>;
            autoPlay?: unknown;
            clientId?: unknown;
            timeoutMs?: unknown;
          };

          const clientId = typeof body.clientId === 'string' ? body.clientId : undefined;
          const timeoutMs =
            typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
              ? Math.max(1000, Math.min(120_000, body.timeoutMs))
              : undefined;

          if (typeof body.localFilePath === 'string') {
            const result = await hub.loadLocalFile(body.localFilePath, { clientId });
            sendJson(res, 200, result);
            return;
          }

          if (typeof body.localAnimationPath === 'string') {
            const result = await hub.loadLocalAnimationFile(body.localAnimationPath, {
              clientId,
              autoPlay: typeof body.autoPlay === 'boolean' ? body.autoPlay : true,
            });
            sendJson(res, 200, result);
            return;
          }

          if (typeof body.localSceneObjectPath === 'string') {
            const result = await hub.loadLocalSceneObjectFile(body.localSceneObjectPath, {
              clientId,
              replaceObjectId:
                typeof body.replaceObjectId === 'string' ? body.replaceObjectId : undefined,
              extraInput:
                body.extraInput && typeof body.extraInput === 'object'
                  ? (body.extraInput as Record<string, unknown>)
                  : undefined,
            });
            sendJson(res, 200, result);
            return;
          }

          if (typeof body.localReferencePath === 'string') {
            const refOpts =
              body.referenceOptions && typeof body.referenceOptions === 'object'
                ? body.referenceOptions
                : {};
            const result = await hub.loadLocalReferenceMediaFile(body.localReferencePath, {
              clientId,
              mode:
                refOpts.mode === 'pip' || refOpts.mode === 'split' || refOpts.mode === 'ghost'
                  ? refOpts.mode
                  : undefined,
              opacity: typeof refOpts.opacity === 'number' ? refOpts.opacity : undefined,
              pipCorner:
                refOpts.pipCorner === 'top-left' ||
                refOpts.pipCorner === 'top-right' ||
                refOpts.pipCorner === 'bottom-left' ||
                refOpts.pipCorner === 'bottom-right'
                  ? refOpts.pipCorner
                  : undefined,
              pipScale: typeof refOpts.pipScale === 'number' ? refOpts.pipScale : undefined,
              pipHeightRatio:
                typeof refOpts.pipHeightRatio === 'number' || refOpts.pipHeightRatio === null
                  ? refOpts.pipHeightRatio
                  : undefined,
              pipX:
                typeof refOpts.pipX === 'number' || refOpts.pipX === null
                  ? refOpts.pipX
                  : undefined,
              pipY:
                typeof refOpts.pipY === 'number' || refOpts.pipY === null
                  ? refOpts.pipY
                  : undefined,
              pipOpacity: typeof refOpts.pipOpacity === 'number' ? refOpts.pipOpacity : undefined,
              zoom: typeof refOpts.zoom === 'number' ? refOpts.zoom : undefined,
              panX: typeof refOpts.panX === 'number' ? refOpts.panX : undefined,
              panY: typeof refOpts.panY === 'number' ? refOpts.panY : undefined,
              mirror: typeof refOpts.mirror === 'boolean' ? refOpts.mirror : undefined,
              syncEnabled: typeof refOpts.syncEnabled === 'boolean' ? refOpts.syncEnabled : undefined,
              offsetSec: typeof refOpts.offsetSec === 'number' ? refOpts.offsetSec : undefined,
              muted: typeof refOpts.muted === 'boolean' ? refOpts.muted : undefined,
            });
            sendJson(res, 200, result);
            return;
          }

          if (typeof body.command !== 'string' || !isCommandName(body.command)) {
            sendJson(
              res,
              400,
              errorResult(
                String(body.command ?? 'unknown'),
                'UNKNOWN_COMMAND',
                `Unknown or missing command "${String(body.command ?? '')}".`,
              ),
            );
            return;
          }

          const input =
            body.input && typeof body.input === 'object' && !Array.isArray(body.input)
              ? (body.input as Record<string, unknown>)
              : {};

          const result = await hub.dispatch(body.command, input, { clientId, timeoutMs });
          sendJson(res, 200, result);
          return;
        }

        // 6. Localhost-only MCP Streamable HTTP endpoint (/mcp)
        if (pathname === '/mcp') {
          if (!isTrustedLocalRequest(req)) {
            sendJson(res, 403, {
              jsonrpc: '2.0',
              error: {
                code: -32001,
                message: 'MCP HTTP endpoint only accepts localhost (127.0.0.1 / ::1) requests.',
              },
              id: null,
            });
            return;
          }

          const sessionIdHeader = req.headers['mcp-session-id'];
          const sessionId =
            typeof sessionIdHeader === 'string' && sessionIdHeader.trim().length > 0
              ? sessionIdHeader.trim()
              : undefined;

          if (req.method === 'POST') {
            const parsedBody = await readJsonBody(req);
            if (!parsedBody.ok) {
              sendJson(res, parsedBody.status, {
                jsonrpc: '2.0',
                error: { code: -32700, message: parsedBody.message },
                id: null,
              });
              return;
            }

            if (sessionId) {
              const existing = mcpSessions.get(sessionId);
              if (!existing) {
                sendJson(res, 404, {
                  jsonrpc: '2.0',
                  error: { code: -32001, message: 'Unknown or expired MCP session ID.' },
                  id: null,
                });
                return;
              }
              await existing.transport.handleRequest(req, res, parsedBody.body);
              return;
            }

            if (isInitializeMessage(parsedBody.body)) {
              const mcpServer = createBenchMcpServer(hub);
              const transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: () => crypto.randomUUID(),
                onsessioninitialized: (sid) => {
                  mcpSessions.set(sid, { server: mcpServer, transport });
                  updateSessionCount();
                },
                onsessionclosed: (sid) => {
                  mcpSessions.delete(sid);
                  updateSessionCount();
                },
              });
              transport.onclose = () => {
                if (transport.sessionId) {
                  mcpSessions.delete(transport.sessionId);
                  updateSessionCount();
                }
              };
              await mcpServer.connect(transport);
              await transport.handleRequest(req, res, parsedBody.body);
              return;
            }

            // Stateless single-request fallback (for simple clients sending tool calls without session init)
            const statelessServer = createBenchMcpServer(hub);
            const statelessTransport = new StreamableHTTPServerTransport({
              sessionIdGenerator: undefined,
            });
            await statelessServer.connect(statelessTransport);
            res.on('close', () => {
              void statelessTransport.close();
              void statelessServer.close();
            });
            await statelessTransport.handleRequest(req, res, parsedBody.body);
            return;
          }

          if (req.method === 'GET' || req.method === 'DELETE') {
            if (!sessionId || !mcpSessions.has(sessionId)) {
              sendJson(res, 400, {
                jsonrpc: '2.0',
                error: { code: -32000, message: 'Valid mcp-session-id header required.' },
                id: null,
              });
              return;
            }
            const existing = mcpSessions.get(sessionId)!;
            await existing.transport.handleRequest(req, res);
            if (req.method === 'DELETE') {
              mcpSessions.delete(sessionId);
              updateSessionCount();
            }
            return;
          }

          res.statusCode = 405;
          res.setHeader('Allow', 'GET, POST, DELETE');
          res.end('Method Not Allowed');
          return;
        }

        next();
      });
    },
  };

  return {
    plugin,
    getPairingToken: () => hub.pairingToken,
    hub,
  };
}
