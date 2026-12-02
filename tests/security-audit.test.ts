import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const SCAN_DIRS = [
  'src',
  'scripts',
  'sidecars',
  'skills',
  'packages',
  'agents',
  'rules',
  'tests',
  'dist',
];
const SCAN_ROOT_FILES = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'package.json',
  'tsconfig.json',
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'LICENSE',
  '双击完成小窗挂载.bat',
];

function collectFiles(): string[] {
  const out: string[] = [];
  for (const name of SCAN_ROOT_FILES) {
    const full = path.join(repoRoot, name);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      out.push(full);
    }
  }
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = path.relative(repoRoot, full).replace(/\\/g, '/');
        if (rel === 'tests/security-audit.test.ts') continue;
        out.push(full);
      }
    }
  };
  for (const dir of SCAN_DIRS) {
    walk(path.join(repoRoot, dir));
  }
  return out;
}

test('Repository and compiled bundles contain zero personal info, local paths, or credential leaks', () => {
  const userName = os.userInfo().username;
  const rules: Array<{ label: string; pattern: RegExp }> = [
    { label: 'hardcoded Windows Users path', pattern: /C:[\\/]Users[\\/]/i },
    { label: 'hardcoded Windows Program Files path', pattern: /C:[\\/]Program Files/i },
    { label: 'hardcoded local workspace path', pattern: /(?:workbuddy|antigravity)[\\/]tools/i },
    { label: 'GitHub PAT leak', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
    { label: 'OpenAI/Anthropic style key leak', pattern: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
    { label: 'AWS access key leak', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  ];

  if (userName && userName.length >= 2) {
    rules.push({
      label: 'local OS username',
      pattern: new RegExp(userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    });
  }

  const findings: string[] = [];
  for (const file of collectFiles()) {
    const rel = path.relative(repoRoot, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');
    for (const rule of rules) {
      if (rule.pattern.test(content)) {
        findings.push(`${rel}: matched ${rule.label}`);
      }
    }
  }

  assert.deepEqual(findings, [], `Unexpected leaks found:\n${findings.join('\n')}`);
});

test('Repository sidecars/dashboard/sidecar.json keeps generic command "node"', () => {
  const sidecarJsonPath = path.join(repoRoot, 'sidecars', 'dashboard', 'sidecar.json');
  const parsed = JSON.parse(fs.readFileSync(sidecarJsonPath, 'utf8')) as { command?: string };
  assert.equal(parsed.command, 'node');
});

test('Agensi.io standalone skill obeys open SKILL.md format and zero outbound network calls', () => {
  const skillName = 'codebuddy-cli-delegate';
  const skillRoot = path.join(repoRoot, 'packages', skillName);
  const rootEntries = fs.readdirSync(skillRoot);

  assert.ok(rootEntries.includes('SKILL.md'), 'Must include uppercase SKILL.md at Skill root');
  assert.ok(!rootEntries.includes(skillName), 'Must not nest duplicate folder');

  const skillMd = fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8');
  assert.match(skillMd, /^---\r?\n[\s\S]*?\bname:\s*codebuddy-cli-delegate\b/);
  assert.ok(!skillMd.includes('sidecar://'));
  assert.ok(!skillMd.includes('customization://'));
  assert.ok(!skillMd.includes('buddy_start_task'));
  assert.ok(!skillMd.includes('invoke_subagent'));

  for (const scriptName of ['inspect-buddy.mjs', 'run-buddy.mjs']) {
    const scriptPath = path.join(skillRoot, 'scripts', scriptName);
    assert.ok(fs.existsSync(scriptPath), `Expected built script ${scriptName}`);
    const content = fs.readFileSync(scriptPath, 'utf8');
    const sizeBytes = fs.statSync(scriptPath).size;
    assert.ok(!/\bfetch\s*\(/.test(content), `${scriptName} must not invoke fetch()`);
    assert.ok(!content.includes('registry.npmjs.org'));
    assert.ok(!content.includes('api.github.com'));

    // Agensi.io 4 hard rules:
    // 1. Physical isolation: zero host-injection/Electron/setup leakage or binaries
    assert.ok(
      !/\b(?:AGY_BUDDY_WIDGET|app\.asar|ipcMain|ipcRenderer|setup\.mjs)\b/.test(content),
      `${scriptName} must not contain host injection code`,
    );
    assert.ok(!fs.existsSync(path.join(skillRoot, 'node_modules')), 'Skill must not contain node_modules');

    // 2. Unminified & non-obfuscated readable ESM
    const lines = content.split(/\r?\n/);
    assert.ok(lines.length >= 40, `${scriptName} must be unminified multi-line ESM`);
    assert.ok(
      lines.every((line) => line.length <= 1000),
      `${scriptName} must not contain minified lines > 1000 chars`,
    );
    assert.ok(!/\b(?:eval\s*\(|new\s+Function\s*\()/.test(content), `${scriptName} must not use eval/Function`);
    assert.ok(!/['"][A-Za-z0-9+/]{256,}={0,2}['"]/.test(content), `${scriptName} must not embed Base64 blobs`);

    // 3. Size budget & single-file standalone execution from isolated temp dir
    assert.ok(sizeBytes <= 35 * 1024, `${scriptName} exceeded 35KB cap (${sizeBytes} bytes)`);
    const isoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-skill-test-'));
    try {
      const isoScript = path.join(isoDir, scriptName);
      fs.copyFileSync(scriptPath, isoScript);
      const out = execFileSync(process.execPath, [isoScript, '--help'], {
        cwd: isoDir,
        encoding: 'utf8',
        windowsHide: true,
      });
      assert.ok(out.includes('Usage:'), `${scriptName} --help must run standalone in isolated dir`);
    } finally {
      fs.rmSync(isoDir, { recursive: true, force: true });
    }
  }

  // 4. Skill Frontmatter & prerequisites check
  assert.ok(skillMd.includes('Node.js >= 18'), 'SKILL.md must state Node.js 18+ prerequisite');
  assert.ok(skillMd.includes('codebuddy'), 'SKILL.md must state local codebuddy CLI prerequisite');
});
