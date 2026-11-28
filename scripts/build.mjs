import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const ESM_REQUIRE_BANNER =
  "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);";

const TARGETS = [
  { entry: 'src/server.ts', outfile: 'dist/server.mjs' },
  { entry: 'src/sidecar-server.ts', outfile: 'dist/sidecar.mjs' },
  { entry: 'src/hook-guard.ts', outfile: 'dist/hook-guard.mjs' },
];

fs.mkdirSync(path.join(repoRoot, 'dist'), { recursive: true });

for (const target of TARGETS) {
  const entryPoint = path.join(repoRoot, target.entry);
  const outfile = path.join(repoRoot, target.outfile);
  await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    outfile,
    banner: { js: ESM_REQUIRE_BANNER },
    logLevel: 'info',
  });
}
