const SAFE_SLUG_PART_RE = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * Fetches latest published version of `@tencent-ai/codebuddy-code` from npm registry.
 * Isolated exclusively to the Antigravity plugin/Sidecar update checker.
 */
export async function checkCliLatestVersion(
  timeoutMs = 6000,
): Promise<{ latestVersion?: string; error?: string }> {
  try {
    const res = await fetch('https://registry.npmjs.org/@tencent-ai/codebuddy-code/latest', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { error: `npm registry returned HTTP ${res.status}` };
    }
    const json = (await res.json()) as { version?: unknown };
    if (typeof json?.version === 'string' && json.version.trim()) {
      return { latestVersion: json.version.trim() };
    }
    return { error: 'npm registry response missing version field' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export function parseGithubSlug(repoUrl?: string): { owner: string; repo: string } | null {
  if (!repoUrl) return null;
  const match = repoUrl.match(/github\.com[/:]([^/]+)\/([^/.]+)(?:\.git)?(?:[/?#]|$)/i);
  if (!match?.[1] || !match?.[2]) return null;
  const owner = match[1].trim();
  const repo = match[2].trim();
  if (!SAFE_SLUG_PART_RE.test(owner) || !SAFE_SLUG_PART_RE.test(repo)) {
    return null;
  }
  return { owner, repo };
}

export function compareSemver(current?: string, latest?: string): boolean {
  if (!current || !latest) return false;
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (bv > av) return true;
    if (bv < av) return false;
  }
  return false;
}

export async function checkGithubPluginLatest(repoUrl?: string): Promise<{
  githubConfigured: boolean;
  repository?: string;
  latestVersion?: string;
  releaseUrl?: string;
  error?: string;
}> {
  const slug = parseGithubSlug(repoUrl);
  if (!slug) {
    return { githubConfigured: false };
  }
  const repoFull = `${slug.owner}/${slug.repo}`;
  try {
    const relRes = await fetch(
      `https://api.github.com/repos/${slug.owner}/${slug.repo}/releases/latest`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'agy-buddy' },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (relRes.ok) {
      const json = (await relRes.json()) as { tag_name?: string; html_url?: string };
      return {
        githubConfigured: true,
        repository: repoFull,
        latestVersion: json.tag_name?.replace(/^v/i, ''),
        releaseUrl: json.html_url,
      };
    }
    const tagsRes = await fetch(
      `https://api.github.com/repos/${slug.owner}/${slug.repo}/tags?per_page=1`,
      {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'agy-buddy' },
        signal: AbortSignal.timeout(6000),
      },
    );
    if (tagsRes.ok) {
      const tags = (await tagsRes.json()) as Array<{ name?: string }>;
      return {
        githubConfigured: true,
        repository: repoFull,
        latestVersion: tags[0]?.name?.replace(/^v/i, ''),
      };
    }
    return {
      githubConfigured: true,
      repository: repoFull,
      error: `GitHub API returned HTTP ${relRes.status}`,
    };
  } catch (err) {
    return {
      githubConfigured: true,
      repository: repoFull,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
