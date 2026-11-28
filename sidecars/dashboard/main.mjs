#!/usr/bin/env node
import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBuddySidecarServer } from '../../dist/sidecar.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_JSON_PATH = resolve(__dirname, '..', '..', 'plugin.json');
const SIDECAR_BUNDLE_PATH = resolve(__dirname, '..', '..', 'dist', 'sidecar.mjs');
const UPDATE_POLL_INTERVAL_MS = 2500;

function readDiskVersion(filePath) {
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return typeof parsed?.version === 'string' ? parsed.version.trim() : '';
  } catch {
    return '';
  }
}

function readMtimeMs(filePath) {
  try {
    return statSync(filePath).mtimeMs;
  } catch {
    return 0;
  }
}

function isMainEntry() {
  try {
    if (!process.argv[1]) return false;
    const entryHref = pathToFileURL(resolve(process.argv[1])).href;
    if (process.platform === 'win32') {
      return import.meta.url.toLowerCase() === entryHref.toLowerCase();
    }
    return import.meta.url === entryHref;
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  const instance = await createBuddySidecarServer();
  const bootVersion = readDiskVersion(PLUGIN_JSON_PATH);
  const bootMtime = readMtimeMs(SIDECAR_BUNDLE_PATH);
  console.log(`[agy-buddy/dashboard] listening on ${instance.origin} (pid=${process.pid})`);

  let closing = false;
  let watchTimer = null;

  const shutdown = (exitCode = 0) => {
    if (closing) return;
    closing = true;
    if (watchTimer) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
    instance.close().finally(() => process.exit(exitCode));
  };

  watchTimer = setInterval(() => {
    if (closing) return;
    const currentVersion = readDiskVersion(PLUGIN_JSON_PATH);
    const currentMtime = readMtimeMs(SIDECAR_BUNDLE_PATH);
    const versionChanged = Boolean(bootVersion && currentVersion && currentVersion !== bootVersion);
    const bundleChanged = Boolean(bootMtime > 0 && currentMtime > 0 && currentMtime !== bootMtime);
    if (versionChanged || bundleChanged) {
      console.log('[agy-buddy/dashboard] detected disk update; exiting for host restart_policy reload');
      shutdown(1);
    }
  }, UPDATE_POLL_INTERVAL_MS);
  watchTimer.unref?.();

  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));
}
