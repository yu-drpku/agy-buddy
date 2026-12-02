import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ASAR_INTEGRITY_BLOCK_SIZE = 4 * 1024 * 1024;

export function computeAsarIntegrity(buf) {
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(hash);
  } else {
    for (let offset = 0; offset < buf.length; offset += ASAR_INTEGRITY_BLOCK_SIZE) {
      const slice = buf.subarray(offset, Math.min(buf.length, offset + ASAR_INTEGRITY_BLOCK_SIZE));
      blocks.push(crypto.createHash('sha256').update(slice).digest('hex'));
    }
  }
  return {
    algorithm: 'SHA256',
    hash,
    blockSize: ASAR_INTEGRITY_BLOCK_SIZE,
    blocks,
  };
}

function isRegularNonSymlinkFile(filePath) {
  try {
    const st = fs.lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

/**
 * Locates Antigravity's `app.asar` across Windows, macOS, and Linux, or under `--app-dir`.
 */
export function findAntigravityAppAsar(options = {}) {
  const customAppDir = options.appDir;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const candidates = [];

  if (customAppDir) {
    const resolved = path.resolve(customAppDir);
    candidates.push(
      resolved,
      path.join(resolved, 'app.asar'),
      path.join(resolved, 'resources', 'app.asar'),
      path.join(resolved, 'Contents', 'Resources', 'app.asar'),
    );
  }

  if (process.platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(homeDir, 'AppData', 'Local');
    const progFiles = env.ProgramFiles || env.PROGRAMFILES || '';
    const progFilesX86 = env['ProgramFiles(x86)'] || '';
    candidates.push(
      path.join(localAppData, 'Programs', 'antigravity', 'resources', 'app.asar'),
      path.join(localAppData, 'Programs', 'Antigravity', 'resources', 'app.asar'),
      path.join(localAppData, 'Antigravity', 'resources', 'app.asar'),
    );
    if (progFiles) {
      candidates.push(path.join(progFiles, 'Antigravity', 'resources', 'app.asar'));
    }
    if (progFilesX86) {
      candidates.push(path.join(progFilesX86, 'Antigravity', 'resources', 'app.asar'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Antigravity.app/Contents/Resources/app.asar',
      path.join(homeDir, 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar'),
    );
  } else {
    candidates.push(
      '/usr/lib/antigravity/resources/app.asar',
      '/opt/Antigravity/resources/app.asar',
      '/opt/antigravity/resources/app.asar',
      '/usr/share/antigravity/resources/app.asar',
      path.join(homeDir, '.local', 'share', 'antigravity', 'resources', 'app.asar'),
    );
  }

  for (const candidate of candidates) {
    if (candidate && isRegularNonSymlinkFile(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Reads an ASAR archive into a mutable in-memory representation preserving all untouched bytes & metadata.
 */
export function readAsarArchive(asarPath) {
  const raw = fs.readFileSync(asarPath);
  if (raw.length < 16) {
    throw new Error(`Invalid ASAR file (too small): ${asarPath}`);
  }
  const headerTotalSize = raw.readUInt32LE(4);
  const jsonByteLen = raw.readUInt32LE(12);
  const dataStart = 8 + headerTotalSize;
  if (16 + jsonByteLen > dataStart || dataStart > raw.length) {
    throw new Error(`Corrupt ASAR header bounds in ${asarPath}`);
  }

  const header = JSON.parse(raw.subarray(16, 16 + jsonByteLen).toString('utf8'));
  const packedDataMap = new Map();

  function walk(node, prefix = '') {
    if (!node || typeof node !== 'object' || !node.files || typeof node.files !== 'object') {
      return;
    }
    for (const [name, child] of Object.entries(node.files)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child && typeof child === 'object' && child.files) {
        walk(child, rel);
      } else if (child && typeof child === 'object' && !child.unpacked && child.offset !== undefined) {
        const offset = Number(child.offset);
        const size = Number(child.size);
        packedDataMap.set(rel, Buffer.from(raw.subarray(dataStart + offset, dataStart + offset + size)));
      }
    }
  }

  walk(header);
  return { header, packedDataMap };
}

export function getAsarEntryText(archive, relPath) {
  const buf = archive.packedDataMap.get(relPath);
  return buf ? buf.toString('utf8') : null;
}

export function setAsarEntryText(archive, relPath, text) {
  const parts = relPath.split('/');
  let cur = archive.header;
  for (let i = 0; i < parts.length - 1; i += 1) {
    cur = cur?.files?.[parts[i]];
  }
  const fileName = parts[parts.length - 1];
  const entry = cur?.files?.[fileName];
  if (!entry || entry.files) {
    throw new Error(`ASAR entry not found or is a directory: ${relPath}`);
  }
  const buf = Buffer.from(text, 'utf8');
  archive.packedDataMap.set(relPath, buf);
  entry.size = buf.length;
  entry.integrity = computeAsarIntegrity(buf);
}

function buildAsarBuffer(archive) {
  const orderedChunks = [];
  let cursor = 0;

  function reindex(node, prefix = '') {
    if (!node || typeof node !== 'object' || !node.files || typeof node.files !== 'object') {
      return;
    }
    for (const [name, child] of Object.entries(node.files)) {
      const rel = prefix ? `${prefix}/${name}` : name;
      if (child && typeof child === 'object' && child.files) {
        reindex(child, rel);
      } else if (child && typeof child === 'object' && !child.unpacked && child.offset !== undefined) {
        const buf = archive.packedDataMap.get(rel);
        if (!buf) {
          throw new Error(`Missing packed ASAR buffer for ${rel}`);
        }
        child.offset = String(cursor);
        child.size = buf.length;
        if (child.integrity) {
          child.integrity = computeAsarIntegrity(buf);
        }
        orderedChunks.push(buf);
        cursor += buf.length;
      }
    }
  }

  reindex(archive.header);

  const jsonBuf = Buffer.from(JSON.stringify(archive.header), 'utf8');
  const jsonLen = jsonBuf.length;
  const alignedJsonLen = Math.ceil(jsonLen / 4) * 4;
  const headerPayloadSize = 4 + alignedJsonLen;
  const headerTotalSize = 4 + headerPayloadSize;

  const prefixBuf = Buffer.alloc(16);
  prefixBuf.writeUInt32LE(4, 0);
  prefixBuf.writeUInt32LE(headerTotalSize, 4);
  prefixBuf.writeUInt32LE(headerPayloadSize, 8);
  prefixBuf.writeUInt32LE(jsonLen, 12);

  const padBuf = Buffer.alloc(alignedJsonLen - jsonLen);
  return Buffer.concat([prefixBuf, jsonBuf, padBuf, ...orderedChunks]);
}

function ensureAsarBackup(asarPath) {
  const bakPath = `${asarPath}.agy-buddy.bak`;
  if (!fs.existsSync(bakPath) && fs.existsSync(asarPath)) {
    fs.copyFileSync(asarPath, bakPath);
  }
}

export function stageAsarArchive(asarPath, archive, options = {}) {
  if (options.createBackup !== false) {
    ensureAsarBackup(asarPath);
  }
  const origStat = fs.statSync(asarPath);
  const fullAsar = buildAsarBuffer(archive);
  const stagedPath = `${asarPath}.agy-buddy.staged`;
  fs.writeFileSync(stagedPath, fullAsar);
  return { stagedPath, originalMtimeMs: origStat.mtimeMs };
}

export function applyStagedAsar(asarPath, stagedPath, expectedMtimeMs) {
  if (!fs.existsSync(stagedPath)) {
    return { applied: false, reason: 'STAGED_MISSING' };
  }
  if (fs.existsSync(asarPath) && typeof expectedMtimeMs === 'number' && Number.isFinite(expectedMtimeMs)) {
    const curMtime = fs.statSync(asarPath).mtimeMs;
    if (Math.abs(curMtime - expectedMtimeMs) > 2000) {
      return { applied: false, reason: 'SOURCE_CHANGED' };
    }
  }
  try {
    fs.renameSync(stagedPath, asarPath);
    return { applied: true };
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : '';
    if (code === 'EBUSY' || code === 'EPERM') {
      return { applied: false, reason: 'LOCKED' };
    }
    throw err;
  }
}

/**
 * Re-packs and atomically writes the ASAR archive, creating a one-time `.agy-buddy.bak` backup.
 */
export function writeAsarArchive(asarPath, archive, options = {}) {
  const fullAsar = buildAsarBuffer(archive);

  const createBackup = options.createBackup !== false;
  if (createBackup) {
    ensureAsarBackup(asarPath);
  }

  const tmpPath = `${asarPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, fullAsar);
  try {
    fs.renameSync(tmpPath, asarPath);
    const staleStaged = `${asarPath}.agy-buddy.staged`;
    if (fs.existsSync(staleStaged)) {
      try { fs.unlinkSync(staleStaged); } catch {}
    }
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure.
    }
    const code = err && typeof err === 'object' ? err.code : '';
    if (code === 'EBUSY' || code === 'EPERM') {
      const lockedErr = new Error(
        `Antigravity 正在运行并锁定了 app.asar (${asarPath})。`,
      );
      lockedErr.code = 'ASAR_LOCKED';
      throw lockedErr;
    }
    throw err;
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Inserts or idempotently replaces an isolated marked block without touching any surrounding code.
 */
export function upsertMarkedBlock(sourceText, beginMarker, endMarker, blockBody) {
  const stripped = removeMarkedBlock(sourceText, beginMarker, endMarker);
  const suffix = stripped.endsWith('\n') ? '\n' : '\n\n';
  return `${stripped}${suffix}${beginMarker}\n${blockBody.trim()}\n${endMarker}\n`;
}

/**
 * Removes ONLY the specified marked block while preserving all other patches & code intact.
 */
export function removeMarkedBlock(sourceText, beginMarker, endMarker) {
  const re = new RegExp(
    `(?:\\r?\\n)*${escapeRegExp(beginMarker)}[\\s\\S]*?${escapeRegExp(endMarker)}(?:\\r?\\n)*`,
    'g',
  );
  const cleaned = sourceText.replace(re, '\n');
  return cleaned.endsWith('\n') ? cleaned : `${cleaned}\n`;
}
