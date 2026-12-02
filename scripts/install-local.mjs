import { deployPluginLocal } from './deploy-plugin.mjs';

try {
  const result = deployPluginLocal();
  console.log(`[install-local] Installed ${result.fileCount} files to: ${result.targetDir}`);
  console.log('[install-local] Zero runtime node_modules required (self-contained dist/*.mjs).');
  console.log('[install-local] Tip: run "node scripts/setup.mjs" to also mount the in-window quick widget.');
} catch (err) {
  console.error(`[install-local] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
