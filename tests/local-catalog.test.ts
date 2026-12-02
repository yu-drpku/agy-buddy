import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  parseCreditMultiplier,
  readDynamicModelCatalog,
} from '../src/core/local-catalog.js';
import {
  encodeProjectDirName,
  readLocalCodebuddyProjects,
} from '../src/core/local-projects.js';

test('parseCreditMultiplier extracts numeric multipliers across official formats', () => {
  assert.equal(parseCreditMultiplier('x0.00 credits'), 0);
  assert.equal(parseCreditMultiplier('x0.51 credits'), 0.51);
  assert.equal(parseCreditMultiplier('x2.00 credits'), 2);
  assert.equal(parseCreditMultiplier('0x'), 0);
  assert.equal(parseCreditMultiplier('0.18x'), 0.18);
  assert.equal(parseCreditMultiplier('free'), null);
  assert.equal(parseCreditMultiplier(undefined), null);
});

test('readDynamicModelCatalog parses dynamic .info storage, active/expired promotions, and never exposes secrets', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agwb-catalog-'));
  try {
    const cbDir = path.join(tempRoot, 'cb');
    const storageDir = path.join(cbDir, 'local_storage');
    fs.mkdirSync(storageDir, { recursive: true });

    const entryPayload = {
      userId: 'secret-user-id-should-not-leak',
      ts: 1_795_782_248_187,
      data: {
        agents: [
          { name: 'cli', models: ['hy4flash-free', 'deepseek-v4-pro', 'hy4std'] },
        ],
        models: [
          {
            id: 'deepseek-v4-pro',
            name: 'DeepSeek-V4-Pro',
            vendor: 'f',
            credits: 'x0.51 credits',
            maxInputTokens: 1000000,
            maxOutputTokens: 128000,
            supportsImages: true,
            supportsToolCall: true,
          },
          {
            id: 'hy4std',
            name: 'Hy4',
            vendor: 'j',
            credits: 'x0.29 credits',
            maxInputTokens: 960000,
            maxOutputTokens: 64000,
          },
          {
            id: 'hy4flash-free',
            name: 'Hy4 flash',
            vendor: 'j',
            credits: 'x0.03 credits',
            maxInputTokens: 960000,
            maxOutputTokens: 64000,
          },
          {
            id: 'kling-video-v3',
            name: 'Kling-Video-V3',
            tags: ['text-to-video'],
          },
        ],
        modelPromotions: [
          {
            id: 'promo-active',
            enabled: true,
            modelIds: ['hy4flash-free'],
            badge: { label: '限时免费', color: '#009273' },
            discount: { discountedCredits: '0x', factor: 0 },
            schedule: {
              validFrom: '2026-11-01T00:00:00+08:00',
              validUntil: '2026-12-01T00:00:00+08:00',
            },
            hover: { textZh: '限时免费额度' },
          },
          {
            id: 'promo-expired',
            enabled: true,
            modelIds: ['hy4std'],
            badge: { label: '已过期优惠' },
            discount: { discountedCredits: '0x', factor: 0 },
            schedule: {
              validFrom: '2025-01-01T00:00:00+08:00',
              validUntil: '2025-02-01T00:00:00+08:00',
            },
          },
        ],
      },
    };

    fs.writeFileSync(
      path.join(storageDir, 'entry_randomhash123.info'),
      JSON.stringify([entryPayload]),
      'utf8',
    );

    const catalog = readDynamicModelCatalog(['extra-cli-model'], {
      codebuddyDir: cbDir,
      workbuddyDir: path.join(tempRoot, 'wb-missing'),
      nowMs: Date.parse('2026-11-27T12:00:00+08:00'),
    });

    assert.equal(catalog.source, 'codebuddy-cache');
    assert.ok(catalog.syncedAt);
    assert.equal(catalog.activePromotions.length, 1);
    assert.equal(catalog.activePromotions[0].id, 'promo-active');

    const serialized = JSON.stringify(catalog);
    assert.ok(!serialized.includes('secret-user-id-should-not-leak'));

    // Media-only non-CLI model should be excluded
    assert.ok(!catalog.models.some((m) => m.id === 'kling-video-v3'));

    // Active promotion turns hy4flash-free to 0x
    const freeModel = catalog.models.find((m) => m.id === 'hy4flash-free');
    assert.equal(freeModel?.effectiveMultiplier, 0);
    assert.equal(freeModel?.effectiveCreditsLabel, '0x 限时免费');

    // Expired promotion should NOT apply to hy4std
    const hy4 = catalog.models.find((m) => m.id === 'hy4std');
    assert.equal(hy4?.effectiveMultiplier, 0.29);
    assert.equal(hy4?.effectiveCreditsLabel, '0.29x');

    // CLI help model missing from cache should still be appended
    assert.ok(catalog.models.some((m) => m.id === 'extra-cli-model' && m.cliSupported));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('readDynamicModelCatalog can read real local cache if present without throwing', () => {
  const catalog = readDynamicModelCatalog(['hy4flash-free']);
  assert.ok(Array.isArray(catalog.models));
  assert.ok(catalog.models.some((m) => m.id === 'hy4flash-free'));
});

test('readLocalCodebuddyProjects discovers projects and recent sessions read-only', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agwb-projects-'));
  try {
    const cbDir = path.join(tempRoot, 'cb');
    const existingWorkspace = path.join(tempRoot, 'my-repo');
    fs.mkdirSync(existingWorkspace, { recursive: true });

    const encoded = encodeProjectDirName(existingWorkspace);
    const projectSessDir = path.join(cbDir, 'projects', encoded);
    fs.mkdirSync(projectSessDir, { recursive: true });
    fs.writeFileSync(path.join(projectSessDir, 'sess_123.jsonl'), '{"type":"init"}\n', 'utf8');
    fs.writeFileSync(
      path.join(cbDir, 'history.jsonl'),
      `${JSON.stringify({ display: 'Check tests', timestamp: 1795780000000, project: existingWorkspace })}\nbad-json-line\n`,
      'utf8',
    );

    const snapshot = readLocalCodebuddyProjects({ codebuddyDir: cbDir });
    assert.equal(snapshot.projects.length, 1);
    assert.equal(snapshot.projects[0].path, existingWorkspace);
    assert.equal(snapshot.projects[0].exists, true);
    assert.equal(snapshot.projects[0].sessionCount, 1);
    assert.equal(snapshot.projects[0].historyCount, 1);
    assert.equal(snapshot.projects[0].lastPromptPreview, 'Check tests');

    assert.equal(snapshot.recentSessions.length, 1);
    assert.equal(snapshot.recentSessions[0].sessionId, 'sess_123');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
