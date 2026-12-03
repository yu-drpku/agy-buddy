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
import { EventEmitter } from 'node:events';
import {
  AGY_BUDDY_BEGIN,
  AGY_BUDDY_END,
  buildDockWidgetScript,
  buildMainBridgeBlock,
  buildPreloadWidgetBlock,
  createDockController,
  createSidecarLifecycleManager,
  getWidgetFingerprint,
} from '../scripts/workbench-widget.mjs';
import { applyStagedWithAudit, resolveDataDir, writeJsonAtomic } from '../scripts/prelaunch-apply.mjs';
import { waitAndApplyOnExit } from '../scripts/apply-asar-on-exit.mjs';
import { parseArgs, uninstallWidget } from '../scripts/setup.mjs';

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

test('workbench-widget generates valid Thin Loader, external dock-widget.js, zero-innerHTML, coexistence-safe JS blocks', () => {
  const mainBlock = buildMainBridgeBlock();
  const preloadBlock = buildPreloadWidgetBlock();
  const dockScript = buildDockWidgetScript();

  assert.doesNotThrow(() => new Function(mainBlock));
  assert.doesNotThrow(() => new Function(preloadBlock));
  assert.doesNotThrow(() => new Function('ipcRenderer', dockScript));

  // Preload Thin Loader must remain <= 22 lines and only use require('electron')
  assert.ok(preloadBlock.split(/\r?\n/).length <= 22);
  assert.ok(preloadBlock.includes('__AGY_BUDDY_THIN_LOADER__'));
  assert.ok(preloadBlock.includes('agy-buddy:get-dock-widget'));
  assert.ok(!preloadBlock.includes("require('fs')"));
  assert.ok(!preloadBlock.includes('innerHTML'));
  assert.ok(!/\beval\s*\(/.test(preloadBlock));

  assert.ok(!mainBlock.includes('innerHTML'));
  assert.ok(!dockScript.includes('innerHTML'));
  assert.ok(!/\beval\s*\(/.test(mainBlock));
  assert.ok(!/\beval\s*\(/.test(dockScript));
  const fp = getWidgetFingerprint();
  assert.ok(/^[0-9a-f]{8}$/.test(fp.buildHash));
  assert.ok(dockScript.includes('gemini-neko-stats-bar'));
  assert.ok(dockScript.includes('data-antigravity-zh-skip'));
  assert.ok(dockScript.includes('2147483200'));
  assert.ok(dockScript.includes('ensurePopoverMounted'));
  assert.ok(dockScript.includes('ab-error-box'));
  assert.ok(dockScript.includes('重试'));
  assert.ok(dockScript.includes('pointerdown'));
  assert.ok(dockScript.includes('data-agy-buddy-trigger'));
  assert.ok(dockScript.includes('data-agy-buddy-popover'));
  assert.ok(dockScript.includes('__AGY_BUDDY_DOCK_ABORT__'));
  assert.ok(!dockScript.includes('popover="auto"'));
  assert.ok(!/<dialog/i.test(dockScript));
  assert.ok(!/addEventListener\s*\(\s*['"](?:blur|focusout)['"]/.test(dockScript));
  assert.ok(!/\b(?:onblur|onfocusout)\b/.test(dockScript));
  assert.ok(dockScript.includes('cubic-bezier(0.2, 0, 0, 1)'));
  assert.ok(dockScript.includes('prefers-reduced-motion'));
  assert.ok(dockScript.includes(fp.buildHash));
  assert.ok(mainBlock.includes('agy-buddy:get-dock-widget'));
  assert.ok(mainBlock.includes(fp.buildHash));
  assert.ok(mainBlock.includes('127.0.0.1'));
});

test('sidecar lifecycle manager recovers cleanly from missing, dead-PID, and unreachable sidecar-runtime.json and deduplicates spawns', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-lifecycle-test-'));
  try {
    const dataDir = path.join(tempDir, 'data');
    const pluginDir = path.join(tempDir, 'plugin');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(path.join(pluginDir, 'sidecars', 'dashboard'), { recursive: true });
    fs.mkdirSync(path.join(pluginDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'sidecars', 'dashboard', 'main.mjs'), '// main', 'utf8');
    fs.writeFileSync(path.join(pluginDir, 'dist', 'sidecar.mjs'), '// sidecar', 'utf8');

    const runtimePath = path.join(dataDir, 'sidecar-runtime.json');
    const alivePids = new Set<number>([1001, 2002, 3003, 4004]);
    let healthyPort = 0;
    let bootTokens: Record<number, string> = {};
    let spawnCount = 0;
    let nextPid = 2002;
    let nextPort = 51200;

    const makeMgr = (spawnBehavior?: (cmd: string) => void) =>
      createSidecarLifecycleManager({
        fs,
        path,
        dataDir,
        pluginDir,
        buildSafeEnv: () => ({ PLUGIN_DATA: dataDir }),
        loopbackRequest: async (port: number, _method: string, reqPath: string, headers: Record<string, string>) => {
          if (reqPath === '/api/healthz') {
            if (port === healthyPort) {
              return { status: 200, text: JSON.stringify({ ok: true, pid: nextPid }) };
            }
            throw new Error('ECONNREFUSED');
          }
          if (reqPath === '/') {
            const tok = bootTokens[port] || 'tok';
            return {
              status: 200,
              text: `<script>window.__SIDECAR_BOOT__=${JSON.stringify({ token: tok })};</script>`,
            };
          }
          if (reqPath === '/api/overview') {
            if (headers['X-Sidecar-Token'] !== bootTokens[port]) {
              return { status: 403, text: JSON.stringify({ error: 'Forbidden' }) };
            }
            return { status: 200, text: JSON.stringify({ stats: { totalTasks: 1 }, seenToken: headers['X-Sidecar-Token'] }) };
          }
          return { status: 404, text: '{}' };
        },
        isPidAlive: (pid: number) => alivePids.has(pid),
        isNonSymlinkFile: (p: string) => fs.existsSync(p) && !fs.lstatSync(p).isSymbolicLink() && fs.lstatSync(p).isFile(),
        spawn: (cmd: string) => {
          spawnCount += 1;
          const proc = new EventEmitter() as EventEmitter & {
            pid: number;
            exitCode: number | null;
            killed: boolean;
            stderr: EventEmitter & { destroy: () => void };
            kill: () => void;
          };
          proc.pid = nextPid;
          proc.exitCode = null;
          proc.killed = false;
          proc.stderr = Object.assign(new EventEmitter(), { destroy: () => {} });
          proc.kill = () => { proc.killed = true; proc.exitCode = 0; };
          if (spawnBehavior) {
            setTimeout(() => spawnBehavior(cmd), 15);
          } else {
            const assignedPort = nextPort++;
            const assignedPid = nextPid++;
            alivePids.add(assignedPid);
            setTimeout(() => {
              healthyPort = assignedPort;
              bootTokens[assignedPort] = `fresh-tok-${assignedPort}`;
              fs.writeFileSync(
                runtimePath,
                JSON.stringify({ pid: assignedPid, port: assignedPort, origin: `http://127.0.0.1:${assignedPort}` }),
              );
            }, 15);
          }
          return proc;
        },
        execPath: 'electron.exe',
        pollIntervalMs: 10,
        startupTimeoutMs: 1000,
      });

    // (a) Missing sidecar-runtime.json -> spawns & resolves
    const mgrA = makeMgr();
    const rtA = await mgrA.ensureSidecarRunning();
    assert.equal(spawnCount, 1);
    assert.equal(rtA.port, 51200);

    // (b) Concurrent calls share single in-flight launch (kill healthyPort first)
    healthyPort = 0;
    fs.unlinkSync(runtimePath);
    const mgrB = makeMgr();
    const [r1, r2, r3] = await Promise.all([
      mgrB.ensureSidecarRunning(),
      mgrB.ensureSidecarRunning(),
      mgrB.ensureSidecarRunning(),
    ]);
    assert.equal(spawnCount, 2);
    assert.equal(r1.port, r2.port);
    assert.equal(r2.port, r3.port);

    // (c) Dead PID in sidecar-runtime.json -> deleted immediately and recovered
    healthyPort = 0;
    fs.writeFileSync(
      runtimePath,
      JSON.stringify({ pid: 999999, port: 59999, origin: 'http://127.0.0.1:59999' }),
    );
    const mgrC = makeMgr();
    assert.equal(mgrC.readRuntime(), null);
    assert.equal(fs.existsSync(runtimePath), false);
    const rtC = await mgrC.ensureSidecarRunning();
    assert.equal(rtC.port, 51202);

    // (d) Live PID in runtime file but unreachable port + stale token cache -> cleaned & refreshed
    const oldPort = 51202;
    bootTokens[oldPort] = 'stale-token';
    healthyPort = oldPort;
    fs.writeFileSync(
      runtimePath,
      JSON.stringify({ pid: 1001, port: oldPort, origin: `http://127.0.0.1:${oldPort}` }),
    );
    const mgrD = makeMgr();
    const firstRes = await mgrD.callSidecarApi('GET', '/api/overview');
    assert.equal(firstRes.data.seenToken, 'stale-token');

    // Simulate Sidecar restart leaving old dead port in runtime file
    healthyPort = 0;
    const rtD = await mgrD.callSidecarApi('GET', '/api/overview');
    assert.equal(rtD.origin, 'http://127.0.0.1:51203');
    assert.equal(rtD.data.seenToken, 'fresh-tok-51203');

    // (e) Early exit with stderr -> fails promptly with clear diagnostic instead of silent hang
    fs.unlinkSync(runtimePath);
    healthyPort = 0;
    const failingProcs: Array<{ emitExit: () => void }> = [];
    const mgrErr = createSidecarLifecycleManager({
      fs,
      path,
      dataDir,
      pluginDir,
      buildSafeEnv: () => ({ PLUGIN_DATA: dataDir }),
      loopbackRequest: async () => {
        throw new Error('ECONNREFUSED');
      },
      isPidAlive: () => false,
      isNonSymlinkFile: (p: string) => fs.existsSync(p),
      spawn: () => {
        const stderr = Object.assign(new EventEmitter(), { destroy: () => {} });
        const proc = Object.assign(new EventEmitter(), {
          pid: 7777,
          exitCode: null as number | null,
          killed: false,
          stderr,
          kill: () => {},
        });
        setTimeout(() => {
          stderr.emit('data', Buffer.from('fatal boot error from test stderr'));
          proc.exitCode = 1;
          proc.emit('exit', 1, null);
        }, 10);
        failingProcs.push({ emitExit: () => proc.emit('exit', 1, null) });
        return proc;
      },
      execPath: 'electron.exe',
      pollIntervalMs: 10,
      startupTimeoutMs: 2000,
    });
    await assert.rejects(
      () => mgrErr.ensureSidecarRunning(),
      /fatal boot error from test stderr/,
    );
    assert.equal(failingProcs.length, 2); // primary 'node' + ELECTRON_RUN_AS_NODE fallback
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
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

test('dock controller guarantees instant toggle state machine, capture exclusion, openToken race safety, and idempotent mounting', async () => {
  type ListenerRecord = {
    type: string;
    fn: (ev: Record<string, unknown>) => void;
    capture: boolean;
  };

  class FakeClassList {
    private set = new Set<string>();
    toggle(name: string, force?: boolean): boolean {
      const next = typeof force === 'boolean' ? force : !this.set.has(name);
      if (next) this.set.add(name);
      else this.set.delete(name);
      return next;
    }
    contains(name: string): boolean {
      return this.set.has(name);
    }
    setFromString(raw: string): void {
      this.set.clear();
      for (const part of String(raw || '').split(/\s+/).filter(Boolean)) {
        this.set.add(part);
      }
    }
  }

  class FakeElement {
    tagName: string;
    id = '';
    private _className = '';
    classList = new FakeClassList();
    attrs = new Map<string, string>();
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    children: FakeElement[] = [];
    parentElement: FakeElement | null = null;
    textContent = '';
    title = '';
    type = '';
    value = '';
    disabled = false;
    offsetHeight = 260;
    private listeners: ListenerRecord[] = [];

    constructor(tag: string) {
      this.tagName = tag.toUpperCase();
    }

    get className(): string {
      return this._className;
    }
    set className(val: string) {
      this._className = val;
      this.classList.setFromString(val);
    }

    get previousElementSibling(): FakeElement | null {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx > 0 ? this.parentElement.children[idx - 1] : null;
    }

    get nextElementSibling(): FakeElement | null {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length
        ? this.parentElement.children[idx + 1]
        : null;
    }

    setAttribute(k: string, v: string): void {
      this.attrs.set(k, String(v));
    }
    getAttribute(k: string): string | null {
      return this.attrs.get(k) ?? null;
    }

    appendChild(child: FakeElement): FakeElement {
      if (child.parentElement) {
        const oldIdx = child.parentElement.children.indexOf(child);
        if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1);
      }
      child.parentElement = this;
      this.children.push(child);
      return child;
    }

    insertAdjacentElement(pos: string, node: FakeElement): FakeElement {
      if (pos === 'afterend' && this.parentElement) {
        if (node.parentElement) {
          const oldIdx = node.parentElement.children.indexOf(node);
          if (oldIdx >= 0) node.parentElement.children.splice(oldIdx, 1);
        }
        node.parentElement = this.parentElement;
        const idx = this.parentElement.children.indexOf(this);
        this.parentElement.children.splice(idx + 1, 0, node);
      }
      return node;
    }

    replaceChildren(...nodes: FakeElement[]): void {
      for (const c of this.children) c.parentElement = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }

    contains(target: FakeElement | null): boolean {
      let cur: FakeElement | null = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    getBoundingClientRect() {
      return { left: 200, top: 680, right: 320, bottom: 698, width: 120, height: 18 };
    }

    addEventListener(type: string, fn: (ev: Record<string, unknown>) => void, opts?: { capture?: boolean; signal?: AbortSignal }) {
      const signal = opts && opts.signal;
      if (signal && signal.aborted) return;
      const rec: ListenerRecord = { type, fn, capture: Boolean(opts && opts.capture) };
      this.listeners.push(rec);
      if (signal) {
        signal.addEventListener('abort', () => {
          const idx = this.listeners.indexOf(rec);
          if (idx >= 0) this.listeners.splice(idx, 1);
        });
      }
    }

    emitBubble(type: string, ev: Record<string, unknown>): void {
      for (const rec of this.listeners) {
        if (rec.type === type && !rec.capture) {
          rec.fn(ev);
        }
      }
    }
  }

  function buildFakeDom() {
    const html = new FakeElement('html');
    const head = new FakeElement('head');
    const body = new FakeElement('body');
    const container = new FakeElement('div');
    const inputBox = new FakeElement('div');
    inputBox.setAttribute('data-testid', 'agent-input-box');
    const outsideArea = new FakeElement('div');
    outsideArea.id = 'host-outside-area';

    html.appendChild(head);
    html.appendChild(body);
    body.appendChild(container);
    body.appendChild(outsideArea);
    container.appendChild(inputBox);

    const winListeners: Array<ListenerRecord & { signal?: AbortSignal }> = [];
    const docListeners: Array<ListenerRecord & { signal?: AbortSignal }> = [];

    const registerListener = (
      bucket: Array<ListenerRecord & { signal?: AbortSignal }>,
      type: string,
      fn: (ev: Record<string, unknown>) => void,
      opts?: { capture?: boolean; signal?: AbortSignal },
    ) => {
      const rec: ListenerRecord & { signal?: AbortSignal } = {
        type,
        fn,
        capture: Boolean(opts && opts.capture),
        signal: opts && opts.signal,
      };
      if (rec.signal) {
        if (rec.signal.aborted) return;
        rec.signal.addEventListener('abort', () => {
          const idx = bucket.indexOf(rec);
          if (idx >= 0) bucket.splice(idx, 1);
        });
      }
      bucket.push(rec);
    };

    const buildPath = (target: FakeElement) => {
      const path: FakeElement[] = [];
      let cur: FakeElement | null = target;
      while (cur) {
        path.push(cur);
        cur = cur.parentElement;
      }
      return path;
    };

    const win = {
      innerWidth: 1280,
      innerHeight: 800,
      __AGY_BUDDY_DOCK_CONTROLLER__: undefined as unknown,
      __AGY_BUDDY_DOCK_ABORT__: undefined as unknown,
      addEventListener(
        type: string,
        fn: (ev: Record<string, unknown>) => void,
        opts?: { capture?: boolean; signal?: AbortSignal },
      ) {
        registerListener(winListeners, type, fn, opts);
      },
      dispatchPointerDown(target: FakeElement, button = 0) {
        const path = buildPath(target);
        let stopped = false;
        let defaultPrevented = false;
        const ev = {
          type: 'pointerdown',
          button,
          isPrimary: true,
          target,
          composedPath: () => path,
          preventDefault: () => {
            defaultPrevented = true;
          },
          stopPropagation: () => {
            stopped = true;
          },
        };
        for (const rec of [...winListeners]) {
          if (rec.type === 'pointerdown' && rec.capture) rec.fn(ev);
        }
        if (!stopped) {
          for (const rec of [...docListeners]) {
            if (rec.type === 'pointerdown' && rec.capture) rec.fn(ev);
          }
        }
        if (!stopped) {
          for (const node of [...path].reverse()) {
            node.emitBubble('pointerdown', ev);
            if (stopped) break;
          }
        }
        return { stopped, defaultPrevented };
      },
      dispatchClick(target: FakeElement) {
        const path = buildPath(target);
        let stopped = false;
        let defaultPrevented = false;
        const ev = {
          type: 'click',
          button: 0,
          detail: 1,
          target,
          composedPath: () => path,
          preventDefault: () => {
            defaultPrevented = true;
          },
          stopPropagation: () => {
            stopped = true;
          },
        };
        for (const rec of [...docListeners]) {
          if (rec.type === 'click' && rec.capture) rec.fn(ev);
        }
        if (!stopped) {
          for (const node of path) {
            node.emitBubble('click', ev);
            if (stopped) break;
          }
        }
        return { stopped, defaultPrevented };
      },
      dispatchKeyDown(key: string) {
        const ev = {
          type: 'keydown',
          key,
          preventDefault: () => {},
          stopPropagation: () => {},
        };
        for (const rec of [...docListeners, ...winListeners]) {
          if (rec.type === 'keydown' && rec.capture) rec.fn(ev);
        }
      },
    };

    const findById = (root: FakeElement, id: string): FakeElement | null => {
      if (root.id === id) return root;
      for (const ch of root.children) {
        const found = findById(ch, id);
        if (found) return found;
      }
      return null;
    };

    const doc = {
      hidden: false,
      documentElement: html,
      head,
      body,
      addEventListener(
        type: string,
        fn: (ev: Record<string, unknown>) => void,
        opts?: { capture?: boolean; signal?: AbortSignal },
      ) {
        registerListener(docListeners, type, fn, opts);
      },
      createElement: (tag: string) => new FakeElement(tag),
      createTextNode: (txt: string) => {
        const t = new FakeElement('#text');
        t.textContent = txt;
        return t;
      },
      getElementById: (id: string) => findById(html, id),
      querySelectorAll: (sel: string) => (sel === '[data-testid="agent-input-box"]' ? [inputBox] : []),
    };

    return { doc, win, inputBox, outsideArea, winListeners, docListeners };
  }

  const fake = buildFakeDom();
  let pendingResolvers: Array<(val: unknown) => void> = [];
  const infoLogs: string[] = [];

  const controller = createDockController({
    doc: fake.doc,
    win: fake.win,
    fingerprint: getWidgetFingerprint(),
    pollIntervalMs: 0,
    onConsoleInfo: (msg: string) => infoLogs.push(msg),
    ipcRenderer: {
      invoke: async (channel: string) => {
        if (channel === 'agy-buddy:get-badge') {
          return { ok: true, running: 0, total: 2, defaultModel: 'hy4flash-free' };
        }
        if (channel === 'agy-buddy:get-overview') {
          return new Promise((resolve) => {
            pendingResolvers.push(resolve);
          });
        }
        return { ok: true };
      },
    },
  });

  controller.boot();
  assert.equal(infoLogs.length, 1);
  assert.ok(infoLogs[0].includes('[AGY Buddy Dock] loaded v'));

  const pill = fake.doc.getElementById('agy-buddy-input-pill') as unknown as FakeElement;
  const pop = fake.doc.getElementById('agy-buddy-popover') as unknown as FakeElement;
  assert.ok(pill);
  assert.ok(pop);
  assert.equal(pill.getAttribute('data-agy-buddy-trigger'), '1');
  assert.equal(pop.getAttribute('data-agy-buddy-popover'), '1');
  assert.equal(pill.getAttribute('aria-expanded'), 'false');
  assert.equal(pop.classList.contains('is-open'), false);
  assert.equal(pop.style.pointerEvents, 'none');

  // 1. Capture pointerdown on trigger (or inner span child) opens synchronously; click capture swallows without toggling
  const pillSpan = pill.children[0];
  const pd1 = fake.win.dispatchPointerDown(pillSpan, 0);
  assert.equal(pd1.stopped, true);
  assert.equal(pd1.defaultPrevented, true);
  const clk1 = fake.win.dispatchClick(pillSpan);
  assert.equal(clk1.stopped, true);
  assert.equal(clk1.defaultPrevented, true);
  assert.equal(controller.isOpen(), true);
  assert.equal(pop.classList.contains('is-open'), true);
  assert.equal(pop.style.pointerEvents, 'auto');
  assert.equal(pill.classList.contains('is-open'), true);
  assert.equal(pill.getAttribute('aria-expanded'), 'true');
  assert.equal(pop.getAttribute('aria-hidden'), 'false');

  // 2. While open, clicking the trigger pill itself MUST close (single click, capture interceptor must NOT reopen)
  fake.win.dispatchPointerDown(pillSpan, 0);
  fake.win.dispatchClick(pillSpan);
  assert.equal(controller.isOpen(), false);
  assert.equal(pop.classList.contains('is-open'), false);
  assert.equal(pop.style.pointerEvents, 'none');
  assert.equal(pill.getAttribute('aria-expanded'), 'false');
  assert.equal(pop.getAttribute('aria-hidden'), 'true');

  // Resolve the earlier pending overview AFTER closing -> must NOT re-open the closed popover
  assert.equal(pendingResolvers.length, 1);
  pendingResolvers.shift()!({
    data: {
      pluginVersion: '0.4.3',
      health: { installed: true, ready: true, version: '2.5.4' },
      stats: { runningTasks: 0, totalTasks: 2, totalCredits: 0 },
      prefs: { defaultModel: 'hy4flash-free' },
      catalog: { models: [] },
      tasks: [],
    },
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(controller.isOpen(), false);
  assert.equal(pop.classList.contains('is-open'), false);

  // Open again -> deliver overview -> verify DOM kept alive across outside close & Esc
  fake.win.dispatchPointerDown(pill, 0);
  fake.win.dispatchClick(pill);
  assert.equal(controller.isOpen(), true);
  assert.equal(pendingResolvers.length, 1);
  pendingResolvers.shift()!({
    data: {
      pluginVersion: '0.4.3',
      health: { installed: true, ready: true, version: '2.5.4' },
      stats: { runningTasks: 1, totalTasks: 3, totalCredits: 2 },
      prefs: { defaultModel: 'hy4flash-free' },
      catalog: { models: [] },
      tasks: [],
    },
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(controller.getState().hasOverview, true);
  const childCountWhenOpen = pop.children.length;
  assert.ok(childCountWhenOpen >= 4);

  // Clicking inside popover child must NOT close it and must allow button click handlers inside popover
  fake.win.dispatchPointerDown(pop.children[0], 0);
  assert.equal(controller.isOpen(), true);

  // 3a. Clicking outside area closes it AND keeps rendered DOM intact (zero-flicker keep-alive)
  fake.win.dispatchPointerDown(fake.outsideArea, 0);
  assert.equal(controller.isOpen(), false);
  assert.equal(pop.classList.contains('is-open'), false);
  assert.equal(pop.style.pointerEvents, 'none');
  assert.equal(pop.children.length, childCountWhenOpen);

  // 3b. Open then press Escape -> closes cleanly
  fake.win.dispatchPointerDown(pill, 0);
  assert.equal(controller.isOpen(), true);
  fake.win.dispatchKeyDown('Escape');
  assert.equal(controller.isOpen(), false);

  // 4. Repeated mountControls() and re-instantiation via __AGY_BUDDY_DOCK_ABORT__ must NOT double-toggle on single click
  controller.mountControls();
  controller.mountControls();
  const reinit = createDockController({
    doc: fake.doc,
    win: fake.win,
    fingerprint: getWidgetFingerprint(),
    pollIntervalMs: 0,
    onConsoleInfo: () => {},
    ipcRenderer: {
      invoke: async () => ({ data: { pluginVersion: '0.4.3', health: {}, stats: {}, prefs: {}, catalog: { models: [] }, tasks: [] } }),
    },
  });
  reinit.boot();
  assert.equal(controller.isOpen(), false);
  assert.equal(reinit.isOpen(), false);

  fake.win.dispatchPointerDown(pill, 0);
  fake.win.dispatchClick(pill);
  assert.equal(reinit.isOpen(), true);
  fake.win.dispatchPointerDown(pill, 0);
  fake.win.dispatchClick(pill);
  assert.equal(reinit.isOpen(), false);

  reinit.dispose();
  assert.equal(fake.docListeners.length, 0);
});

test('prelaunch-apply and exit-watcher apply staged app.asar with SHA256 audit log', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-prelaunch-test-'));
  try {
    const appDir = path.join(tempDir, 'app');
    const resourcesDir = path.join(appDir, 'resources');
    const dataDir = path.join(tempDir, 'plugin_data');
    fs.mkdirSync(resourcesDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const asarPath = path.join(resourcesDir, 'app.asar');
    const stagedPath = `${asarPath}.agy-buddy.staged`;
    fs.writeFileSync(asarPath, 'ORIGINAL_ASAR_BYTES', 'utf8');
    fs.writeFileSync(stagedPath, 'STAGED_THIN_LOADER_BYTES', 'utf8');

    const res = applyStagedWithAudit({ dataDir, asarPath, mode: 'prelaunch' });
    assert.equal(res.status, 'applied');
    assert.equal(res.shaVerified, true);
    assert.equal(res.stagedRemoved, true);
    assert.equal(fs.existsSync(stagedPath), false);
    assert.equal(fs.existsSync(`${asarPath}.agy-buddy.bak`), true);
    assert.equal(fs.readFileSync(asarPath, 'utf8'), 'STAGED_THIN_LOADER_BYTES');

    const auditPath = path.join(dataDir, 'last-patch-result.json');
    const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
    assert.equal(audit.status, 'applied');
    assert.equal(audit.mode, 'prelaunch');
    assert.equal(audit.newSha256, res.newSha256);

    // Exit watcher waits until isProcessAlive flips to false, then applies staged
    fs.writeFileSync(stagedPath, 'EXIT_PATCHED_BYTES', 'utf8');
    writeJsonAtomic(path.join(dataDir, 'launcher-target.json'), { asarPath, exePath: '' });
    let aliveChecks = 0;
    const oldHome = process.env.USERPROFILE;
    try {
      const watchRes = await waitAndApplyOnExit({
        asarPath,
        dataDir,
        pollMs: 10,
        maxWaitMs: 1000,
        isProcessAlive: async () => {
          aliveChecks += 1;
          return aliveChecks < 3;
        },
      });
      assert.equal(aliveChecks, 3);
      assert.equal(watchRes.status, 'applied');
      assert.equal(watchRes.shaVerified, true);
      assert.equal(fs.readFileSync(asarPath, 'utf8'), 'EXIT_PATCHED_BYTES');
    } finally {
      if (oldHome !== undefined) process.env.USERPROFILE = oldHome;
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('dock controller mounts cleanly on pure host DOM without antigravity-observer and falls back cleanly when composer is absent', async () => {
  type ListenerRecord = {
    type: string;
    fn: (ev: Record<string, unknown>) => void;
    capture: boolean;
  };

  class MinClassList {
    private set = new Set<string>();
    toggle(name: string, force?: boolean): boolean {
      const next = typeof force === 'boolean' ? force : !this.set.has(name);
      if (next) this.set.add(name);
      else this.set.delete(name);
      return next;
    }
    contains(name: string): boolean {
      return this.set.has(name);
    }
  }

  class MinEl {
    tagName: string;
    id = '';
    className = '';
    classList = new MinClassList();
    attrs = new Map<string, string>();
    dataset: Record<string, string> = {};
    style: Record<string, string> = {};
    children: MinEl[] = [];
    parentElement: MinEl | null = null;
    textContent = '';
    title = '';
    type = '';
    value = '';
    disabled = false;
    offsetHeight = 240;

    constructor(tag: string) {
      this.tagName = tag.toUpperCase();
    }
    get previousElementSibling(): MinEl | null {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx > 0 ? this.parentElement.children[idx - 1] : null;
    }
    get nextElementSibling(): MinEl | null {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length
        ? this.parentElement.children[idx + 1]
        : null;
    }
    setAttribute(k: string, v: string): void {
      this.attrs.set(k, String(v));
    }
    getAttribute(k: string): string | null {
      return this.attrs.get(k) ?? null;
    }
    appendChild(child: MinEl): MinEl {
      if (child.parentElement) {
        const oldIdx = child.parentElement.children.indexOf(child);
        if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1);
      }
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    insertAdjacentElement(pos: string, node: MinEl): MinEl {
      if (pos === 'afterend' && this.parentElement) {
        if (node.parentElement) {
          const oldIdx = node.parentElement.children.indexOf(node);
          if (oldIdx >= 0) node.parentElement.children.splice(oldIdx, 1);
        }
        node.parentElement = this.parentElement;
        const idx = this.parentElement.children.indexOf(this);
        this.parentElement.children.splice(idx + 1, 0, node);
      }
      return node;
    }
    replaceChildren(...nodes: MinEl[]): void {
      for (const c of this.children) c.parentElement = null;
      this.children = [];
      for (const n of nodes) this.appendChild(n);
    }
    getBoundingClientRect() {
      return { left: 900, top: 760, right: 1020, bottom: 778, width: 120, height: 18 };
    }
    addEventListener() {}
  }

  const html = new MinEl('html');
  const head = new MinEl('head');
  const body = new MinEl('body');
  const composerParent = new MinEl('div');
  const pureInputBox = new MinEl('div');
  pureInputBox.setAttribute('data-testid', 'agent-input-box');
  html.appendChild(head);
  html.appendChild(body);

  let composerMounted = false;
  const docListeners: Array<ListenerRecord & { signal?: AbortSignal }> = [];
  const win = {
    innerWidth: 1280,
    innerHeight: 800,
    __AGY_BUDDY_DOCK_CONTROLLER__: undefined as unknown,
    __AGY_BUDDY_DOCK_ABORT__: undefined as unknown,
    addEventListener() {},
  };

  const findById = (root: MinEl, id: string): MinEl | null => {
    if (root.id === id) return root;
    for (const ch of root.children) {
      const found = findById(ch, id);
      if (found) return found;
    }
    return null;
  };

  const doc = {
    hidden: false,
    documentElement: html,
    head,
    body,
    addEventListener(type: string, fn: (ev: Record<string, unknown>) => void, opts?: { capture?: boolean; signal?: AbortSignal }) {
      const rec = { type, fn, capture: Boolean(opts && opts.capture), signal: opts && opts.signal };
      if (rec.signal && !rec.signal.aborted) {
        rec.signal.addEventListener('abort', () => {
          const idx = docListeners.indexOf(rec);
          if (idx >= 0) docListeners.splice(idx, 1);
        });
      }
      docListeners.push(rec);
    },
    createElement: (tag: string) => new MinEl(tag),
    createTextNode: (txt: string) => Object.assign(new MinEl('#text'), { textContent: txt }),
    getElementById: (id: string) => findById(html, id),
    querySelectorAll: (sel: string) =>
      composerMounted && sel === '[data-testid="agent-input-box"]' ? [pureInputBox] : [],
  };

  const firePointerDown = (target: MinEl) => {
    const path: MinEl[] = [];
    let cur: MinEl | null = target;
    while (cur) {
      path.push(cur);
      cur = cur.parentElement;
    }
    const ev = {
      type: 'pointerdown',
      button: 0,
      target,
      composedPath: () => path,
      preventDefault: () => {},
      stopPropagation: () => {},
    };
    for (const rec of [...docListeners]) {
      if (rec.type === 'pointerdown' && rec.capture) rec.fn(ev);
    }
  };

  const ctrl = createDockController({
    doc,
    win,
    fingerprint: getWidgetFingerprint(),
    pollIntervalMs: 0,
    onConsoleInfo: () => {},
    ipcRenderer: {
      invoke: async (ch: string) =>
        ch === 'agy-buddy:get-badge'
          ? { ok: true, running: 0, total: 0, defaultModel: '' }
          : { data: { pluginVersion: '0.4.3', health: { installed: true, ready: true }, stats: {}, prefs: {}, catalog: { models: [] }, tasks: [] } },
    },
  });

  // Case 1: Pure empty welcome view (NO agent-input-box AND NO #gemini-neko-stats-bar)
  ctrl.boot();
  const pill = doc.getElementById('agy-buddy-input-pill') as unknown as MinEl;
  const pop = doc.getElementById('agy-buddy-popover') as unknown as MinEl;
  assert.ok(pill, 'Button must still mount via floating corner fallback when input box is absent');
  assert.equal(pill.parentElement, body);
  assert.equal(pill.classList.contains('is-floating-fallback'), true);

  firePointerDown(pill);
  assert.equal(ctrl.isOpen(), true);
  assert.equal(pop.classList.contains('is-open'), true);
  firePointerDown(pill);
  assert.equal(ctrl.isOpen(), false);
  assert.equal(pop.classList.contains('is-open'), false);

  // Case 2: Clean Antigravity input-box mounts WITHOUT #gemini-neko-stats-bar -> migrates inline seamlessly
  composerMounted = true;
  body.appendChild(composerParent);
  composerParent.appendChild(pureInputBox);
  ctrl.mountControls();

  assert.equal(pill.classList.contains('is-floating-fallback'), false);
  assert.equal(pill.previousElementSibling, pureInputBox);
  assert.equal(doc.getElementById('gemini-neko-stats-bar'), null);

  firePointerDown(pill);
  assert.equal(ctrl.isOpen(), true);
  firePointerDown(pill);
  assert.equal(ctrl.isOpen(), false);

  ctrl.dispose();
});

test('setup.mjs supports --app-asar flag and --uninstall losslessly removes widget while cleaning residual state files', () => {
  const parsed = parseArgs(['--app-asar', '/custom/antigravity/resources/app.asar', '--no-watcher']);
  assert.equal(parsed.appAsar, '/custom/antigravity/resources/app.asar');
  assert.equal(parsed.noWatcher, true);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-uninstall-test-'));
  try {
    const fakeHome = path.join(tempDir, 'home');
    const asarPath = path.join(tempDir, 'custom', 'resources', 'app.asar');
    fs.mkdirSync(path.dirname(asarPath), { recursive: true });

    buildSyntheticAsar(asarPath, {
      'dist/main.js': Buffer.from('const base = 1;\n// ===== GEMINI_NEKO_HUD_BEGIN =====\n// neko\n// ===== GEMINI_NEKO_HUD_END =====\n', 'utf8'),
      'dist/preload.js': Buffer.from('const pre = 1;\n// ===== HAKIMI_STICKERS =====\n', 'utf8'),
    });

    const archive = readAsarArchive(asarPath);
    setAsarEntryText(
      archive,
      'dist/main.js',
      upsertMarkedBlock(getAsarEntryText(archive, 'dist/main.js')!, AGY_BUDDY_BEGIN, AGY_BUDDY_END, buildMainBridgeBlock()),
    );
    setAsarEntryText(
      archive,
      'dist/preload.js',
      upsertMarkedBlock(getAsarEntryText(archive, 'dist/preload.js')!, AGY_BUDDY_BEGIN, AGY_BUDDY_END, buildPreloadWidgetBlock()),
    );
    writeAsarArchive(asarPath, archive, { createBackup: true });

    const dataDir = resolveDataDir(fakeHome);
    fs.mkdirSync(dataDir, { recursive: true });
    writeJsonAtomic(path.join(dataDir, 'launcher-target.json'), { asarPath });
    writeJsonAtomic(path.join(dataDir, 'last-patch-result.json'), { status: 'applied' });
    fs.writeFileSync(`${asarPath}.agy-buddy.staged`, 'STAGED', 'utf8');

    const res = uninstallWidget({ appAsar: asarPath, homeDir: fakeHome });
    assert.equal(res.restored, true);

    const restored = readAsarArchive(asarPath);
    const restoredMain = getAsarEntryText(restored, 'dist/main.js')!;
    const restoredPreload = getAsarEntryText(restored, 'dist/preload.js')!;
    assert.ok(!restoredMain.includes(AGY_BUDDY_BEGIN));
    assert.ok(!restoredPreload.includes(AGY_BUDDY_BEGIN));
    assert.ok(restoredMain.includes('GEMINI_NEKO_HUD_BEGIN'));
    assert.ok(restoredPreload.includes('HAKIMI_STICKERS'));

    assert.equal(fs.existsSync(`${asarPath}.agy-buddy.staged`), false);
    assert.equal(fs.existsSync(`${asarPath}.agy-buddy.bak`), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'launcher-target.json')), false);
    assert.equal(fs.existsSync(path.join(dataDir, 'last-patch-result.json')), false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
