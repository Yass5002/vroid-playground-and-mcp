// Builds the publishable npm package into ./npm-pkg (run `npm run build` first for the app).
import { build } from 'esbuild';
import fs from 'node:fs';

const root = JSON.parse(fs.readFileSync('package.json', 'utf8'));
fs.rmSync('npm-pkg', { recursive: true, force: true });
fs.mkdirSync('npm-pkg/bin', { recursive: true });
await build({
  entryPoints: ['server/cli.ts'],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: 'npm-pkg/bin/cli.cjs',
  logLevel: 'warning',
});
fs.chmodSync('npm-pkg/bin/cli.cjs', 0o755);
if (fs.existsSync('dist')) fs.cpSync('dist', 'npm-pkg/dist', { recursive: true });
fs.copyFileSync('README.md', 'npm-pkg/README.md');
fs.writeFileSync(
  'npm-pkg/package.json',
  JSON.stringify(
    {
      name: 'vrm-playground-mcp',
      version: root.version === '0.0.0' ? '0.1.0' : root.version,
      description:
        'Local MCP server and bridge for VRM Playground — inspect, pose, animate, retarget FBX/VRMA, and screenshot VRM 0.x/1.0 avatars in a live Three.js viewport with full local file access.',
      homepage: 'https://vroid.wtf.mom',
      bugs: { url: 'https://github.com/Yass5002/vroid-playground-and-mcp/issues' },
      bin: { 'vrm-playground-mcp': 'bin/cli.cjs' },
      files: ['bin', 'dist', 'README.md'],
      engines: { node: '>=20' },
      license: 'MIT',
      repository: { type: 'git', url: 'git+https://github.com/Yass5002/vroid-playground-and-mcp.git' },
      keywords: [
        'mcp',
        'model-context-protocol',
        'vrm',
        'vroid',
        'threejs',
        'three-vrm',
        'vrma',
        'fbx',
        'retargeting',
        'avatar',
        '3d',
        'animation',
        'ai-agent',
      ],
    },
    null,
    2,
  ),
);
console.log('Built npm-pkg/');
