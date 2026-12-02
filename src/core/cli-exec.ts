import fs from 'node:fs';
import path from 'node:path';

export interface ResolvedExecutable {
  command: string;
  prefixArgs: string[];
  displayPath: string;
  kind: 'native' | 'npm-js' | 'cmd-fallback';
}

const CMD_UNSAFE_META_RE = /[&|<>^%!"\r\n]/;

export function isFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isExecutablePosix(filePath: string): boolean {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function unwrapWindowsCmd(cmdPath: string): ResolvedExecutable {
  const dir = path.dirname(cmdPath);
  const pkgBase = path.join(dir, 'node_modules', '@tencent-ai', 'codebuddy-code');
  const candidates = [
    path.join(pkgBase, 'bin', 'codebuddy'),
    path.join(pkgBase, 'bin', 'codebuddy.js'),
    path.join(pkgBase, 'dist', 'cli.js'),
    path.join(pkgBase, 'cli.js'),
  ];
  for (const jsPath of candidates) {
    if (isFile(jsPath)) {
      return {
        command: process.execPath,
        prefixArgs: [jsPath],
        displayPath: cmdPath,
        kind: 'npm-js',
      };
    }
  }

  try {
    const content = fs.readFileSync(cmdPath, 'utf8');
    const match = content.match(/%dp0%[\\/]([^\s"']+\bcodebuddy(?:\.[cm]?js)?)/i);
    if (match?.[1]) {
      const candidate = path.resolve(dir, match[1].replace(/[\\/]+/g, path.sep));
      if (isFile(candidate)) {
        return {
          command: process.execPath,
          prefixArgs: [candidate],
          displayPath: cmdPath,
          kind: 'npm-js',
        };
      }
    }
  } catch {
    // Ignore read errors and fall back to cmd.exe wrapper.
  }

  return {
    command: process.env.ComSpec || 'cmd.exe',
    prefixArgs: ['/d', '/s', '/c', cmdPath],
    displayPath: cmdPath,
    kind: 'cmd-fallback',
  };
}

/**
 * Ensures dynamic arguments cannot inject cmd.exe shell metacharacters when falling back to a `.cmd` shim.
 */
export function assertArgsSafeForExecutable(resolved: ResolvedExecutable, args: string[]): void {
  if (resolved.kind !== 'cmd-fallback') return;
  for (const arg of args) {
    if (CMD_UNSAFE_META_RE.test(arg)) {
      throw new Error(
        'Refusing to execute codebuddy via cmd.exe fallback with shell metacharacters in arguments. Install native codebuddy or standard npm JS entrypoint.',
      );
    }
  }
}

function getSearchDirs(): string[] {
  const rawPath = process.env.PATH || process.env.Path || '';
  const dirs = rawPath
    .split(path.delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  if (process.platform === 'win32' && process.env.APPDATA) {
    dirs.push(path.join(process.env.APPDATA, 'npm'));
  }

  return [...new Set(dirs)];
}

/**
 * Resolves local `codebuddy` CLI executable, unwrapping Windows npm `.cmd` shims
 * directly to `node.exe` + JS entrypoint so stdin piping works without `shell: true`.
 */
export function resolveCodebuddyExecutable(): ResolvedExecutable | null {
  const envBin = process.env.CODEBUDDY_BIN?.trim();
  if (envBin && isFile(envBin)) {
    const lower = envBin.toLowerCase();
    if (process.platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'))) {
      return unwrapWindowsCmd(envBin);
    }
    if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
      return {
        command: process.execPath,
        prefixArgs: [envBin],
        displayPath: envBin,
        kind: 'npm-js',
      };
    }
    return {
      command: envBin,
      prefixArgs: [],
      displayPath: envBin,
      kind: 'native',
    };
  }

  const dirs = getSearchDirs();

  if (process.platform === 'win32') {
    for (const dir of dirs) {
      const exePath = path.join(dir, 'codebuddy.exe');
      if (isFile(exePath)) {
        return {
          command: exePath,
          prefixArgs: [],
          displayPath: exePath,
          kind: 'native',
        };
      }
    }
    for (const dir of dirs) {
      const cmdPath = path.join(dir, 'codebuddy.cmd');
      if (isFile(cmdPath)) {
        return unwrapWindowsCmd(cmdPath);
      }
    }
    return null;
  }

  for (const dir of dirs) {
    const binPath = path.join(dir, 'codebuddy');
    if (isExecutablePosix(binPath)) {
      return {
        command: binPath,
        prefixArgs: [],
        displayPath: binPath,
        kind: 'native',
      };
    }
  }

  return null;
}
