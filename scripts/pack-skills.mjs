import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const packagesDir = path.join(repoRoot, 'packages');

const FORBIDDEN_SKILL_PATTERNS = [
  { label: 'Antigravity sidecar URI', re: /sidecar:\/\//i },
  { label: 'Antigravity customization URI', re: /customization:\/\//i },
  { label: 'Antigravity MCP tool name', re: /\bbuddy_start_task\b/ },
  { label: 'Antigravity invoke_subagent binding', re: /\binvoke_subagent\b/ },
  { label: 'Antigravity hooks.json reference', re: /\bhooks\.json\b/ },
];

const FORBIDDEN_SCRIPT_NETWORK_PATTERNS = [
  { label: 'autonomous fetch call', re: /\bfetch\s*\(/ },
  { label: 'npm registry endpoint', re: /registry\.npmjs\.org/i },
  { label: 'GitHub API endpoint', re: /api\.github\.com/i },
  { label: 'Antigravity plugin data path', re: /\.gemini[\\/]antigravity/i },
  { label: 'Antigravity host injection leakage', re: /\b(?:AGY_BUDDY_WIDGET|app\.asar|ipcMain|ipcRenderer|setup\.mjs)\b/ },
  { label: 'dynamic eval/Function obfuscation', re: /\b(?:eval\s*\(|new\s+Function\s*\()/ },
  { label: 'oversized Base64 payload', re: /['"][A-Za-z0-9+/]{256,}={0,2}['"]/ },
];

const MAX_RECOMMENDED_SCRIPT_BYTES = 35 * 1024;
const MAX_LINE_LENGTH_UNMINIFIED = 1000;

function validateNoLocalLeaks(relPath, content) {
  const userName = os.userInfo().username;
  const checks = [
    { label: 'hardcoded C:\\Users path', re: /C:[\\/]Users[\\/]/i },
    { label: 'hardcoded Program Files path', re: /C:[\\/]Program Files/i },
    { label: 'hardcoded local workspace path', re: /(?:workbuddy|antigravity)[\\/]tools/i },
    { label: 'GitHub PAT leak', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
    { label: 'OpenAI/Anthropic style key leak', re: /\bsk-[A-Za-z0-9_-]{20,}\b/ },
    { label: 'AWS access key leak', re: /\bAKIA[0-9A-Z]{16}\b/ },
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

function parseSkillFrontmatter(markdownText) {
  const match = markdownText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match?.[1]) {
    throw new Error('SKILL.md must begin with valid YAML frontmatter delimited by ---');
  }
  const fields = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const idx = rawLine.indexOf(':');
    if (idx <= 0) continue;
    const key = rawLine.slice(0, idx).trim();
    const val = rawLine.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    fields[key] = val;
  }
  return fields;
}

function collectSkillFiles(skillDir, relPrefix = '') {
  const out = [];
  for (const entry of fs.readdirSync(skillDir, { withFileTypes: true })) {
    const full = path.join(skillDir, entry.name);
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      throw new Error(`Symlink is forbidden inside standalone Skill package: ${rel}`);
    }
    if (entry.isDirectory()) {
      out.push(...collectSkillFiles(full, rel));
    } else if (entry.isFile()) {
      out.push({ full, rel });
    }
  }
  return out;
}

function validateSkillPackage(skillName) {
  const skillDir = path.join(packagesDir, skillName);
  if (!fs.existsSync(skillDir) || !fs.statSync(skillDir).isDirectory()) {
    throw new Error(`Missing standalone Skill directory: ${skillDir}`);
  }

  const rootEntries = fs.readdirSync(skillDir);
  if (!rootEntries.includes('SKILL.md')) {
    throw new Error(`${skillName} must contain uppercase SKILL.md directly at its root.`);
  }
  if (rootEntries.includes(skillName)) {
    throw new Error(`${skillName} must not contain a nested folder with the same name.`);
  }

  const skillMdPath = path.join(skillDir, 'SKILL.md');
  const skillMd = fs.readFileSync(skillMdPath, 'utf8');
  const frontmatter = parseSkillFrontmatter(skillMd);
  if (frontmatter.name !== skillName) {
    throw new Error(
      `SKILL.md frontmatter name "${frontmatter.name || ''}" must match folder name "${skillName}"`,
    );
  }
  if (!frontmatter.description || frontmatter.description.length < 20) {
    throw new Error(`${skillName}/SKILL.md frontmatter description must clearly specify intent & triggers.`);
  }

  for (const rule of FORBIDDEN_SKILL_PATTERNS) {
    if (rule.re.test(skillMd)) {
      throw new Error(`${skillName}/SKILL.md contains platform lock-in (${rule.label})`);
    }
  }

  const files = collectSkillFiles(skillDir);
  const relSet = new Set(files.map((f) => f.rel));
  for (const requiredScript of ['scripts/inspect-buddy.mjs', 'scripts/run-buddy.mjs']) {
    if (!relSet.has(requiredScript)) {
      throw new Error(
        `Missing compiled script ${skillName}/${requiredScript}. Run "npm run build" first.`,
      );
    }
  }

  for (const file of files) {
    if (file.rel.startsWith('node_modules/') || file.rel === 'node_modules') {
      throw new Error(`${skillName} must not contain node_modules`);
    }
    if (/\.(?:vsix|asar|exe|dll|so|dylib|node|zip|tar|gz)$/i.test(file.rel)) {
      throw new Error(`${skillName} must not contain binary/archive file: ${file.rel}`);
    }
    const content = fs.readFileSync(file.full, 'utf8');
    validateNoLocalLeaks(`${skillName}/${file.rel}`, content);
    if (file.rel.startsWith('scripts/') && file.rel.endsWith('.mjs')) {
      const stat = fs.statSync(file.full);
      if (stat.size > MAX_RECOMMENDED_SCRIPT_BYTES) {
        throw new Error(`${skillName}/${file.rel} exceeds ${MAX_RECOMMENDED_SCRIPT_BYTES} bytes (${stat.size} bytes)`);
      }
      const lines = content.split(/\r?\n/);
      if (lines.length < 40 || lines.some((line) => line.length > MAX_LINE_LENGTH_UNMINIFIED)) {
        throw new Error(`${skillName}/${file.rel} appears minified; Agensi.io requires clean unminified source.`);
      }
      for (const rule of FORBIDDEN_SCRIPT_NETWORK_PATTERNS) {
        if (rule.re.test(content)) {
          throw new Error(
            `${skillName}/${file.rel} violates Agensi.io compliance rule: ${rule.label}`,
          );
        }
      }
      // Verify single-file standalone execution from an isolated temp dir
      const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agb-skill-iso-'));
      try {
        const isolatedScript = path.join(isolatedDir, path.basename(file.full));
        fs.copyFileSync(file.full, isolatedScript);
        execFileSync(process.execPath, [isolatedScript, '--help'], {
          cwd: isolatedDir,
          stdio: 'pipe',
          windowsHide: true,
        });
      } finally {
        fs.rmSync(isolatedDir, { recursive: true, force: true });
      }
    }
  }

  return files;
}

function createZipArchive(stagingDir, skillName, outZipPath) {
  if (fs.existsSync(outZipPath)) {
    fs.rmSync(outZipPath, { force: true });
  }
  if (process.platform === 'win32') {
    const srcFolder = path.join(stagingDir, skillName);
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${srcFolder.replace(/'/g, "''")}' -DestinationPath '${outZipPath.replace(/'/g, "''")}' -CompressionLevel Optimal`,
      ],
      { stdio: 'inherit', windowsHide: true },
    );
    return;
  }

  execFileSync('zip', ['-r', '-q', outZipPath, skillName], {
    cwd: stagingDir,
    stdio: 'inherit',
  });
}

const pkgManifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const version = typeof pkgManifest.version === 'string' ? pkgManifest.version.trim() : '0.4.3';

const skillName = 'codebuddy-cli-delegate';
const files = validateSkillPackage(skillName);

const releaseSkillsDir = path.join(repoRoot, 'release', 'skills');
const stagingRoot = path.join(releaseSkillsDir, 'staging');
const stagingSkillDir = path.join(stagingRoot, skillName);

fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.mkdirSync(stagingSkillDir, { recursive: true });

for (const file of files) {
  const dest = path.join(stagingSkillDir, ...file.rel.split('/'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file.full, dest);
}

const zipName = `${skillName}-v${version}.zip`;
const zipPath = path.join(releaseSkillsDir, zipName);
createZipArchive(stagingRoot, skillName, zipPath);
fs.rmSync(stagingRoot, { recursive: true, force: true });

const buf = fs.readFileSync(zipPath);
const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
const shaPath = `${zipPath}.sha256`;
fs.writeFileSync(shaPath, `${sha256}  ${zipName}\n`, 'utf8');

console.log(`[pack-skills] Created ${zipPath} (${buf.length} bytes, ${files.length} files)`);
for (const file of files) {
  const sizeKb = (fs.statSync(file.full).size / 1024).toFixed(2);
  console.log(`[pack-skills]   - ${skillName}/${file.rel}: ${sizeKb} KB`);
}
console.log(`[pack-skills] SHA-256: ${sha256}`);
console.log(`[pack-skills] Checksum file: ${shaPath}`);
