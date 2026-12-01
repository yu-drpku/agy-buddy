export interface ActivityEntry {
  tool: string;
  summary: string;
  timestamp: string;
}

export interface FinalResultInfo {
  subtype?: string;
  isError: boolean;
  resultText: string;
  durationMs?: number;
  numTurns?: number;
  permissionDenials?: unknown[];
  totalCostUsd?: number;
}

export interface StreamSnapshot {
  sessionId?: string;
  model?: string;
  permissionMode?: string;
  latestAssistantText: string;
  recentActivities: ActivityEntry[];
  usage?: Record<string, unknown>;
  credits?: number | null;
  creditStatus?: string;
  contextUsed?: number;
  finalResult?: FinalResultInfo;
  nonJsonStdout: string;
}

const MAX_ACTIVITIES = 30;
const MAX_NON_JSON_BYTES = 8192;
const MAX_SUMMARY_CHARS = 120;
const MAX_ASSISTANT_PREVIEW_CHARS = 512 * 1024;

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

function summarizeToolInput(input: unknown): string {
  if (input === null || input === undefined) return '';
  if (typeof input === 'string') return truncate(input.replace(/\s+/g, ' ').trim(), MAX_SUMMARY_CHARS);
  if (typeof input !== 'object') return truncate(String(input), MAX_SUMMARY_CHARS);

  const record = input as Record<string, unknown>;
  const priorityKeys = [
    'file_path',
    'path',
    'pattern',
    'query',
    'command',
    'url',
    'description',
    'prompt',
  ];
  for (const key of priorityKeys) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) {
      return truncate(`${key}: ${val.replace(/\s+/g, ' ').trim()}`, MAX_SUMMARY_CHARS);
    }
  }

  try {
    return truncate(JSON.stringify(record), MAX_SUMMARY_CHARS);
  } catch {
    return '[unserializable input]';
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Incremental NDJSON parser for `codebuddy -p --output-format stream-json --verbose`.
 */
export class CodebuddyStreamParser {
  private buffer = '';
  private sessionId?: string;
  private model?: string;
  private permissionMode?: string;
  private latestAssistantText = '';
  private recentActivities: ActivityEntry[] = [];
  private usage?: Record<string, unknown>;
  private credits?: number | null;
  private creditStatus?: string;
  private contextUsed?: number;
  private finalResult?: FinalResultInfo;
  private nonJsonStdout = '';

  feed(chunk: string | Buffer): void {
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    this.buffer += text;

    let newlineIndex = this.buffer.indexOf('\n');
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newlineIndex + 1);
      this.processLine(line);
      newlineIndex = this.buffer.indexOf('\n');
    }
  }

  flush(): void {
    if (this.buffer.length > 0) {
      const trailing = this.buffer.replace(/\r$/, '');
      this.buffer = '';
      this.processLine(trailing);
    }
  }

  getSnapshot(): StreamSnapshot {
    return {
      sessionId: this.sessionId,
      model: this.model,
      permissionMode: this.permissionMode,
      latestAssistantText: this.latestAssistantText,
      recentActivities: [...this.recentActivities],
      usage: this.usage ? { ...this.usage } : undefined,
      credits: this.credits,
      creditStatus: this.creditStatus,
      contextUsed: this.contextUsed,
      finalResult: this.finalResult ? { ...this.finalResult } : undefined,
      nonJsonStdout: this.nonJsonStdout,
    };
  }

  private appendNonJson(line: string): void {
    const entry = this.nonJsonStdout ? `\n${line}` : line;
    const combined = this.nonJsonStdout + entry;
    this.nonJsonStdout =
      combined.length > MAX_NON_JSON_BYTES
        ? combined.slice(combined.length - MAX_NON_JSON_BYTES)
        : combined;
  }

  private pushActivity(entry: ActivityEntry): void {
    this.recentActivities.push(entry);
    if (this.recentActivities.length > MAX_ACTIVITIES) {
      this.recentActivities.shift();
    }
  }

  private extractMetaUsage(event: Record<string, unknown>): void {
    const meta = asRecord(event._meta);
    if (!meta) return;

    if (typeof meta['codebuddy.ai/contextUsed'] === 'number') {
      this.contextUsed = meta['codebuddy.ai/contextUsed'];
    }

    const turnUsage = asRecord(meta['codebuddy.ai/turnUsage']);
    const total = asRecord(turnUsage?.total);
    if (!total) return;

    if (typeof total.credits === 'number' || total.credits === null) {
      this.credits = total.credits;
    }
    if (typeof total.creditStatus === 'string') {
      this.creditStatus = total.creditStatus;
    }
    const totalUsage = asRecord(total.usage);
    if (totalUsage) {
      this.usage = totalUsage;
    }
  }

  private processLine(rawLine: string): void {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      this.appendNonJson(rawLine);
      return;
    }

    const event = asRecord(parsed);
    if (!event) {
      this.appendNonJson(rawLine);
      return;
    }

    if (typeof event.session_id === 'string' && event.session_id) {
      this.sessionId = event.session_id;
    }

    const type = event.type;
    const subtype = event.subtype;

    if (type === 'system' && subtype === 'init') {
      if (typeof event.model === 'string') this.model = event.model;
      if (typeof event.permissionMode === 'string') this.permissionMode = event.permissionMode;
      return;
    }

    if (type === 'system' && subtype === 'usage_update') {
      this.extractMetaUsage(event);
      return;
    }

    if (type === 'assistant') {
      const message = asRecord(event.message);
      if (typeof message?.model === 'string' && !this.model) {
        this.model = message.model;
      }
      const content = Array.isArray(message?.content) ? message.content : [];
      const textParts: string[] = [];
      const timestamp =
        typeof event.__timestamp === 'string' ? event.__timestamp : new Date().toISOString();

      for (const blockRaw of content) {
        const block = asRecord(blockRaw);
        if (!block) continue;

        if (block.type === 'text' && typeof block.text === 'string') {
          textParts.push(block.text);
        } else if (block.type === 'tool_use' && typeof block.name === 'string') {
          this.pushActivity({
            tool: block.name,
            summary: summarizeToolInput(block.input),
            timestamp,
          });
        }
      }

      if (textParts.length > 0) {
        const joined = textParts.join('\n');
        this.latestAssistantText =
          joined.length > MAX_ASSISTANT_PREVIEW_CHARS
            ? joined.slice(0, MAX_ASSISTANT_PREVIEW_CHARS)
            : joined;
      }
      return;
    }

    if (type === 'result') {
      this.extractMetaUsage(event);
      const resultUsage = asRecord(event.usage);
      if (resultUsage && !this.usage) {
        this.usage = resultUsage;
      }

      this.finalResult = {
        subtype: typeof subtype === 'string' ? subtype : undefined,
        isError: Boolean(event.is_error),
        resultText: typeof event.result === 'string' ? event.result : '',
        durationMs: typeof event.duration_ms === 'number' ? event.duration_ms : undefined,
        numTurns: typeof event.num_turns === 'number' ? event.num_turns : undefined,
        permissionDenials: Array.isArray(event.permission_denials)
          ? event.permission_denials
          : undefined,
        totalCostUsd: typeof event.total_cost_usd === 'number' ? event.total_cost_usd : undefined,
      };
    }
  }
}
