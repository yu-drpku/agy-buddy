import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from './shared-store.js';

function isInstalledPluginDir(pluginRoot: string): boolean {
  if (!pluginRoot) return false;
  if (fs.existsSync(path.join(pluginRoot, '.git'))) return false;
  if (fs.existsSync(path.join(pluginRoot, 'node_modules'))) return false;
  const parentName = path.basename(path.dirname(pluginRoot)).toLowerCase();
  return Boolean(process.env.PLUGIN_ROOT) || parentName === 'plugins';
}

/**
 * On Windows, Antigravity's sidecar runner fails when `sidecar.json` declares bare `"command": "node"`.
 * When running from an installed plugin directory (never a git/dev checkout), this atomically patches
 * the installed `sidecars/dashboard/sidecar.json` to use the verified `node.exe` `process.execPath`
 * so both local installs and GitHub/AGY-Market installs self-heal with zero host modifications.
 */
export function ensureWindowsSidecarNodePath(
  pluginRoot: string,
): { updated: boolean; command?: string } {
  try {
    if (process.platform !== 'win32') {
      return { updated: false };
    }
    if (!isInstalledPluginDir(pluginRoot)) {
      return { updated: false };
    }
    if (
      path.basename(process.execPath).toLowerCase() !== 'node.exe' ||
      !fs.existsSync(process.execPath)
    ) {
      return { updated: false };
    }

    const sidecarJsonPath = path.join(pluginRoot, 'sidecars', 'dashboard', 'sidecar.json');
    if (!fs.existsSync(sidecarJsonPath)) {
      return { updated: false };
    }

    const parsed = JSON.parse(fs.readFileSync(sidecarJsonPath, 'utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || parsed.command !== 'node') {
      return { updated: false };
    }

    parsed.command = process.execPath;
    writeJsonAtomic(sidecarJsonPath, parsed);
    return { updated: true, command: process.execPath };
  } catch {
    return { updated: false };
  }
}
