export type WorkbuddyMode = 'readonly' | 'write';

export type EffortLevel = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export const READONLY_TOOLS = [
  'Read',
  'Glob',
  'Grep',
  'LSP',
  'WebFetch',
  'WebSearch',
  'ViewImage',
] as const;

export const READONLY_DISALLOWED_TOOLS = [
  'Write',
  'Edit',
  'Bash',
  'PowerShell',
  'NotebookEdit',
  'ComputerUse',
  'REPL',
  'Agent',
  'AskUserQuestion',
  'AskUserForStructuredInput',
  'WeChatReply',
  'WeComReply',
  'PushNotification',
] as const;

export const WRITE_DISALLOWED_TOOLS = [
  'AskUserQuestion',
  'AskUserForStructuredInput',
  'WeChatReply',
  'WeComReply',
  'PushNotification',
  'ComputerUse',
] as const;

export const HEADLESS_SYSTEM_APPEND =
  'You are running as a headless sub-agent delegated by a host coding agent. Be concise, factual, cite exact file paths and line numbers, never ask interactive questions, and respect the configured tool permissions.';

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
const UNSAFE_CONTROL_RE = /[\r\n\0]/;

function assertSafeIdentifier(value: string, label: string): string {
  const trimmed = value.trim();
  if (!SAFE_ID_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: contains disallowed characters or leading dash.`);
  }
  return trimmed;
}

function assertCleanString(value: string, label: string): string {
  if (UNSAFE_CONTROL_RE.test(value)) {
    throw new Error(`Invalid ${label}: control characters or newlines are not permitted.`);
  }
  return value;
}

export interface StartTaskArgsInput {
  mode?: WorkbuddyMode;
  sessionId?: string;
  model?: string;
  fallbackModel?: string;
  effort?: EffortLevel;
  maxTurns?: number;
  addDirs?: string[];
  appendSystemPrompt?: string;
  noSessionPersistence?: boolean;
}

/**
 * Builds deterministic CLI arguments for headless `codebuddy` execution.
 * Prompt text is intentionally never included in argv; callers pipe it via stdin.
 */
export function buildCodebuddyArgs(input: StartTaskArgsInput = {}): string[] {
  const mode: WorkbuddyMode = input.mode ?? 'readonly';
  const args: string[] = ['-p', '--output-format', 'stream-json', '--verbose'];

  if (mode === 'readonly') {
    args.push(
      '--tools',
      READONLY_TOOLS.join(','),
      '--allowedTools',
      READONLY_TOOLS.join(','),
      '--disallowedTools',
      READONLY_DISALLOWED_TOOLS.join(','),
      '--permission-mode',
      'dontAsk',
    );
  } else {
    args.push(
      '--permission-mode',
      'bypassPermissions',
      '-y',
      '--disallowedTools',
      WRITE_DISALLOWED_TOOLS.join(','),
    );
  }

  if (input.sessionId) {
    args.push('-r', assertSafeIdentifier(input.sessionId, 'session_id'));
  }
  if (input.model) {
    args.push('--model', assertSafeIdentifier(input.model, 'model'));
  }
  if (input.fallbackModel) {
    args.push('--fallback-model', assertSafeIdentifier(input.fallbackModel, 'fallback_model'));
  }
  if (input.effort) {
    args.push('--effort', input.effort);
  }
  if (input.maxTurns !== undefined) {
    if (!Number.isInteger(input.maxTurns) || input.maxTurns < 1 || input.maxTurns > 100) {
      throw new Error('Invalid max_turns: expected integer between 1 and 100.');
    }
    args.push('--max-turns', String(input.maxTurns));
  }
  if (input.addDirs?.length) {
    for (const dir of input.addDirs) {
      const cleaned = typeof dir === 'string' ? dir.trim() : '';
      if (!cleaned) continue;
      assertCleanString(cleaned, 'add_dirs');
      if (cleaned.startsWith('-')) {
        throw new Error('Invalid add_dirs entry: directory path cannot start with "-".');
      }
      args.push('--add-dir', cleaned);
    }
  }
  if (input.noSessionPersistence) {
    args.push('--no-session-persistence');
  }

  const extraPrompt = input.appendSystemPrompt?.trim();
  if (extraPrompt) {
    assertCleanString(extraPrompt, 'append_system_prompt');
  }
  const combinedAppend = extraPrompt
    ? `${HEADLESS_SYSTEM_APPEND} ${extraPrompt}`
    : HEADLESS_SYSTEM_APPEND;
  args.push('--append-system-prompt', combinedAppend);

  return args;
}
