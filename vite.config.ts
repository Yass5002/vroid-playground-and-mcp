import angular from '@analogjs/vite-plugin-angular';
import fs from 'fs';
import os from 'os';
import path from 'path';
import QRCode from 'qrcode';
import {defineConfig, type Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {createVrmBridgePlugin} from './server/bridgePlugin';

function getBestLanAddress(): string | null {
  const interfaces = os.networkInterfaces();
  const candidates: Array<{address: string; score: number}> = [];

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      const ip = entry.address;
      if (ip.startsWith('169.254.')) continue;

      let score = 0;
      if (ip.startsWith('192.168.')) score = 3;
      else if (ip.startsWith('10.')) score = 2;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) score = 1;

      candidates.push({address: ip, score});
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address ?? null;
}

function renderTerminalQr(url: string): string {
  const qr = QRCode.create(url, {errorCorrectionLevel: 'L'});
  const size = qr.modules.size;
  const margin = 2;

  const isDark = (row: number, col: number): boolean =>
    row >= 0 && row < size && col >= 0 && col < size && qr.modules.get(row, col) === 1;

  const lines: string[] = [];
  for (let r = -margin; r < size + margin; r += 2) {
    let line = '';
    for (let c = -margin; c < size + margin; c++) {
      const top = isDark(r, c);
      const bottom = r + 1 < size + margin ? isDark(r + 1, c) : false;
      if (top && bottom) line += '█';
      else if (top) line += '▀';
      else if (bottom) line += '▄';
      else line += ' ';
    }
    lines.push(`  \x1b[47m\x1b[30m${line}\x1b[0m`);
  }
  return lines.join('\n');
}

function lanQrPlugin(getPairingToken: () => string): Plugin {
  return {
    name: 'vrm-playground-lan-qr',
    configureServer(server) {
      const originalPrintUrls = server.printUrls.bind(server);
      server.printUrls = () => {
        originalPrintUrls();

        const addressInfo = server.httpServer?.address();
        const port =
          addressInfo && typeof addressInfo === 'object'
            ? addressInfo.port
            : (server.config.server.port ?? 3000);
        const protocol = server.config.server.https ? 'https' : 'http';
        const pairToken = getPairingToken();

        console.log(`\n  \x1b[1mAI / MCP Bridge\x1b[0m`);
        console.log(`  MCP HTTP:     \x1b[36mhttp://127.0.0.1:${port}/mcp\x1b[0m`);
        console.log(`  MCP stdio:    \x1b[36mnpm run mcp\x1b[0m`);
        console.log(`  Pairing code: \x1b[1m${pairToken}\x1b[0m`);

        const preferredIp = getBestLanAddress();
        const baseLanUrl = preferredIp
          ? `${protocol}://${preferredIp}:${port}/`
          : server.resolvedUrls?.network[0] ?? null;

        if (!baseLanUrl) {
          console.log('\n  Phone access: No LAN interface detected.\n');
          return;
        }

        const pairedLanUrl = `${baseLanUrl}?pair=${encodeURIComponent(pairToken)}`;
        console.log(`\n  \x1b[1mPhone Access (same Wi-Fi, pre-paired)\x1b[0m`);
        console.log(`  \x1b[36m${pairedLanUrl}\x1b[0m\n`);
        console.log(renderTerminalQr(pairedLanUrl));
        console.log('');
      };
    },
  };
}

export default defineConfig(() => {
  const bridge = createVrmBridgePlugin();

  return {
    plugins: [
      angular({
        tsconfig: path.resolve(__dirname, 'tsconfig.app.json'),
      }),
      bridge.plugin,
      lanQrPlugin(bridge.getPairingToken),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'VRM Playground',
          short_name: 'VRM Bench',
          description:
            'An offline-first, mobile-friendly Three.js test bench and debugger for VRM 0.x and 1.0 avatars.',
          theme_color: '#191919',
          background_color: '#191919',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/mcp/, /^\/ws/, /^\/api\//],
        },
        devOptions: {
          enabled: true,
          type: 'module',
          suppressWarnings: true,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      // Set DISABLE_HMR=true to turn off HMR and file watching (e.g. when an agent edits files).
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
