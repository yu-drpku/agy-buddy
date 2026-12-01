import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_MAX_INLINE_RESULT_CHARS = 12_000;

export interface BoundedResultOutput {
  text: string;
  truncated: boolean;
  fullLength: number;
  spillPath?: string;
}

/**
 * Truncates oversized sub-agent output before returning it into a host agent's context window,
 * spilling the complete output strictly into `os.tmpdir()` (never into the user's project directory).
 */
export function boundResultText(
  rawText: string,
  taskId: string,
  options?: { maxChars?: number; tempBaseDir?: string },
): BoundedResultOutput {
  if (!rawText) {
    return { text: '', truncated: false, fullLength: 0 };
  }

  const maxChars =
    typeof options?.maxChars === 'number' && options.maxChars >= 500
      ? Math.floor(options.maxChars)
      : DEFAULT_MAX_INLINE_RESULT_CHARS;

  if (rawText.length <= maxChars) {
    return { text: rawText, truncated: false, fullLength: rawText.length };
  }

  const safeId = (taskId || 'result').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'result';
  const spillDir = options?.tempBaseDir ?? path.join(os.tmpdir(), 'agy-buddy-results');
  let spillPath: string | undefined;

  try {
    fs.mkdirSync(spillDir, { recursive: true, mode: 0o700 });
    const candidate = path.join(spillDir, `${safeId}-${Date.now()}.txt`);
    fs.writeFileSync(candidate, rawText, { encoding: 'utf8', mode: 0o600 });
    spillPath = candidate;
  } catch {
    spillPath = undefined;
  }

  const head = rawText.slice(0, maxChars);
  const notice = spillPath
    ? `\n\n... [Output truncated: showed ${maxChars} of ${rawText.length} chars. Complete output saved to system temp file: ${spillPath}]`
    : `\n\n... [Output truncated: showed ${maxChars} of ${rawText.length} chars.]`;

  return {
    text: `${head}${notice}`,
    truncated: true,
    fullLength: rawText.length,
    ...(spillPath ? { spillPath } : {}),
  };
}
