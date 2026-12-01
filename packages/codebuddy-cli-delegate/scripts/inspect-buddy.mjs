// src/core/codebuddy-cli.ts
import { spawn } from "node:child_process";
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";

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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var MAX_INFO_FILE_BYTES = 2 * 1024 * 1024;
var MAX_HISTORY_READ_BYTES = 2 * 1024 * 1024;
var MEDIA_ONLY_TAGS = /* @__PURE__ */ new Set([
  "text-to-image",
  "image-to-image",
  "text-to-video",
  "image-to-video"
]);
function parseCreditMultiplier(creditsText) {
  if (!creditsText || typeof creditsText !== "string") return null;
  const trimmed = creditsText.trim();
  const match = trimmed.match(
    /^(?:x\s*([0-9]+(?:\.[0-9]+)?)(?:\s*credits?)?|([0-9]+(?:\.[0-9]+)?)\s*x)$/i
  );
  const rawNum = match?.[1] ?? match?.[2];
  if (!rawNum) return null;
  const parsed = Number(rawNum);
  return Number.isFinite(parsed) ? parsed : null;
}
function asRecord(val) {
  return val && typeof val === "object" && !Array.isArray(val) ? val : void 0;
}
function scanStorageForCatalog(baseDir, source) {
  const storageDir = path.join(baseDir, "local_storage");
  if (!fs.existsSync(storageDir)) {
    return { candidates: [], fileCount: 0 };
  }
  let files;
  try {
    files = fs.readdirSync(storageDir).filter((name) => name.endsWith(".info"));
  } catch {
    return { candidates: [], fileCount: 0 };
  }
  const candidates = [];
  for (const name of files) {
    const fullPath = path.join(storageDir, name);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size > MAX_INFO_FILE_BYTES || stat.size < 20) continue;
      const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
      const item = asRecord(Array.isArray(parsed) ? parsed[0] : parsed);
      const data = asRecord(item?.data);
      if (!data || !Array.isArray(data.models)) continue;
      const tsMs = typeof item?.ts === "number" && Number.isFinite(item.ts) ? item.ts : stat.mtimeMs;
      candidates.push({ source, tsMs, data });
    } catch {
    }
  }
  return { candidates, fileCount: files.length };
}
function isPromotionActive(schedule, nowMs) {
  if (!schedule) return true;
  const from = typeof schedule.validFrom === "string" ? Date.parse(schedule.validFrom) : NaN;
  const until = typeof schedule.validUntil === "string" ? Date.parse(schedule.validUntil) : NaN;
  if (Number.isFinite(from) && nowMs < from) return false;
  if (Number.isFinite(until) && nowMs > until) return false;
  return true;
}
function formatMultiplierLabel(val) {
  if (val === 0) return "0x \u514D\u8D39";
  return `${val.toFixed(2)}x`;
}
function readDynamicModelCatalog(cliHelpModels = [], options) {
  const codebuddyDir = options?.codebuddyDir ?? path.join(os.homedir(), ".codebuddy");
  const workbuddyDir = options?.workbuddyDir ?? path.join(os.homedir(), ".workbuddy");
  const nowMs = options?.nowMs ?? Date.now();
  const cbScan = scanStorageForCatalog(codebuddyDir, "codebuddy-cache");
  const wbScan = scanStorageForCatalog(workbuddyDir, "workbuddy-cache");
  const totalFileCount = cbScan.fileCount + wbScan.fileCount;
  const allCandidates = [...cbScan.candidates, ...wbScan.candidates].sort(
    (a, b) => b.tsMs - a.tsMs
  );
  if (allCandidates.length === 0) {
    const fallbackModels = [...new Set(cliHelpModels)].map((id) => ({
      id,
      name: id,
      cliSupported: true,
      baseMultiplier: id.endsWith("-free") ? 0 : null,
      effectiveMultiplier: id.endsWith("-free") ? 0 : null,
      effectiveCreditsLabel: id.endsWith("-free") ? "0x \u514D\u8D39" : "\u5B9E\u65F6\u500D\u7387\u672A\u77E5"
    }));
    return {
      source: "cli-help-fallback",
      syncedAt: null,
      cacheFileCount: totalFileCount,
      models: fallbackModels,
      activePromotions: []
    };
  }
  const best = allCandidates[0];
  const cliSet = new Set(cliHelpModels);
  if (Array.isArray(best.data.agents)) {
    for (const agentRaw of best.data.agents) {
      const agent = asRecord(agentRaw);
      if (agent?.name === "cli" && Array.isArray(agent.models)) {
        for (const mId of agent.models) {
          if (typeof mId === "string" && mId.trim()) {
            cliSet.add(mId.trim());
          }
        }
      }
    }
  }
  const promoByModel = /* @__PURE__ */ new Map();
  const activePromotions = [];
  if (Array.isArray(best.data.modelPromotions)) {
    for (const promoRaw of best.data.modelPromotions) {
      const promo = asRecord(promoRaw);
      if (!promo || promo.enabled === false) continue;
      const schedule = asRecord(promo.schedule);
      const active = isPromotionActive(schedule, nowMs);
      const badge = asRecord(promo.badge);
      const discount = asRecord(promo.discount);
      const hover = asRecord(promo.hover);
      const modelIds = Array.isArray(promo.modelIds) ? promo.modelIds.filter((x) => typeof x === "string") : [];
      const info = {
        id: typeof promo.id === "string" ? promo.id : "promo",
        label: typeof badge?.label === "string" ? badge.label : "\u4F18\u60E0\u6D3B\u52A8",
        ...typeof badge?.color === "string" ? { color: badge.color } : {},
        ...typeof discount?.discountedCredits === "string" ? { discountedCredits: discount.discountedCredits } : {},
        ...typeof discount?.factor === "number" ? { factor: discount.factor } : {},
        ...typeof schedule?.validFrom === "string" ? { validFrom: schedule.validFrom } : {},
        ...typeof schedule?.validUntil === "string" ? { validUntil: schedule.validUntil } : {},
        active,
        ...typeof hover?.textZh === "string" ? { textZh: hover.textZh } : {}
      };
      if (active) activePromotions.push(info);
      for (const mId of modelIds) {
        if (active || !promoByModel.has(mId)) {
          promoByModel.set(mId, info);
        }
      }
    }
  }
  const seenIds = /* @__PURE__ */ new Set();
  const models = [];
  for (const modelRaw of best.data.models) {
    const m = asRecord(modelRaw);
    if (!m || typeof m.id !== "string" || !m.id.trim()) continue;
    const id = m.id.trim();
    if (seenIds.has(id)) continue;
    const tags = Array.isArray(m.tags) ? m.tags.filter((t) => typeof t === "string") : [];
    const cliSupported = cliSet.has(id);
    if (!cliSupported && tags.some((t) => MEDIA_ONLY_TAGS.has(t))) {
      continue;
    }
    seenIds.add(id);
    const creditsText = typeof m.credits === "string" ? m.credits : void 0;
    const baseMultiplier = parseCreditMultiplier(creditsText);
    const promo = promoByModel.get(id);
    let effectiveMultiplier = baseMultiplier;
    let effectiveCreditsLabel = baseMultiplier !== null ? formatMultiplierLabel(baseMultiplier) : "\u5B9E\u65F6\u500D\u7387\u672A\u77E5";
    if (promo?.active) {
      if (promo.factor === 0 || promo.discountedCredits === "0x") {
        effectiveMultiplier = 0;
        effectiveCreditsLabel = `0x ${promo.label}`;
      } else if (promo.discountedCredits) {
        const promoMult = parseCreditMultiplier(promo.discountedCredits);
        if (promoMult !== null) effectiveMultiplier = promoMult;
        effectiveCreditsLabel = `${promo.discountedCredits} ${promo.label}`;
      }
    }
    models.push({
      id,
      name: typeof m.name === "string" && m.name.trim() ? m.name.trim() : id,
      ...typeof m.vendor === "string" ? { vendor: m.vendor } : {},
      cliSupported,
      ...creditsText ? { creditsText } : {},
      baseMultiplier,
      effectiveMultiplier,
      effectiveCreditsLabel,
      ...promo ? { promotion: promo } : {},
      ...typeof m.maxInputTokens === "number" ? { maxInputTokens: m.maxInputTokens } : {},
      ...typeof m.maxOutputTokens === "number" ? { maxOutputTokens: m.maxOutputTokens } : {},
      ...typeof m.supportsImages === "boolean" ? { supportsImages: m.supportsImages } : {},
      ...typeof m.supportsToolCall === "boolean" ? { supportsToolCall: m.supportsToolCall } : {}
    });
  }
  for (const helpId of cliSet) {
    if (seenIds.has(helpId)) continue;
    seenIds.add(helpId);
    models.push({
      id: helpId,
      name: helpId,
      cliSupported: true,
      baseMultiplier: helpId.endsWith("-free") ? 0 : null,
      effectiveMultiplier: helpId.endsWith("-free") ? 0 : null,
      effectiveCreditsLabel: helpId.endsWith("-free") ? "0x \u514D\u8D39" : "\u5B9E\u65F6\u500D\u7387\u672A\u77E5"
    });
  }
  models.sort((a, b) => {
    if (a.cliSupported !== b.cliSupported) return a.cliSupported ? -1 : 1;
    const aMult = a.effectiveMultiplier ?? Number.POSITIVE_INFINITY;
    const bMult = b.effectiveMultiplier ?? Number.POSITIVE_INFINITY;
    if (aMult !== bMult) return aMult - bMult;
    return a.id.localeCompare(b.id);
  });
  return {
    source: best.source,
    syncedAt: new Date(best.tsMs).toISOString(),
    cacheFileCount: totalFileCount,
    models,
    activePromotions
  };
}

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
function asRecord2(value) {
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
    const meta = asRecord2(event._meta);
    if (!meta) return;
    if (typeof meta["codebuddy.ai/contextUsed"] === "number") {
      this.contextUsed = meta["codebuddy.ai/contextUsed"];
    }
    const turnUsage = asRecord2(meta["codebuddy.ai/turnUsage"]);
    const total = asRecord2(turnUsage?.total);
    if (!total) return;
    if (typeof total.credits === "number" || total.credits === null) {
      this.credits = total.credits;
    }
    if (typeof total.creditStatus === "string") {
      this.creditStatus = total.creditStatus;
    }
    const totalUsage = asRecord2(total.usage);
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
    const event = asRecord2(parsed);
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
      const message = asRecord2(event.message);
      if (typeof message?.model === "string" && !this.model) {
        this.model = message.model;
      }
      const content = Array.isArray(message?.content) ? message.content : [];
      const textParts = [];
      const timestamp = typeof event.__timestamp === "string" ? event.__timestamp : (/* @__PURE__ */ new Date()).toISOString();
      for (const blockRaw of content) {
        const block = asRecord2(blockRaw);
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
      const resultUsage = asRecord2(event.usage);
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
    return fs2.statSync(filePath).isFile();
  } catch {
    return false;
  }
}
function isExecutablePosix(filePath) {
  try {
    if (!fs2.statSync(filePath).isFile()) return false;
    fs2.accessSync(filePath, fs2.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
function unwrapWindowsCmd(cmdPath) {
  const dir = path2.dirname(cmdPath);
  const pkgBase = path2.join(dir, "node_modules", "@tencent-ai", "codebuddy-code");
  const candidates = [
    path2.join(pkgBase, "bin", "codebuddy"),
    path2.join(pkgBase, "bin", "codebuddy.js"),
    path2.join(pkgBase, "dist", "cli.js"),
    path2.join(pkgBase, "cli.js")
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
    const content = fs2.readFileSync(cmdPath, "utf8");
    const match = content.match(/%dp0%[\\/]([^\s"']+\bcodebuddy(?:\.[cm]?js)?)/i);
    if (match?.[1]) {
      const candidate = path2.resolve(dir, match[1].replace(/[\\/]+/g, path2.sep));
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
  const dirs = rawPath.split(path2.delimiter).map((entry) => entry.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
  if (process.platform === "win32" && process.env.APPDATA) {
    dirs.push(path2.join(process.env.APPDATA, "npm"));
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
      const exePath = path2.join(dir, "codebuddy.exe");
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
      const cmdPath = path2.join(dir, "codebuddy.cmd");
      if (isFile(cmdPath)) {
        return unwrapWindowsCmd(cmdPath);
      }
    }
    return null;
  }
  for (const dir of dirs) {
    const binPath = path2.join(dir, "codebuddy");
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
function parseModelsFromHelp(helpText) {
  const match = helpText.match(/Currently supported:\s*\(([^)]+)\)/i);
  if (!match?.[1]) return [];
  const models = match[1].split(",").map((item) => item.trim()).filter(Boolean);
  return [...new Set(models)];
}
function runExecCapture(resolved, args, options) {
  assertArgsSafeForExecutable(resolved, args);
  const timeoutMs = options?.timeoutMs ?? 1e4;
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    const child = spawn(resolved.command, [...resolved.prefixArgs, ...args], {
      ...options?.cwd ? { cwd: options.cwd } : {},
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: buildSafeChildEnv()
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    const finish = (code, error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut, error });
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.stdin.on("error", () => {
    });
    child.once("error", (err) => {
      finish(null, err.message);
    });
    child.once("close", (code) => {
      finish(code);
    });
    if (options?.stdinText !== void 0) {
      child.stdin.write(options.stdinText, "utf8");
    }
    child.stdin.end();
  });
}
function detectLocalLoginFiles() {
  const codebuddyDir = path2.join(os2.homedir(), ".codebuddy");
  return isFile(path2.join(codebuddyDir, "user-state.json")) || isFile(path2.join(codebuddyDir, "settings.json"));
}
async function checkCodebuddyHealth(options) {
  const executable = resolveCodebuddyExecutable();
  if (!executable) {
    const catalog2 = readDynamicModelCatalog([]);
    return {
      ready: false,
      installed: false,
      loginDetected: false,
      availableModels: [],
      catalogSyncedAt: catalog2.syncedAt,
      ...options?.defaultModel ? { defaultModel: options.defaultModel } : {},
      ...options?.dashboardUri ? { dashboardUri: options.dashboardUri } : {},
      setupGuide: SETUP_GUIDE
    };
  }
  const timeoutMs = options?.timeoutMs ?? 1e4;
  const [versionRes, helpRes] = await Promise.all([
    runExecCapture(executable, ["--version"], { timeoutMs }),
    runExecCapture(executable, ["--help"], { timeoutMs })
  ]);
  const version = versionRes.code === 0 ? versionRes.stdout.trim().split(/\r?\n/)[0] : void 0;
  const availableModels = helpRes.code === 0 ? parseModelsFromHelp(helpRes.stdout) : [];
  const loginDetected = detectLocalLoginFiles();
  const catalog = readDynamicModelCatalog(availableModels);
  const modelsWithMultipliers = catalog.models.filter((m) => m.cliSupported).map((m) => ({
    id: m.id,
    name: m.name,
    cliSupported: m.cliSupported,
    effectiveCreditsLabel: m.effectiveCreditsLabel,
    effectiveMultiplier: m.effectiveMultiplier,
    ...m.promotion?.active ? { activePromoLabel: m.promotion.label } : {}
  }));
  let authProbe;
  if (options?.probeAuth) {
    const start = Date.now();
    const probeRes = await runExecCapture(
      executable,
      [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        "hy4flash-free",
        "--tools",
        "",
        "--permission-mode",
        "dontAsk",
        "--no-session-persistence"
      ],
      {
        stdinText: "Reply with OK",
        timeoutMs: Math.max(timeoutMs, 2e4)
      }
    );
    const parser = new CodebuddyStreamParser();
    parser.feed(probeRes.stdout);
    parser.flush();
    const snap = parser.getSnapshot();
    const ok = probeRes.code === 0 && !probeRes.timedOut && !snap.finalResult?.isError;
    authProbe = {
      ok,
      durationMs: Date.now() - start,
      ...ok ? {} : {
        error: probeRes.error || snap.finalResult?.resultText || probeRes.stderr.trim() || `Probe exited with code ${probeRes.code}`
      }
    };
  }
  const ready = Boolean(version) && (options?.probeAuth ? Boolean(authProbe?.ok) : loginDetected);
  return {
    ready,
    installed: true,
    loginDetected,
    executable,
    version,
    availableModels,
    catalogSyncedAt: catalog.syncedAt,
    ...options?.defaultModel ? { defaultModel: options.defaultModel } : {},
    ...options?.dashboardUri ? { dashboardUri: options.dashboardUri } : {},
    modelsWithMultipliers,
    ...authProbe ? { authProbe } : {},
    ...ready ? {} : {
      setupGuide: "codebuddy CLI detected, but login state was not found or probe failed. Run `codebuddy` in your terminal to sign in and retry."
    }
  };
}

// src/core/cli-entrypoints/inspect-buddy.ts
function printHelp() {
  const help = [
    "Usage: node <skill-dir>/scripts/inspect-buddy.mjs [options]",
    "",
    "Inspects local CodeBuddy CLI installation, login state, and live model multipliers.",
    "Performs zero autonomous outbound update/telemetry HTTP requests.",
    "",
    "Options:",
    "  --probe-auth   Run a 0-credit live connectivity probe using hy4flash-free",
    "  --only-free    Filter output models list to effectiveMultiplier === 0",
    "  --help, -h     Show this help message"
  ].join("\n");
  process.stdout.write(`${help}
`);
}
async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    return;
  }
  const probeAuth = argv.includes("--probe-auth");
  const onlyFree = argv.includes("--only-free");
  const health = await checkCodebuddyHealth({ probeAuth });
  const catalog = readDynamicModelCatalog(health.availableModels);
  const filteredModels = onlyFree ? catalog.models.filter((m) => m.effectiveMultiplier === 0) : catalog.models;
  const recommendedFreeModels = catalog.models.filter((m) => m.cliSupported && m.effectiveMultiplier === 0).map((m) => ({
    id: m.id,
    name: m.name,
    label: m.effectiveCreditsLabel
  }));
  const payload = {
    ready: health.ready,
    installed: health.installed,
    loginDetected: health.loginDetected,
    ...health.version ? { version: health.version } : {},
    ...health.executable ? { executableKind: health.executable.kind, executablePath: health.executable.displayPath } : {},
    catalogSource: catalog.source,
    catalogSyncedAt: catalog.syncedAt,
    recommendedFreeModels,
    activePromotions: catalog.activePromotions,
    models: filteredModels.map((m) => ({
      id: m.id,
      name: m.name,
      cliSupported: m.cliSupported,
      effectiveCreditsLabel: m.effectiveCreditsLabel,
      effectiveMultiplier: m.effectiveMultiplier,
      ...m.maxInputTokens ? { maxInputTokens: m.maxInputTokens } : {},
      ...m.maxOutputTokens ? { maxOutputTokens: m.maxOutputTokens } : {},
      ...m.promotion?.active ? { activePromoLabel: m.promotion.label } : {}
    })),
    ...health.authProbe ? { authProbe: health.authProbe } : {},
    ...health.setupGuide ? { setupGuide: health.setupGuide } : {}
  };
  process.stdout.write(`${JSON.stringify(payload, null, 2)}
`);
  if (!health.ready) {
    process.exitCode = 2;
  }
}
main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stdout.write(`${JSON.stringify({ ready: false, error: message }, null, 2)}
`);
  process.exit(1);
});
