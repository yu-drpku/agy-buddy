import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDockWidgetScript } from './workbench-widget.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const ESM_REQUIRE_BANNER =
  "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);";

const TARGETS = [
  // Antigravity plugin runtime bundles
  { entry: 'src/antigravity/server.ts', outfile: 'dist/server.mjs', banner: true },
  { entry: 'src/antigravity/sidecar-server.ts', outfile: 'dist/sidecar.mjs', banner: true },
  { entry: 'src/antigravity/hook-guard.ts', outfile: 'dist/hook-guard.mjs', banner: true },
  // Cross-platform Agensi.io Skill standalone zero-dependency scripts
  {
    entry: 'src/core/cli-entrypoints/inspect-buddy.ts',
    outfile: 'packages/codebuddy-cli-delegate/scripts/inspect-buddy.mjs',
    banner: false,
  },
  {
    entry: 'src/core/cli-entrypoints/run-buddy.ts',
    outfile: 'packages/codebuddy-cli-delegate/scripts/run-buddy.mjs',
    banner: false,
  },
];

for (const target of TARGETS) {
  const entryPoint = path.join(repoRoot, target.entry);
  const outfile = path.join(repoRoot, target.outfile);
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    outfile,
    minify: false,
    ...(target.banner ? { banner: { js: ESM_REQUIRE_BANNER } } : {}),
    logLevel: 'info',
  });
}

const dockWidgetOut = path.join(repoRoot, 'dist', 'dock-widget.js');
fs.mkdirSync(path.dirname(dockWidgetOut), { recursive: true });
fs.writeFileSync(dockWidgetOut, `${buildDockWidgetScript()}\n`, 'utf8');
