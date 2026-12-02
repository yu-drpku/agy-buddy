import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  applyStagedAsar,
  computeAsarIntegrity,
  getAsarEntryText,
  readAsarArchive,
  removeMarkedBlock,
  setAsarEntryText,
  stageAsarArchive,
  upsertMarkedBlock,
  writeAsarArchive,
} from '../scripts/asar-patcher.mjs';
import {
  AGY_BUDDY_BEGIN,
  AGY_BUDDY_END,
  buildMainBridgeBlock,
  buildPreloadWidgetBlock,
} from '../scripts/workbench-widget.mjs';

function buildSyntheticAsar(targetPath: string, entries: Record<string, Buffer>): void {
  const header: { files: Record<string, unknown> } = { files: {} };
  const chunks: Buffer[] = [];
  let offset = 0;

  for (const [relPath, buf] of Object.entries(entries)) {
    const parts = relPath.split('/');
    let cur = header.files;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const dirName = parts[i];
      if (!cur[dirName]) {
        cur[dirName] = { files: {} };
      }
      cur = (cur[dirName] as { files: Record<string, unknown> }).files;
    }
    const fileName = parts[parts.length - 1];
    cur[fileName] = {
      size: buf.length,
      offset: String(offset),
      integrity: computeAsarIntegrity(buf),
    };
    chunks.push(buf);
    offset += buf.length;
  }

  const jsonBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const jsonLen = jsonBuf.length;
  const alignedJsonLen = Math.ceil(jsonLen / 4) * 4;
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(8 + alignedJsonLen, 4);
  prefix.writeUInt32LE(4 + alignedJsonLen, 8);
  prefix.writeUInt32LE(jsonLen, 12);
  const pad = Buffer.alloc(alignedJsonLen - jsonLen);
  fs.writeFileSync(targetPath, Buffer.concat([prefix, jsonBuf, pad, ...chunks]));
}

