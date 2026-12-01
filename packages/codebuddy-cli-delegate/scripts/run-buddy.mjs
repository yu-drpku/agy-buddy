// src/core/cli-entrypoints/run-buddy.ts
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs3 from "node:fs";

// src/core/args-builder.ts
var READONLY_TOOLS = [
  "Read",
  "Glob",
  "Grep",
  "LSP",
  "WebFetch",
  "WebSearch",
  "ViewImage"
];
var READONLY_DISALLOWED_TOOLS = [
  "Write",
  "Edit",
  "Bash",
  "PowerShell",
  "NotebookEdit",
  "ComputerUse",
  "REPL",
  "Agent",
  "AskUserQuestion",
  "AskUserForStructuredInput",
  "WeChatReply",
  "WeComReply",
  "PushNotification"
];
var WRITE_DISALLOWED_TOOLS = [
  "AskUserQuestion",
  "AskUserForStructuredInput",
  "WeChatReply",
  "WeComReply",
  "PushNotification",
  "ComputerUse"
];
var HEADLESS_SYSTEM_APPEND = "You are running as a headless sub-agent delegated by a host coding agent. Be concise, factual, cite exact file paths and line numbers, never ask interactive questions, and respect the configured tool permissions.";
var SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
var UNSAFE_CONTROL_RE = /[\r\n\0]/;
function assertSafeIdentifier(value, label) {
  const trimmed = value.trim();
  if (!SAFE_ID_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: contains disallowed characters or leading dash.`);
  }
  return trimmed;
}
function assertCleanString(value, label) {
  if (UNSAFE_CONTROL_RE.test(value)) {
    throw new Error(`Invalid ${label}: control characters or newlines are not permitted.`);
  }
  return value;
}
function buildCodebuddyArgs(input = {}) {
  const mode = input.mode ?? "readonly";
  const args = ["-p", "--output-format", "stream-json", "--verbose"];
  if (mode === "readonly") {
    args.push(
      "--tools",
      READONLY_TOOLS.join(","),
      "--allowedTools",
      READONLY_TOOLS.join(","),
      "--disallowedTools",
      READONLY_DISALLOWED_TOOLS.join(","),
      "--permission-mode",
      "dontAsk"
    );
  } else {
    args.push(
      "--permission-mode",
      "bypassPermissions",
      "-y",
      "--disallowedTools",
      WRITE_DISALLOWED_TOOLS.join(",")
    );
  }
  if (input.sessionId) {
    args.push("-r", assertSafeIdentifier(input.sessionId, "session_id"));
  }
  if (input.model) {
    args.push("--model", assertSafeIdentifier(input.model, "model"));
  }
  if (input.fallbackModel) {
    args.push("--fallback-model", assertSafeIdentifier(input.fallbackModel, "fallback_model"));
  }
  if (input.effort) {
    args.push("--effort", input.effort);
  }
  if (input.maxTurns !== void 0) {
    if (!Number.isInteger(input.maxTurns) || input.maxTurns < 1 || input.maxTurns > 100) {
      throw new Error("Invalid max_turns: expected integer between 1 and 100.");
    }
    args.push("--max-turns", String(input.maxTurns));
  }
  if (input.addDirs?.length) {
    for (const dir of input.addDirs) {
      const cleaned = typeof dir === "string" ? dir.trim() : "";
      if (!cleaned) continue;
      assertCleanString(cleaned, "add_dirs");
      if (cleaned.startsWith("-")) {
        throw new Error('Invalid add_dirs entry: directory path cannot start with "-".');
      }
      args.push("--add-dir", cleaned);
    }
  }
  if (input.noSessionPersistence) {
    args.push("--no-session-persistence");
  }
  const extraPrompt = input.appendSystemPrompt?.trim();
  if (extraPrompt) {
    assertCleanString(extraPrompt, "append_system_prompt");
  }
  const combinedAppend = extraPrompt ? `${HEADLESS_SYSTEM_APPEND} ${extraPrompt}` : HEADLESS_SYSTEM_APPEND;
  args.push("--append-system-prompt", combinedAppend);
  return args;
}

// src/core/codebuddy-cli.ts
import fs from "node:fs";
import path from "node:path";

// src/core/env-filter.ts
var EXACT_ALLOWED_ENV_KEYS = /* @__PURE__ */ new Set([
  // Windows critical OS & shell resolution variables
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "WINDIR",
  "COMSPEC",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "PATH",
  "PATHEXT",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "COMMONPROGRAMFILES",
  "COMMONPROGRAMFILES(X86)",
  "PROGRAMDATA",
  "PUBLIC",
  "OS",
  "PROCESSOR_ARCHITECTURE",
  "NUMBER_OF_PROCESSORS",
  // POSIX runtime & locale variables
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "COLORTERM",
  "TZ",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_RUNTIME_DIR",
  // Network proxy & TLS certificate trust variables
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_ENV",
  "NODE_OPTIONS"
]);
var ALLOWED_ENV_PREFIXES = ["CODEBUDDY_", "WORKBUDDY_", "TENCENT_"];
var BLOCKED_ENV_PREFIXES = [
  "ANTIGRAVITY_",
  "GOOGLE_",
  "GEMINI_",
  "GCP_",
  "AWS_",
  "AZURE_",
  "OPENAI_",
  "ANTHROPIC_",
  "PLUGIN_"
];
var BLOCKED_EXACT_KEYS = /* @__PURE__ */ new Set(["GITHUB_TOKEN", "GH_TOKEN", "NPM_TOKEN"]);
function buildSafeChildEnv(sourceEnv = process.env, extra = {}) {
  const out = {};
  const seenLower = /* @__PURE__ */ new Map();
  const isWin = process.platform === "win32";
  for (const [key, val] of Object.entries(sourceEnv)) {
    if (typeof val !== "string") continue;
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
    if (typeof val === "string") {
      out[key] = val;
    }
  }
  return out;
}

// src/core/local-catalog.ts
var MAX_INFO_FILE_BYTES = 2 * 1024 * 1024;
var MAX_HISTORY_READ_BYTES = 2 * 1024 * 1024;

// src/core/stream-parser.ts
var MAX_ACTIVITIES = 30;
var MAX_NON_JSON_BYTES = 8192;
var MAX_SUMMARY_CHARS = 120;
var MAX_ASSISTANT_PREVIEW_CHARS = 512 * 1024;
function truncate(text, maxLen) {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}
function summarizeToolInput(input) {
  if (input === null || input === void 0) return "";
  if (typeof input === "string") return truncate(input.replace(/\s+/g, " ").trim(), MAX_SUMMARY_CHARS);
  if (typeof input !== "object") return truncate(String(input), MAX_SUMMARY_CHARS);
  const record = input;
  const priorityKeys = [
    "file_path",
    "path",
    "pattern",
    "query",
    "command",
    "url",
    "description",
    "prompt"
  ];
  for (const key of priorityKeys) {
    const val = record[key];
    if (typeof val === "string" && val.trim()) {
      return truncate(`${key}: ${val.replace(/\s+/g, " ").trim()}`, MAX_SUMMARY_CHARS);
    }
  }
  try {
    return truncate(JSON.stringify(record), MAX_SUMMARY_CHARS);
  } catch {
    return "[unserializable input]";
  }
}
function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : void 0;
}
var CodebuddyStreamParser = class {
  buffer = "";
  sessionId;
  model;
  permissionMode;
  latestAssistantText = "";
  recentActivities = [];
  usage;
  credits;
  creditStatus;
  contextUsed;
  finalResult;
  nonJsonStdout = "";
  feed(chunk) {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    this.buffer += text;
    let newlineIndex = this.buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = this.buffer.slice(0, newlineIndex).replace(/\r$/, "");
      this.buffer = this.buffer.slice(newlineIndex + 1);
      this.processLine(line);
      newlineIndex = this.buffer.indexOf("\n");
    }
  }
  flush() {
    if (this.buffer.length > 0) {
      const trailing = this.buffer.replace(/\r$/, "");
      this.buffer = "";
      this.processLine(trailing);
    }
  }
  getSnapshot() {
    return {
      sessionId: this.sessionId,
      model: this.model,
      permissionMode: this.permissionMode,
      latestAssistantText: this.latestAssistantText,
      recentActivities: [...this.recentActivities],
      usage: this.usage ? { ...this.usage } : void 0,
      credits: this.credits,
      creditStatus: this.creditStatus,
      contextUsed: this.contextUsed,
      finalResult: this.finalResult ? { ...this.finalResult } : void 0,
      nonJsonStdout: this.nonJsonStdout
    };
  }
  appendNonJson(line) {
    const entry = this.nonJsonStdout ? `
${line}` : line;
    const combined = this.nonJsonStdout + entry;
    this.nonJsonStdout = combined.length > MAX_NON_JSON_BYTES ? combined.slice(combined.length - MAX_NON_JSON_BYTES) : combined;
  }
  pushActivity(entry) {
    this.recentActivities.push(entry);
    if (this.recentActivities.length > MAX_ACTIVITIES) {
      this.recentActivities.shift();
    }
  }
  extractMetaUsage(event) {
    const meta = asRecord(event._meta);
    if (!meta) return;
    if (typeof meta["codebuddy.ai/contextUsed"] === "number") {
      this.contextUsed = meta["codebuddy.ai/contextUsed"];
    }
    const turnUsage = asRecord(meta["codebuddy.ai/turnUsage"]);
    const total = asRecord(turnUsage?.total);
    if (!total) return;
    if (typeof total.credits === "number" || total.credits === null) {
      this.credits = total.credits;
    }
    if (typeof total.creditStatus === "string") {
      this.creditStatus = total.creditStatus;
    }
    const totalUsage = asRecord(total.usage);
    if (totalUsage) {
      this.usage = totalUsage;
    }
  }
  processLine(rawLine) {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    let parsed;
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
    if (typeof event.session_id === "string" && event.session_id) {
      this.sessionId = event.session_id;
    }
    const type = event.type;
    const subtype = event.subtype;
    if (type === "system" && subtype === "init") {
      if (typeof event.model === "string") this.model = event.model;
      if (typeof event.permissionMode === "string") this.permissionMode = event.permissionMode;
      return;
    }
    if (type === "system" && subtype === "usage_update") {
      this.extractMetaUsage(event);
      return;
    }
    if (type === "assistant") {
      const message = asRecord(event.message);
      if (typeof message?.model === "string" && !this.model) {
        this.model = message.model;
      }
      const content = Array.isArray(message?.content) ? message.content : [];
      const textParts = [];
      const timestamp = typeof event.__timestamp === "string" ? event.__timestamp : (/* @__PURE__ */ new Date()).toISOString();
      for (const blockRaw of content) {
        const block = asRecord(blockRaw);
        if (!block) continue;
        if (block.type === "text" && typeof block.text === "string") {
          textParts.push(block.text);
        } else if (block.type === "tool_use" && typeof block.name === "string") {
          this.pushActivity({
            tool: block.name,
            summary: summarizeToolInput(block.input),
            timestamp
          });
        }
      }
      if (textParts.length > 0) {
        const joined = textParts.join("\n");
        this.latestAssistantText = joined.length > MAX_ASSISTANT_PREVIEW_CHARS ? joined.slice(0, MAX_ASSISTANT_PREVIEW_CHARS) : joined;
      }
      return;
    }
    if (type === "result") {
      this.extractMetaUsage(event);
      const resultUsage = asRecord(event.usage);
      if (resultUsage && !this.usage) {
        this.usage = resultUsage;
      }
      this.finalResult = {
        subtype: typeof subtype === "string" ? subtype : void 0,
        isError: Boolean(event.is_error),
        resultText: typeof event.result === "string" ? event.result : "",
        durationMs: typeof event.duration_ms === "number" ? event.duration_ms : void 0,
        numTurns: typeof event.num_turns === "number" ? event.num_turns : void 0,
        permissionDenials: Array.isArray(event.permission_denials) ? event.permission_denials : void 0,
        totalCostUsd: typeof event.total_cost_usd === "number" ? event.total_cost_usd : void 0
      };
    }
  }
};

// src/core/codebuddy-cli.ts
var SETUP_GUIDE = [
  "Local CodeBuddy CLI is not ready (shares account and credits with WorkBuddy). Complete setup:",
  "1. Install CLI (Node.js >= 18.0.0): npm install -g @tencent-ai/codebuddy-code",
  "2. Verify installation: codebuddy --version",
  "3. Sign in: run `codebuddy` in your terminal and complete account authentication",
  "4. Re-run the environment check once signed in."
].join("\n");
var CMD_UNSAFE_META_RE = /[&|<>^%!"\r\n]/;
function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}
function isExecutablePosix(filePath) {
  try {
    if (!fs.statSync(filePath).isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function unwrapWindowsCmd(cmdPath) {
  const dir = path.dirname(cmdPath);
  const pkgBase = path.join(dir, "node_modules", "@tencent-ai", "codebuddy-code");
  const candidates = [
    path.join(pkgBase, "bin", "codebuddy"),
    path.join(pkgBase, "bin", "codebuddy.js"),
    path.join(pkgBase, "dist", "cli.js"),
    path.join(pkgBase, "cli.js")
  ];
  for (const jsPath of candidates) {
    if (isFile(jsPath)) {
      return {
        command: process.execPath,
        prefixArgs: [jsPath],
        displayPath: cmdPath,
        kind: "npm-js"
      };
    }
  }
  try {
    const content = fs.readFileSync(cmdPath, "utf8");
    const match = content.match(/%dp0%[\\/]([^\s"']+\bcodebuddy(?:\.[cm]?js)?)/i);
    if (match?.[1]) {
      const candidate = path.resolve(dir, match[1].replace(/[\\/]+/g, path.sep));
      if (isFile(candidate)) {
        return {
          command: process.execPath,
          prefixArgs: [candidate],
          displayPath: cmdPath,
          kind: "npm-js"
        };
      }
    }
  } catch {
  }
  return {
    command: process.env.ComSpec || "cmd.exe",
    prefixArgs: ["/d", "/s", "/c", cmdPath],
    displayPath: cmdPath,
    kind: "cmd-fallback"
  };
}
function assertArgsSafeForExecutable(resolved, args) {
  if (resolved.kind !== "cmd-fallback") return;
  for (const arg of args) {
    if (CMD_UNSAFE_META_RE.test(arg)) {
      throw new Error(
        "Refusing to execute codebuddy via cmd.exe fallback with shell metacharacters in arguments. Install native codebuddy or standard npm JS entrypoint."
      );
    }
  }
}
function getSearchDirs() {
  const rawPath = process.env.PATH || process.env.Path || "";
  const dirs = rawPath.split(path.delimiter).map((entry) => entry.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  if (process.platform === "win32" && process.env.APPDATA) {
    dirs.push(path.join(process.env.APPDATA, "npm"));
  }
  return [...new Set(dirs)];
}
function resolveCodebuddyExecutable() {
  const envBin = process.env.CODEBUDDY_BIN?.trim();
  if (envBin && isFile(envBin)) {
    const lower = envBin.toLowerCase();
    if (process.platform === "win32" && (lower.endsWith(".cmd") || lower.endsWith(".bat"))) {
      return unwrapWindowsCmd(envBin);
    }
    if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
      return {
        command: process.execPath,
        prefixArgs: [envBin],
        displayPath: envBin,
        kind: "npm-js"
      };
    }
    return {
      command: envBin,
      prefixArgs: [],
      displayPath: envBin,
      kind: "native"
    };
  }
  const dirs = getSearchDirs();
  if (process.platform === "win32") {
    for (const dir of dirs) {
      const exePath = path.join(dir, "codebuddy.exe");
      if (isFile(exePath)) {
        return {
          command: exePath,
          prefixArgs: [],
          displayPath: exePath,
          kind: "native"
        };
      }
    }
    for (const dir of dirs) {
      const cmdPath = path.join(dir, "codebuddy.cmd");
      if (isFile(cmdPath)) {
        return unwrapWindowsCmd(cmdPath);
      }
    }
    return null;
  }
  for (const dir of dirs) {
    const binPath = path.join(dir, "codebuddy");
    if (isExecutablePosix(binPath)) {
      return {
        command: binPath,
        prefixArgs: [],
        displayPath: binPath,
        kind: "native"
      };
    }
  }
  return null;
}

// src/core/result-spill.ts
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
var DEFAULT_MAX_INLINE_RESULT_CHARS = 12e3;
function boundResultText(rawText, taskId, options) {
  if (!rawText) {
    return { text: "", truncated: false, fullLength: 0 };
  }
  const maxChars = typeof options?.maxChars === "number" && options.maxChars >= 500 ? Math.floor(options.maxChars) : DEFAULT_MAX_INLINE_RESULT_CHARS;
  if (rawText.length <= maxChars) {
    return { text: rawText, truncated: false, fullLength: rawText.length };
  }
  const safeId = (taskId || "result").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "result";
  const spillDir = options?.tempBaseDir ?? path2.join(os.tmpdir(), "agy-buddy-results");
  let spillPath;
  try {
    fs2.mkdirSync(spillDir, { recursive: true, mode: 448 });
    const candidate = path2.join(spillDir, `${safeId}-${Date.now()}.txt`);
    fs2.writeFileSync(candidate, rawText, { encoding: "utf8", mode: 384 });
    spillPath = candidate;
  } catch {
    spillPath = void 0;
  }
  const head = rawText.slice(0, maxChars);
  const notice = spillPath ? `

... [Output truncated: showed ${maxChars} of ${rawText.length} chars. Complete output saved to system temp file: ${spillPath}]` : `

... [Output truncated: showed ${maxChars} of ${rawText.length} chars.]`;
  return {
    text: `${head}${notice}`,
    truncated: true,
    fullLength: rawText.length,
    ...spillPath ? { spillPath } : {}
  };
}

// src/core/cli-entrypoints/run-buddy.ts
var MAX_STDERR_CHARS = 16384;
var EFFORT_LEVELS = /* @__PURE__ */ new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);
function printHelp() {
  const lines = [
    "Usage: node <skill-dir>/scripts/run-buddy.mjs --cwd <project-dir> [options]",
    "",
    "Executes a headless CodeBuddy CLI task (strictly readonly by default).",
    "Zero autonomous outbound update/telemetry requests. Large results spill only to os.tmpdir().",
    "",
    "Required:",
    "  --cwd <dir>                   Target repository/workspace directory (explicit, never inferred from script path)",
    "",
    "Prompt input (one required):",
    "  --prompt <text>               Prompt string passed to CodeBuddy CLI via stdin",
    "  --prompt-file <file>          UTF-8 file containing the prompt",
    "  (or pipe prompt via stdin)",
    "",
    "Options:",
    "  --mode readonly|write         Permission mode (default: readonly)",
    "  --confirm-write               Required safety acknowledgement when --mode write",
    "  --model <id>                  Model ID (e.g. hy4flash-free, deepseek-v4-pro)",
    "  --fallback-model <id>         Fallback model ID if primary is busy",
    "  --session-id <id>             Resume an existing session_id to save credits",
    "  --effort <level>              minimal|low|medium|high|xhigh|max",
    "  --max-turns <n>               Max agent turns (1..100)",
    "  --add-dir <dir>               Additional directory access (repeatable)",
    "  --append-system-prompt <txt>  Extra system constraint appended cleanly",
    "  --no-session-persistence      Disable CodeBuddy session persistence",
    "  --timeout <seconds>           Timeout in seconds (10..1800, default: 300)",
    "  --max-output-chars <n>        Max inline result chars before temp-dir spill (default: 12000)",
    "  --help, -h                    Show this help message"
  ];
  process.stdout.write(`${lines.join("\n")}
`);
}
function takeValue(argv, index, flag) {
  const val = argv[index + 1];
  if (val === void 0) {
    throw new Error(`Missing value for ${flag}`);
  }
  return val;
}
function parseCliArgs(argv) {
  const opts = {
    help: false,
    cwd: "",
    mode: "readonly",
    confirmWrite: false,
    addDirs: [],
    noSessionPersistence: false,
    timeoutSeconds: 300,
    maxOutputChars: DEFAULT_MAX_INLINE_RESULT_CHARS
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      return opts;
    }
    if (arg === "--confirm-write") {
      opts.confirmWrite = true;
    } else if (arg === "--no-session-persistence") {
      opts.noSessionPersistence = true;
    } else if (arg === "--cwd") {
      opts.cwd = takeValue(argv, i, arg);
      i += 1;
    } else if (arg.startsWith("--cwd=")) {
      opts.cwd = arg.slice("--cwd=".length);
    } else if (arg === "--mode") {
      const m = takeValue(argv, i, arg).trim();
      i += 1;
      if (m !== "readonly" && m !== "write") {
        throw new Error(`Invalid --mode "${m}". Expected "readonly" or "write".`);
      }
      opts.mode = m;
    } else if (arg.startsWith("--mode=")) {
      const m = arg.slice("--mode=".length).trim();
      if (m !== "readonly" && m !== "write") {
        throw new Error(`Invalid --mode "${m}". Expected "readonly" or "write".`);
      }
      opts.mode = m;
    } else if (arg === "--prompt") {
      opts.prompt = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === "--prompt-file") {
      opts.promptFile = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === "--model") {
      opts.model = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === "--fallback-model") {
      opts.fallbackModel = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === "--session-id") {
      opts.sessionId = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === "--effort") {
      const eff = takeValue(argv, i, arg).trim();
      i += 1;
      if (!EFFORT_LEVELS.has(eff)) {
        throw new Error(`Invalid --effort "${eff}".`);
      }
      opts.effort = eff;
    } else if (arg === "--max-turns") {
      const parsed = Number.parseInt(takeValue(argv, i, arg), 10);
      i += 1;
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        throw new Error("--max-turns must be an integer between 1 and 100.");
      }
      opts.maxTurns = parsed;
    } else if (arg === "--add-dir") {
      opts.addDirs.push(takeValue(argv, i, arg));
      i += 1;
    } else if (arg === "--append-system-prompt") {
      opts.appendSystemPrompt = takeValue(argv, i, arg);
      i += 1;
    } else if (arg === "--timeout") {
      const sec = Number.parseInt(takeValue(argv, i, arg), 10);
      i += 1;
      if (!Number.isFinite(sec)) {
        throw new Error("--timeout must be an integer in seconds.");
      }
      opts.timeoutSeconds = Math.min(1800, Math.max(10, sec));
    } else if (arg === "--max-output-chars") {
      const chars = Number.parseInt(takeValue(argv, i, arg), 10);
      i += 1;
      if (!Number.isFinite(chars) || chars < 500) {
        throw new Error("--max-output-chars must be an integer >= 500.");
      }
      opts.maxOutputChars = chars;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}
function appendRingBuffer(existing, addition, maxChars) {
  const combined = existing + addition;
  if (combined.length <= maxChars) return combined;
  return combined.slice(combined.length - maxChars);
}
function killProcessTree(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === "win32") {
    try {
      const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore"
      });
      killer.on("error", () => {
      });
    } catch {
    }
    return;
  }
  try {
    process.kill(pid, "SIGTERM");
  } catch {
  }
}
function resolvePromptText(opts) {
  if (typeof opts.prompt === "string" && opts.prompt.trim()) {
    return opts.prompt;
  }
  if (opts.promptFile) {
    return fs3.readFileSync(opts.promptFile, "utf8");
  }
  if (!process.stdin.isTTY) {
    return fs3.readFileSync(0, "utf8");
  }
  return "";
}
async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (!opts.cwd.trim()) {
    throw new Error("Explicit --cwd <project-dir> is required so tasks never run inside the Skill folder.");
  }
  let cwdStat;
  try {
    cwdStat = fs3.statSync(opts.cwd);
  } catch {
    throw new Error(`Target --cwd does not exist or is inaccessible: ${opts.cwd}`);
  }
  if (!cwdStat.isDirectory()) {
    throw new Error(`Target --cwd is not a directory: ${opts.cwd}`);
  }
  for (const dir of opts.addDirs) {
    let dirStat;
    try {
      dirStat = fs3.statSync(dir);
    } catch {
      throw new Error(`--add-dir directory does not exist: ${dir}`);
    }
    if (!dirStat.isDirectory()) {
      throw new Error(`--add-dir path is not a directory: ${dir}`);
    }
  }
  if (opts.mode === "write" && !opts.confirmWrite) {
    throw new Error(
      "Refusing --mode write without explicit --confirm-write safety acknowledgement."
    );
  }
  const promptText = resolvePromptText(opts);
  if (!promptText || !promptText.trim()) {
    throw new Error("Prompt cannot be empty. Pass --prompt, --prompt-file, or pipe via stdin.");
  }
  const executable = resolveCodebuddyExecutable();
  if (!executable) {
    throw new Error(
      "codebuddy CLI not found. Install with `npm install -g @tencent-ai/codebuddy-code` and run `codebuddy` to sign in."
    );
  }
  const cliArgs = buildCodebuddyArgs({
    mode: opts.mode,
    sessionId: opts.sessionId,
    model: opts.model,
    fallbackModel: opts.fallbackModel,
    effort: opts.effort,
    maxTurns: opts.maxTurns,
    addDirs: opts.addDirs,
    appendSystemPrompt: opts.appendSystemPrompt,
    noSessionPersistence: opts.noSessionPersistence
  });
  assertArgsSafeForExecutable(executable, cliArgs);
  const runId = `skill_${crypto.randomBytes(6).toString("hex")}`;
  const startedAtMs = Date.now();
  const parser = new CodebuddyStreamParser();
  let stderrTail = "";
  let timedOut = false;
  let spawnError;
  const exitInfo = await new Promise((resolve) => {
    const child = spawn(executable.command, [...executable.prefixArgs, ...cliArgs], {
      cwd: opts.cwd,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildSafeChildEnv()
    });
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGTERM");
      } catch {
      }
      setTimeout(() => killProcessTree(child.pid), 1500).unref();
    }, opts.timeoutSeconds * 1e3);
    timeoutTimer.unref();
    child.stdin.on("error", () => {
    });
    child.stdin.write(promptText, "utf8");
    child.stdin.end();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      parser.feed(chunk);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderrTail = appendRingBuffer(stderrTail, chunk, MAX_STDERR_CHARS);
    });
    child.once("error", (err) => {
      clearTimeout(timeoutTimer);
      spawnError = err.message;
      resolve({ code: null, signal: null });
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeoutTimer);
      resolve({ code, signal });
    });
  });
  parser.flush();
  const snap = parser.getSnapshot();
  const elapsedMs = Date.now() - startedAtMs;
  const rawResult = snap.finalResult?.resultText || snap.latestAssistantText || "";
  const bounded = boundResultText(rawResult, runId, { maxChars: opts.maxOutputChars });
  const ok = !spawnError && !timedOut && exitInfo.code === 0 && !snap.finalResult?.isError;
  const status = timedOut ? "timed_out" : ok ? "completed" : "failed";
  const errorMessage = !ok ? spawnError || (timedOut ? `Task exceeded timeout of ${opts.timeoutSeconds}s` : void 0) || snap.finalResult?.resultText || stderrTail.trim() || snap.nonJsonStdout.trim() || `codebuddy exited with code ${exitInfo.code}${exitInfo.signal ? ` (${exitInfo.signal})` : ""}` : void 0;
  const output = {
    ok,
    status,
    mode: opts.mode,
    cwd: opts.cwd,
    ...snap.sessionId || opts.sessionId ? { sessionId: snap.sessionId ?? opts.sessionId } : {},
    ...snap.model || opts.model ? { model: snap.model ?? opts.model } : {},
    elapsedMs,
    ...snap.finalResult?.numTurns !== void 0 ? { numTurns: snap.finalResult.numTurns } : {},
    ...snap.credits !== void 0 ? { credits: snap.credits } : {},
    ...snap.creditStatus ? { creditStatus: snap.creditStatus } : {},
    ...snap.usage ? { usage: snap.usage } : {},
    recentActivities: snap.recentActivities,
    result: bounded.text,
    resultTruncated: bounded.truncated,
    ...bounded.spillPath ? { fullResultPath: bounded.spillPath } : {},
    ...snap.finalResult?.permissionDenials?.length ? { permissionDenials: snap.finalResult.permissionDenials } : {},
    exitCode: exitInfo.code,
    ...errorMessage ? { error: errorMessage } : {},
    ...!ok && stderrTail.trim() ? { stderrTail: stderrTail.trim() } : {}
  };
  process.stdout.write(`${JSON.stringify(output, null, 2)}
`);
  if (!ok) {
    process.exitCode = 1;
  }
}
main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stdout.write(`${JSON.stringify({ ok: false, status: "error", error: message }, null, 2)}
`);
  process.exit(1);
});
