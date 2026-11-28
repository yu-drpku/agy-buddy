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
  'You are running as a headless sub-agent delegated by Google Antigravity. Be concise, factual, cite exact file paths and line numbers, never ask interactive questions, and respect the configured tool permissions.';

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
    args.push('-r', input.sessionId);
  }
  if (input.model) {
    args.push('--model', input.model);
  }
  if (input.fallbackModel) {
    args.push('--fallback-model', input.fallbackModel);
  }
  if (input.effort) {
    args.push('--effort', input.effort);
  }
  if (input.maxTurns !== undefined) {
    args.push('--max-turns', String(input.maxTurns));
  }
  if (input.addDirs?.length) {
    for (const dir of input.addDirs) {
      if (dir) {
        args.push('--add-dir', dir);
      }
    }
  }
  if (input.noSessionPersistence) {
    args.push('--no-session-persistence');
  }

  const extraPrompt = input.appendSystemPrompt?.trim();
  const combinedAppend = extraPrompt
    ? `${HEADLESS_SYSTEM_APPEND}\n\n${extraPrompt}`
    : HEADLESS_SYSTEM_APPEND;
  args.push('--append-system-prompt', combinedAppend);

  return args;
}