test('asar-patcher losslessly mounts, coexists with antigravity-observer & AG_ZH, updates SHA256 integrity, and cleanly uninstalls', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-asar-test-'));
  try {
    const asarPath = path.join(tempDir, 'app.asar');
    const origMain =
      'const mainBoot = true;\n// ===== GEMINI_NEKO_HUD_BEGIN =====\nconsole.log("neko-main");\n// ===== GEMINI_NEKO_HUD_END =====\n';
    const origPreload =
      'const AG_ZH = { ok: true };\n// ===== GEMINI_NEKO_HUD_BEGIN =====\nconsole.log("neko-preload");\n// ===== GEMINI_NEKO_HUD_END =====\n';
    const untouchedAsset = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    buildSyntheticAsar(asarPath, {
      'dist/main.js': Buffer.from(origMain, 'utf8'),
      'dist/preload.js': Buffer.from(origPreload, 'utf8'),
      'assets/icon.bin': untouchedAsset,
    });

    // 1. Mount widget twice (must be idempotent)
    for (let pass = 0; pass < 2; pass += 1) {
      const archive = readAsarArchive(asarPath);
      const m = getAsarEntryText(archive, 'dist/main.js')!;
      const p = getAsarEntryText(archive, 'dist/preload.js')!;
      setAsarEntryText(
        archive,
        'dist/main.js',
        upsertMarkedBlock(m, AGY_BUDDY_BEGIN, AGY_BUDDY_END, buildMainBridgeBlock()),
      );
      setAsarEntryText(
        archive,
        'dist/preload.js',
        upsertMarkedBlock(p, AGY_BUDDY_BEGIN, AGY_BUDDY_END, buildPreloadWidgetBlock()),
      );
      writeAsarArchive(asarPath, archive, { createBackup: true });
    }

    assert.ok(fs.existsSync(`${asarPath}.agy-buddy.bak`), 'Backup .agy-buddy.bak should be created');

    const patched = readAsarArchive(asarPath);
    const patchedMain = getAsarEntryText(patched, 'dist/main.js')!;
    const patchedPreload = getAsarEntryText(patched, 'dist/preload.js')!;

    assert.equal(patchedMain.split(AGY_BUDDY_BEGIN).length - 1, 1);
    assert.equal(patchedPreload.split(AGY_BUDDY_BEGIN).length - 1, 1);
    assert.ok(patchedMain.includes('GEMINI_NEKO_HUD_BEGIN'));
    assert.ok(patchedPreload.includes('GEMINI_NEKO_HUD_BEGIN'));
    assert.ok(patchedPreload.includes('AG_ZH'));
    assert.deepEqual(patched.packedDataMap.get('assets/icon.bin'), untouchedAsset);

    // Integrity metadata matches updated buffer
    const preloadEntry = (
      patched.header as { files: { dist: { files: Record<string, { integrity: { hash: string } }> } } }
    ).files.dist.files['preload.js'];
    assert.equal(
      preloadEntry.integrity.hash,
      computeAsarIntegrity(Buffer.from(patchedPreload, 'utf8')).hash,
    );

    // 2. Uninstall removes ONLY AGY_BUDDY_WIDGET markers and preserves antigravity-observer + AG_ZH
    const archiveForUninstall = readAsarArchive(asarPath);
    setAsarEntryText(
      archiveForUninstall,
      'dist/main.js',
      removeMarkedBlock(getAsarEntryText(archiveForUninstall, 'dist/main.js')!, AGY_BUDDY_BEGIN, AGY_BUDDY_END),
    );
    setAsarEntryText(
      archiveForUninstall,
      'dist/preload.js',
      removeMarkedBlock(getAsarEntryText(archiveForUninstall, 'dist/preload.js')!, AGY_BUDDY_BEGIN, AGY_BUDDY_END),
    );
    writeAsarArchive(asarPath, archiveForUninstall, { createBackup: false });

    const restored = readAsarArchive(asarPath);
    const restoredMain = getAsarEntryText(restored, 'dist/main.js')!;
    const restoredPreload = getAsarEntryText(restored, 'dist/preload.js')!;
    assert.ok(!restoredMain.includes(AGY_BUDDY_BEGIN));
    assert.ok(!restoredPreload.includes(AGY_BUDDY_BEGIN));
    assert.ok(restoredMain.includes('GEMINI_NEKO_HUD_BEGIN'));
    assert.ok(restoredPreload.includes('GEMINI_NEKO_HUD_BEGIN'));
    assert.ok(restoredPreload.includes('AG_ZH'));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('workbench-widget generates valid, zero-innerHTML, coexistence-safe JS blocks', () => {
  const mainBlock = buildMainBridgeBlock();
  const preloadBlock = buildPreloadWidgetBlock();

  assert.doesNotThrow(() => new Function(mainBlock));
  assert.doesNotThrow(() => new Function(preloadBlock));

  assert.ok(!mainBlock.includes('innerHTML'));
  assert.ok(!preloadBlock.includes('innerHTML'));
  assert.ok(!/\beval\s*\(/.test(mainBlock));
  assert.ok(!/\beval\s*\(/.test(preloadBlock));
  assert.ok(preloadBlock.includes('gemini-neko-stats-bar'));
  assert.ok(preloadBlock.includes('data-antigravity-zh-skip'));
  assert.ok(mainBlock.includes('127.0.0.1'));
});

test('stageAsarArchive and applyStagedAsar atomically apply staged patches and reject unexpected mtime drift', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-asar-stage-'));
  try {
    const asarPath = path.join(tempDir, 'app.asar');
    buildSyntheticAsar(asarPath, {
      'dist/main.js': Buffer.from('const a = 1;\n', 'utf8'),
      'dist/preload.js': Buffer.from('const b = 2;\n', 'utf8'),
    });

    const archive = readAsarArchive(asarPath);
    setAsarEntryText(
      archive,
      'dist/preload.js',
      upsertMarkedBlock(getAsarEntryText(archive, 'dist/preload.js')!, AGY_BUDDY_BEGIN, AGY_BUDDY_END, 'console.log("ok");'),
    );

    const staged = stageAsarArchive(asarPath, archive, { createBackup: true });
    assert.ok(fs.existsSync(staged.stagedPath));

    const driftRes = applyStagedAsar(asarPath, staged.stagedPath, staged.originalMtimeMs - 10_000);
    assert.equal(driftRes.applied, false);
    assert.equal(driftRes.reason, 'SOURCE_CHANGED');

    const okRes = applyStagedAsar(asarPath, staged.stagedPath, staged.originalMtimeMs);
    assert.equal(okRes.applied, true);
    assert.equal(fs.existsSync(staged.stagedPath), false);

    const verified = readAsarArchive(asarPath);
    assert.ok(getAsarEntryText(verified, 'dist/preload.js')?.includes(AGY_BUDDY_BEGIN));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
