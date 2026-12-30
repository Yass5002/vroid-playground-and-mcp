import crypto from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  errorResult,
  type CommandName,
  type CommandResult,
} from '../src/core/commands';
import type {
  BridgeDispatchClient,
  ConnectedClientInfo,
  LoadLocalReferenceOptions,
} from './bridge';
import { createBenchMcpServer } from './mcpServer';

const BRIDGE_BASE_URL = (process.env.VRM_BENCH_URL?.trim() || 'http://127.0.0.1:3000').replace(
  /\/+$/,
  '',
);

function logErr(message: string): void {
  // Strictly write diagnostics to stderr so stdout remains pure JSON-RPC
  process.stderr.write(`[vrm-playground-mcp] ${message}\n`);
}

class LocalHttpBridgeClient implements BridgeDispatchClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  public async dispatch(
    command: CommandName,
    input: Record<string, unknown> = {},
    options?: { clientId?: string; timeoutMs?: number },
  ): Promise<CommandResult> {
    try {
      const response = await fetch(`${this.baseUrl}/api/bridge/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          command,
          input,
          clientId: options?.clientId,
          timeoutMs: options?.timeoutMs,
        }),
      });
      return (await response.json()) as CommandResult;
    } catch (err) {
      return errorResult(
        command,
        'BRIDGE_UNAVAILABLE',
        `Could not reach the VRM Playground bridge at ${this.baseUrl}.`,
        {
          cause: err instanceof Error ? err.message : String(err),
          hint: 'Start VRM Playground with "npm run dev" and open the page on your PC or phone.',
        },
      );
    }
  }

  public async loadLocalFile(
    filePath: string,
    options?: { clientId?: string },
  ): Promise<CommandResult> {
    try {
      const response = await fetch(`${this.baseUrl}/api/bridge/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localFilePath: filePath,
          clientId: options?.clientId,
        }),
      });
      return (await response.json()) as CommandResult;
    } catch (err) {
      return errorResult(
        'model.load',
        'BRIDGE_UNAVAILABLE',
        `Could not reach the VRM Playground bridge at ${this.baseUrl}.`,
        {
          cause: err instanceof Error ? err.message : String(err),
          hint: 'Start VRM Playground with "npm run dev" and open the page on your PC or phone.',
        },
      );
    }
  }

  public async loadLocalAnimationFile(
    filePath: string,
    options?: { clientId?: string; autoPlay?: boolean },
  ): Promise<CommandResult> {
    try {
      const response = await fetch(`${this.baseUrl}/api/bridge/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localAnimationPath: filePath,
          autoPlay: options?.autoPlay ?? true,
          clientId: options?.clientId,
        }),
      });
      return (await response.json()) as CommandResult;
    } catch (err) {
      return errorResult(
        'animation.load',
        'BRIDGE_UNAVAILABLE',
        `Could not reach the VRM Playground bridge at ${this.baseUrl}.`,
        {
          cause: err instanceof Error ? err.message : String(err),
          hint: 'Start VRM Playground with "npm run dev" and open the page on your PC or phone.',
        },
      );
    }
  }

  public async loadLocalReferenceMediaFile(
    filePath: string,
    options?: LoadLocalReferenceOptions,
  ): Promise<CommandResult> {
    try {
      const { clientId, ...referenceOptions } = options ?? {};
      const response = await fetch(`${this.baseUrl}/api/bridge/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localReferencePath: filePath,
          referenceOptions,
          clientId,
        }),
      });
      return (await response.json()) as CommandResult;
    } catch (err) {
      return errorResult(
        'reference.load',
        'BRIDGE_UNAVAILABLE',
        `Could not reach the VRM Playground bridge at ${this.baseUrl}.`,
        {
          cause: err instanceof Error ? err.message : String(err),
          hint: 'Start VRM Playground with "npm run dev" and open the page on your PC or phone.',
        },
      );
    }
  }

  public async loadLocalSceneObjectFile(
    filePath: string,
    options?: {
      clientId?: string;
      replaceObjectId?: string;
      extraInput?: Record<string, unknown>;
    },
  ): Promise<CommandResult> {
    try {
      const response = await fetch(`${this.baseUrl}/api/bridge/dispatch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localSceneObjectPath: filePath,
          replaceObjectId: options?.replaceObjectId,
          extraInput: options?.extraInput,
          clientId: options?.clientId,
        }),
      });
      return (await response.json()) as CommandResult;
    } catch (err) {
      return errorResult(
        options?.replaceObjectId ? 'scene.object.replaceMesh' : 'scene.object.add',
        'BRIDGE_UNAVAILABLE',
        `Could not reach the VRM Playground bridge at ${this.baseUrl}.`,
        {
          cause: err instanceof Error ? err.message : String(err),
          hint: 'Start VRM Playground with "npm run dev" and open the page on your PC or phone.',
        },
      );
    }
  }

  public async listClients(): Promise<ConnectedClientInfo[]> {
    const response = await fetch(`${this.baseUrl}/api/bridge/clients`);
    if (!response.ok) {
      throw new Error(`Bridge returned HTTP ${response.status}`);
    }
    const payload = (await response.json()) as { clients?: ConnectedClientInfo[] };
    return payload.clients ?? [];
  }

  public async sendPresence(stdioId: string, connected: boolean): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/api/bridge/stdio-presence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stdioId, connected }),
      });
    } catch {
      // Dev server may not be running yet; will retry on next heartbeat
    }
  }
}

async function main(): Promise<void> {
  const stdioId = `stdio-${crypto.randomBytes(4).toString('hex')}`;
  const bridgeClient = new LocalHttpBridgeClient(BRIDGE_BASE_URL);
  const mcpServer = createBenchMcpServer(bridgeClient);
  const transport = new StdioServerTransport();

  await mcpServer.connect(transport);
  logErr(`MCP stdio server connected (bridge: ${BRIDGE_BASE_URL})`);

  void bridgeClient.sendPresence(stdioId, true);
  const heartbeat = setInterval(() => {
    void bridgeClient.sendPresence(stdioId, true);
  }, 15_000);
  heartbeat.unref();

  const cleanup = async () => {
    clearInterval(heartbeat);
    await bridgeClient.sendPresence(stdioId, false);
    await mcpServer.close();
  };

  process.stdin.on('end', () => {
    void cleanup().finally(() => process.exit(0));
  });
  process.on('SIGINT', () => {
    void cleanup().finally(() => process.exit(0));
  });
  process.on('SIGTERM', () => {
    void cleanup().finally(() => process.exit(0));
  });
}

main().catch((err) => {
  logErr(`Fatal error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
  process.exit(1);
});
