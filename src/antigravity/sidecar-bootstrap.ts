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

function patchHookEntryCommand(entry: unknown, nodeExe: string, hookScriptPath: string): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const obj = entry as Record<string, unknown>;
  let changed = false;

  if (typeof obj.command === 'string') {
    const trimmed = obj.command.trim();
    if (
      trimmed === 'node dist/hook-guard.mjs' ||
      trimmed === 'node ${PLUGIN_ROOT}/dist/hook-guard.mjs' ||
      trimmed === '"node" "${PLUGIN_ROOT}/dist/hook-guard.mjs"'
    ) {
      obj.command = `"${nodeExe}" "${hookScriptPath}"`;
      changed = true;
    }
  }

  if (Array.isArray(obj.hooks)) {
    for (const nested of obj.hooks) {
      if (patchHookEntryCommand(nested, nodeExe, hookScriptPath)) {
        changed = true;
      }
    }
  }

  return changed;
}

/**
 * On Windows, Antigravity's sidecar and hook runners may fail when installed manifests
 * declare bare `"command": "node"`. When running from an installed plugin directory
 * (never a git/dev checkout), this atomically binds installed `sidecar.json` and `hooks.json`
 * to the verified `node.exe` `process.execPath` and resolved script path.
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

    let anyUpdated = false;

    const sidecarJsonPath = path.join(pluginRoot, 'sidecars', 'dashboard', 'sidecar.json');
    if (fs.existsSync(sidecarJsonPath)) {
      const parsed = JSON.parse(fs.readFileSync(sidecarJsonPath, 'utf8')) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && parsed.command === 'node') {
        parsed.command = process.execPath;
        writeJsonAtomic(sidecarJsonPath, parsed);
        anyUpdated = true;
      }
    }

    const hooksJsonPath = path.join(pluginRoot, 'hooks.json');
    const hookScriptPath = path.join(pluginRoot, 'dist', 'hook-guard.mjs');
    if (fs.existsSync(hooksJsonPath) && fs.existsSync(hookScriptPath)) {
      const parsedHooks = JSON.parse(fs.readFileSync(hooksJsonPath, 'utf8')) as Record<
        string,
        unknown
      >;
      if (parsedHooks && typeof parsedHooks === 'object') {
        let hooksChanged = false;
        for (const group of Object.values(parsedHooks)) {
          if (!group || typeof group !== 'object') continue;
          for (const entries of Object.values(group as Record<string, unknown>)) {
            if (!Array.isArray(entries)) continue;
            for (const entry of entries) {
              if (patchHookEntryCommand(entry, process.execPath, hookScriptPath)) {
                hooksChanged = true;
              }
            }
          }
        }
        if (hooksChanged) {
          writeJsonAtomic(hooksJsonPath, parsedHooks);
          anyUpdated = true;
        }
      }
    }

    return anyUpdated ? { updated: true, command: process.execPath } : { updated: false };
  } catch {
    return { updated: false };
  }
}
