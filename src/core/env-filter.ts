const EXACT_ALLOWED_ENV_KEYS = new Set([
  // Windows critical OS & shell resolution variables
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'COMSPEC',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'TEMP',
  'TMP',
  'PATH',
  'PATHEXT',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'COMMONPROGRAMFILES(X86)',
  'PROGRAMDATA',
  'PUBLIC',
  'OS',
  'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS',
  // POSIX runtime & locale variables
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'COLORTERM',
  'TZ',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'XDG_RUNTIME_DIR',
  // Network proxy & TLS certificate trust variables
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_ENV',
  'NODE_OPTIONS',
]);

const ALLOWED_ENV_PREFIXES = ['CODEBUDDY_', 'WORKBUDDY_', 'TENCENT_'];

const BLOCKED_ENV_PREFIXES = [
  'ANTIGRAVITY_',
  'GOOGLE_',
  'GEMINI_',
  'GCP_',
  'AWS_',
  'AZURE_',
  'OPENAI_',
  'ANTHROPIC_',
  'PLUGIN_',
];

const BLOCKED_EXACT_KEYS = new Set(['GITHUB_TOKEN', 'GH_TOKEN', 'NPM_TOKEN']);

/**
 * Builds a minimal, sanitized child environment for spawning `codebuddy` CLI.
 * Strips host agent / third-party tokens while preserving Windows OS fundamentals,
 * proxy settings, and CodeBuddy/WorkBuddy auth configuration variables.
 */
export function buildSafeChildEnv(
  sourceEnv: NodeJS.ProcessEnv = process.env,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  const seenLower = new Map<string, string>();
  const isWin = process.platform === 'win32';

  for (const [key, val] of Object.entries(sourceEnv)) {
    if (typeof val !== 'string') continue;
    const upper = key.toUpperCase();

    if (BLOCKED_EXACT_KEYS.has(upper)) continue;
    if (BLOCKED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))) continue;

    const isAllowedExact = EXACT_ALLOWED_ENV_KEYS.has(upper);
    const isAllowedPrefix = ALLOWED_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix));
    if (!isAllowedExact && !isAllowedPrefix) continue;

    if (isWin) {
      const lower = key.toLowerCase();
      const prevKey = seenLower.get(lower);
      if (prevKey) delete out[prevKey];
      seenLower.set(lower, key);
    }

    out[key] = val;
  }

  for (const [key, val] of Object.entries(extra)) {
    if (typeof val === 'string') {
      out[key] = val;
    }
  }

  return out;
}
