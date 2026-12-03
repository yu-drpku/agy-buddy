import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const ALLOWED_MANIFEST_KEYS = new Set([
  'name',
  'displayName',
  'description',
  'version',
  'logo',
  'author',
  'homepage',
  'repository',
  'suggestedPrompts',
  'disabled',
]);

const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;

const BUNDLE_FILES = [
  'plugin.json',
  'mcp_config.json',
  'hooks.json',
  'LICENSE',
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  path.join('assets', 'logo.svg'),
  path.join('rules', 'AGENTS.md'),
  path.join('skills', 'buddy-delegate', 'SKILL.md'),
  path.join('skills', 'buddy-panel', 'SKILL.md'),
  path.join('agents', 'buddy-runner.md'),
  path.join('sidecars', 'dashboard', 'sidecar.json'),
  path.join('sidecars', 'dashboard', 'main.mjs'),
  path.join('sidecars', 'dashboard', 'index.html'),
  path.join('dist', 'server.mjs'),
  path.join('dist', 'sidecar.mjs'),
  path.join('dist', 'hook-guard.mjs'),
  path.join('dist', 'dock-widget.js'),
  path.join('scripts', 'prelaunch-apply.mjs'),
  path.join('scripts', 'apply-asar-on-exit.mjs'),
];

function validateNoLocalLeaks(relPath, content) {
  const userName = os.userInfo().username;
  const checks = [
    { label: 'hardcoded C:\\Users path', re: /C:[\\/]Users[\\/]/i },
    { label: 'hardcoded Program Files path', re: /C:[\\/]Program Files/i },
    { label: 'hardcoded local workspace path', re: /(?:workbuddy|antigravity)[\\/]tools/i },
  ];
  if (userName && userName.length >= 2) {
    checks.push({
      label: 'local OS username',
      re: new RegExp(userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    });
  }
  for (const check of checks) {
    if (check.re.test(content)) {
      throw new Error(`Security check failed for ${relPath}: detected ${check.label}`);
    }
  }
}

function validateBundle() {
  const manifestPath = path.join(repoRoot, 'plugin.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  for (const key of Object.keys(manifest)) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) {
      throw new Error(`Invalid top-level key in plugin.json for AGY Market: ${key}`);
    }
  }

  const name = typeof manifest.name === 'string' ? manifest.name.trim() : '';
  const version = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  const logo = typeof manifest.logo === 'string' ? manifest.logo.trim() : '';
  if (!name || !version) {
    throw new Error('plugin.json must declare non-empty name and version');
  }
  if (!logo || logo.includes('..') || /^(https?:|data:|file:)/i.test(logo)) {
    throw new Error(`plugin.json logo must be a safe local relative path, got: ${logo}`);
  }

  const sidecarJsonPath = path.join(repoRoot, 'sidecars', 'dashboard', 'sidecar.json');
  const sidecarCfg = JSON.parse(fs.readFileSync(sidecarJsonPath, 'utf8'));
  if (sidecarCfg.command !== 'node') {
    throw new Error(
      `Release sidecars/dashboard/sidecar.json must declare generic "command": "node", got: ${sidecarCfg.command}`,
    );
  }
  const hasAuxView = Boolean(
    sidecarCfg.has_web_ui &&
      Array.isArray(sidecarCfg.ui_config?.views) &&
      sidecarCfg.ui_config.views.some((v) => v.entrypoint === 'SIDECAR_UI_ENTRYPOINT_AUX_PANE'),
  );
  if (!hasAuxView) {
    throw new Error('sidecars/dashboard/sidecar.json must declare has_web_ui=true and AUX_PANE view');
  }

  for (const relPath of BUNDLE_FILES) {
    const full = path.join(repoRoot, relPath);
    if (!fs.existsSync(full)) {
      throw new Error(`Missing required release bundle file: ${relPath}`);
    }
    if (fs.lstatSync(full).isSymbolicLink()) {
      throw new Error(`Symlink is forbidden in release bundle: ${relPath}`);
    }
    const content = fs.readFileSync(full, 'utf8');
    validateNoLocalLeaks(relPath, content);
  }

  return { name, version };
}

const { name, version } = validateBundle();
const releaseDir = path.join(repoRoot, 'release');
const stagingRoot = path.join(releaseDir, 'staging');
const stagingPluginDir = path.join(stagingRoot, name);

fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.mkdirSync(stagingPluginDir, { recursive: true });

for (const relPath of BUNDLE_FILES) {
  const srcPath = path.join(repoRoot, relPath);
  const destPath = path.join(stagingPluginDir, relPath);
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
}

const archiveName = `${name}-v${version}.tar.gz`;
const archivePath = path.join(releaseDir, archiveName);
if (fs.existsSync(archivePath)) {
  fs.rmSync(archivePath, { force: true });
}

execFileSync('tar', ['-czf', archivePath, '-C', stagingRoot, name], {
  stdio: 'inherit',
  windowsHide: true,
});

const zipName = `${name}-v${version}.zip`;
const zipPath = path.join(releaseDir, zipName);
if (fs.existsSync(zipPath)) {
  fs.rmSync(zipPath, { force: true });
}
if (process.platform === 'win32') {
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Compress-Archive -Path '${stagingPluginDir.replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -CompressionLevel Optimal`,
    ],
    { stdio: 'inherit', windowsHide: true },
  );
} else {
  execFileSync('zip', ['-r', '-q', zipPath, name], {
    cwd: stagingRoot,
    stdio: 'inherit',
  });
}

fs.rmSync(stagingRoot, { recursive: true, force: true });

const archiveBuf = fs.readFileSync(archivePath);
if (archiveBuf.length > MAX_ARCHIVE_BYTES) {
  throw new Error(`Release archive exceeds 100MB limit: ${archiveBuf.length} bytes`);
}

const sha256 = crypto.createHash('sha256').update(archiveBuf).digest('hex');
const shaPath = `${archivePath}.sha256`;
fs.writeFileSync(shaPath, `${sha256}  ${archiveName}\n`, 'utf8');

const zipBuf = fs.readFileSync(zipPath);
if (zipBuf.length > MAX_ARCHIVE_BYTES) {
  throw new Error(`Release zip exceeds 100MB limit: ${zipBuf.length} bytes`);
}
const zipSha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');
const zipShaPath = `${zipPath}.sha256`;
fs.writeFileSync(zipShaPath, `${zipSha256}  ${zipName}\n`, 'utf8');

console.log(`[pack-release] Created ${archivePath} (${archiveBuf.length} bytes)`);
console.log(`[pack-release] SHA-256: ${sha256}`);
console.log(`[pack-release] Checksum file: ${shaPath}`);
console.log(`[pack-release] Created ${zipPath} (${zipBuf.length} bytes)`);
console.log(`[pack-release] ZIP SHA-256: ${zipSha256}`);
console.log(`[pack-release] ZIP Checksum file: ${zipShaPath}`);
