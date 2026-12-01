import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);

// src/antigravity/sidecar-server.ts
import crypto, { timingSafeEqual } from "node:crypto";
import fs4 from "node:fs";
import http from "node:http";
import path4 from "node:path";
import { fileURLToPath } from "node:url";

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
function encodeProjectDirName(projectPath) {
  const normalized = projectPath.trim().replace(/[\\/]+$/, "");
  const driveNormalized = normalized.replace(/^([A-Za-z]):/, (_, d) => d.toLowerCase());
  return driveNormalized.replace(/[\\/]+/g, "-");
}
function truncatePreview(text, maxLen = 80) {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 3)}...`;
}
function readBoundedTailLines(filePath, maxBytes) {
  const st = fs.statSync(filePath);
  if (!st.isFile() || st.size === 0) return [];
  if (st.size <= maxBytes) {
    return fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  }
  const fd = fs.openSync(filePath, "r");
  try {
    const startOffset = st.size - maxBytes;
    const buf = Buffer.allocUnsafe(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, startOffset);
    const text = buf.subarray(0, bytesRead).toString("utf8");
    const firstNewline = text.indexOf("\n");
    const trimmedText = firstNewline >= 0 ? text.slice(firstNewline + 1) : text;
    return trimmedText.split(/\r?\n/);
  } finally {
    fs.closeSync(fd);
  }
}
function readLocalCodebuddyProjects(options) {
  const codebuddyDir = options?.codebuddyDir ?? path.join(os.homedir(), ".codebuddy");
  const historyPath = path.join(codebuddyDir, "history.jsonl");
  const projectsRoot = path.join(codebuddyDir, "projects");
  const historyByEncoded = /* @__PURE__ */ new Map();
  if (fs.existsSync(historyPath)) {
    try {
      const lines = readBoundedTailLines(historyPath, MAX_HISTORY_READ_BYTES);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const item = JSON.parse(trimmed);
          if (typeof item.project !== "string" || !item.project.trim()) continue;
          const projectPath = item.project.trim();
          const encoded = encodeProjectDirName(projectPath);
          const ts = typeof item.timestamp === "number" ? item.timestamp : 0;
          const prev = historyByEncoded.get(encoded);
          if (!prev) {
            historyByEncoded.set(encoded, {
              path: projectPath,
              count: 1,
              lastTs: ts,
              ...typeof item.display === "string" && item.display.trim() ? { lastPrompt: truncatePreview(item.display) } : {}
            });
          } else {
            prev.count += 1;
            if (ts >= prev.lastTs) {
              prev.lastTs = ts;
              prev.path = projectPath;
              if (typeof item.display === "string" && item.display.trim()) {
                prev.lastPrompt = truncatePreview(item.display);
              }
            }
          }
        } catch {
        }
      }
    } catch {
    }
  }
  const projects = [];
  const recentSessions = [];
  const seenEncoded = /* @__PURE__ */ new Set();
  if (fs.existsSync(projectsRoot)) {
    try {
      const entries = fs.readdirSync(projectsRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dirName = entry.name;
        const dirPath = path.join(projectsRoot, dirName);
        const hist = historyByEncoded.get(dirName);
        seenEncoded.add(dirName);
        let sessionFiles = [];
        let latestMtime = hist?.lastTs ?? 0;
        try {
          sessionFiles = fs.readdirSync(dirPath).filter((f) => f.endsWith(".jsonl"));
          for (const fileName of sessionFiles) {
            const fullFile = path.join(dirPath, fileName);
            try {
              const st = fs.statSync(fullFile);
              if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
              recentSessions.push({
                sessionId: fileName.replace(/\.jsonl$/, ""),
                projectPath: hist?.path ?? dirName,
                fileName,
                sizeBytes: st.size,
                updatedAt: new Date(st.mtimeMs).toISOString()
              });
            } catch {
            }
          }
        } catch {
        }
        const resolvedPath = hist?.path ?? dirName;
        const exists = hist?.path ? fs.existsSync(hist.path) : false;
        projects.push({
          path: resolvedPath,
          dirName,
          exists,
          sessionCount: sessionFiles.length,
          historyCount: hist?.count ?? 0,
          lastActiveAt: latestMtime > 0 ? new Date(latestMtime).toISOString() : "",
          ...hist?.lastPrompt ? { lastPromptPreview: hist.lastPrompt } : {}
        });
      }
    } catch {
    }
  }
  for (const [encoded, hist] of historyByEncoded.entries()) {
    if (seenEncoded.has(encoded)) continue;
    projects.push({
      path: hist.path,
      dirName: encoded,
      exists: fs.existsSync(hist.path),
      sessionCount: 0,
      historyCount: hist.count,
      lastActiveAt: hist.lastTs > 0 ? new Date(hist.lastTs).toISOString() : "",
      ...hist.lastPrompt ? { lastPromptPreview: hist.lastPrompt } : {}
    });
  }
  projects.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  recentSessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return {
    projects: projects.slice(0, 40),
    recentSessions: recentSessions.slice(0, 40)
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

// src/antigravity/shared-store.ts
import { spawn as spawn2 } from "node:child_process";
import fs3 from "node:fs";
import os3 from "node:os";
import path3 from "node:path";
var MAX_PERSISTED_TASKS = 100;
var LOCK_STALE_MS = 1e4;
var LOCK_MAX_WAIT_MS = 600;
var RESERVED_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var sleepBuffer = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  try {
    Atomics.wait(sleepBuffer, 0, 0, ms);
  } catch {
    const until = Date.now() + ms;
    while (Date.now() < until) {
    }
  }
}
function withStoreLock(targetPath, fn) {
  fs3.mkdirSync(path3.dirname(targetPath), { recursive: true });
  const lockPath = `${targetPath}.lock`;
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  let acquired = false;
  while (!acquired) {
    try {
      const fd = fs3.openSync(lockPath, "wx");
      try {
        fs3.writeFileSync(fd, `${process.pid}
`, "utf8");
      } finally {
        fs3.closeSync(fd);
      }
      acquired = true;
    } catch (err) {
      const code = err?.code;
      if (code !== "EEXIST") {
        break;
      }
      try {
        const st = fs3.statSync(lockPath);
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          fs3.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        break;
      }
      sleepSync(12);
    }
  }
  try {
    return fn();
  } finally {
    if (acquired) {
      try {
        fs3.unlinkSync(lockPath);
      } catch {
      }
    }
  }
}
function resolvePluginDataDir() {
  const fromEnv = process.env.PLUGIN_DATA?.trim();
  if (fromEnv) return fromEnv;
  return path3.join(os3.homedir(), ".gemini", "antigravity", "plugin_data", "agy-buddy");
}
function getTasksFilePath(dataDir) {
  return path3.join(dataDir, "tasks.json");
}
function getPrefsFilePath(dataDir) {
  return path3.join(dataDir, "prefs.json");
}
function getCancelFlagPath(taskId, dataDir) {
  const safeId = taskId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path3.join(dataDir, "cancel-flags", `${safeId}.flag`);
}
function writeJsonAtomic(filePath, data, mode) {
  fs3.mkdirSync(path3.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  const content = `${JSON.stringify(data, null, 2)}
`;
  fs3.writeFileSync(tmpPath, content, {
    encoding: "utf8",
    ...mode !== void 0 ? { mode } : {}
  });
  try {
    fs3.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs3.copyFileSync(tmpPath, filePath);
    } finally {
      try {
        fs3.unlinkSync(tmpPath);
      } catch {
      }
    }
  }
}
function isPidAlive(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = err?.code;
    return code === "EPERM";
  }
}
function killPidTree(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === "win32") {
    try {
      const killer = spawn2("taskkill", ["/PID", String(pid), "/T", "/F"], {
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
function loadTasks(dataDir = resolvePluginDataDir()) {
  const filePath = getTasksFilePath(dataDir);
  try {
    if (!fs3.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs3.readFileSync(filePath, "utf8"));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item) => Boolean(item && typeof item === "object" && typeof item.task_id === "string")
    );
  } catch {
    return [];
  }
}
function saveTasks(tasks, dataDir) {
  const sorted = [...tasks].sort(
    (a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))
  );
  let trimmed = sorted;
  if (sorted.length > MAX_PERSISTED_TASKS) {
    const running = sorted.filter((t) => t.status === "running");
    const finished = sorted.filter((t) => t.status !== "running").slice(0, Math.max(0, MAX_PERSISTED_TASKS - running.length));
    trimmed = [...running, ...finished].sort(
      (a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))
    );
  }
  writeJsonAtomic(getTasksFilePath(dataDir), trimmed);
}
function upsertTaskRecord(record, dataDir = resolvePluginDataDir()) {
  return withStoreLock(getTasksFilePath(dataDir), () => {
    const existing = loadTasks(dataDir);
    const filtered = existing.filter((item) => item.task_id !== record.task_id);
    filtered.unshift(record);
    saveTasks(filtered, dataDir);
    return filtered;
  });
}
function reconcileStaleRunningTasks(dataDir = resolvePluginDataDir()) {
  return withStoreLock(getTasksFilePath(dataDir), () => {
    const tasks = loadTasks(dataDir);
    let changed = false;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const updated = tasks.map((task) => {
      if (task.status !== "running") return task;
      if (typeof task.pid === "number" && !isPidAlive(task.pid)) {
        changed = true;
        return {
          ...task,
          status: "interrupted",
          updated_at: nowIso,
          finished_at: nowIso,
          error: "Process is no longer running (reconciled)"
        };
      }
      return task;
    });
    if (changed) {
      saveTasks(updated, dataDir);
    }
    return updated;
  });
}
function clearFinishedTasks(dataDir = resolvePluginDataDir()) {
  return withStoreLock(getTasksFilePath(dataDir), () => {
    const tasks = loadTasks(dataDir);
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const reconciled = tasks.map((task) => {
      if (task.status === "running" && typeof task.pid === "number" && !isPidAlive(task.pid)) {
        return {
          ...task,
          status: "interrupted",
          updated_at: nowIso,
          finished_at: nowIso,
          error: "Process is no longer running (reconciled)"
        };
      }
      return task;
    });
    const remaining = reconciled.filter((task) => task.status === "running");
    if (remaining.length !== tasks.length) {
      saveTasks(remaining, dataDir);
    }
    return remaining;
  });
}
function writeCancelFlag(taskId, dataDir = resolvePluginDataDir()) {
  const flagPath = getCancelFlagPath(taskId, dataDir);
  fs3.mkdirSync(path3.dirname(flagPath), { recursive: true });
  fs3.writeFileSync(flagPath, `${(/* @__PURE__ */ new Date()).toISOString()}
`, "utf8");
}
function sanitizeNotesRecord(raw) {
  const notes = /* @__PURE__ */ Object.create(null);
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (RESERVED_KEYS.has(k)) continue;
      if (typeof v === "string" && v.trim()) {
        notes[k] = v.trim();
      }
    }
  }
  return notes;
}
function loadPrefs(dataDir = resolvePluginDataDir()) {
  const filePath = getPrefsFilePath(dataDir);
  const fallback = {
    modelNotes: /* @__PURE__ */ Object.create(null),
    pinnedProjects: []
  };
  try {
    if (!fs3.existsSync(filePath)) return fallback;
    const raw = JSON.parse(fs3.readFileSync(filePath, "utf8"));
    if (!raw || typeof raw !== "object") return fallback;
    const obj = raw;
    const defaultModel = typeof obj.defaultModel === "string" && obj.defaultModel.trim() ? obj.defaultModel.trim() : void 0;
    const modelNotes = sanitizeNotesRecord(obj.modelNotes);
    const pinnedProjects = Array.isArray(obj.pinnedProjects) ? obj.pinnedProjects.filter(
      (p) => Boolean(
        p && typeof p === "object" && typeof p.path === "string" && p.path.trim()
      )
    ).map((p) => ({
      path: p.path.trim(),
      ...typeof p.label === "string" && p.label.trim() ? { label: p.label.trim() } : {},
      ...p.defaultMode === "readonly" || p.defaultMode === "write" ? { defaultMode: p.defaultMode } : {},
      pinnedAt: typeof p.pinnedAt === "string" ? p.pinnedAt : (/* @__PURE__ */ new Date()).toISOString()
    })) : [];
    return {
      ...defaultModel ? { defaultModel } : {},
      modelNotes,
      pinnedProjects,
      ...typeof obj.updatedAt === "string" ? { updatedAt: obj.updatedAt } : {}
    };
  } catch {
    return fallback;
  }
}
function savePrefs(patch, dataDir = resolvePluginDataDir()) {
  const filePath = getPrefsFilePath(dataDir);
  return withStoreLock(filePath, () => {
    const current = loadPrefs(dataDir);
    const next = {
      modelNotes: patch.modelNotes !== void 0 ? sanitizeNotesRecord(patch.modelNotes) : sanitizeNotesRecord(current.modelNotes),
      pinnedProjects: patch.pinnedProjects !== void 0 ? [...patch.pinnedProjects] : [...current.pinnedProjects],
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (patch.defaultModel !== void 0) {
      const trimmed = patch.defaultModel.trim();
      if (trimmed) next.defaultModel = trimmed;
    } else if (current.defaultModel) {
      next.defaultModel = current.defaultModel;
    }
    writeJsonAtomic(filePath, next);
    return next;
  });
}
function asNumber(val) {
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}
function computeModelUsageStats(tasks) {
  const byModelMap = /* @__PURE__ */ new Map();
  let runningTasks = 0;
  let completedTasks = 0;
  let failedTasks = 0;
  let totalCredits = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheReadTokens = 0;
  for (const task of tasks) {
    if (task.status === "running") runningTasks += 1;
    else if (task.status === "completed") completedTasks += 1;
    else failedTasks += 1;
    const credits = asNumber(task.credits);
    const inputTokens = asNumber(task.usage?.input_tokens);
    const outputTokens = asNumber(task.usage?.output_tokens);
    const cacheReadTokens = asNumber(task.usage?.cache_read_input_tokens);
    totalCredits += credits;
    totalInputTokens += inputTokens;
    totalOutputTokens += outputTokens;
    totalCacheReadTokens += cacheReadTokens;
    const modelKey = task.model || task.requested_model || "(account-default)";
    const cur = byModelMap.get(modelKey) ?? {
      taskCount: 0,
      completedCount: 0,
      failedCount: 0,
      totalCredits: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalDurationMs: 0,
      lastUsedAt: task.created_at || ""
    };
    cur.taskCount += 1;
    if (task.status === "completed") cur.completedCount += 1;
    else if (task.status !== "running") cur.failedCount += 1;
    cur.totalCredits += credits;
    cur.totalInputTokens += inputTokens;
    cur.totalOutputTokens += outputTokens;
    cur.totalCacheReadTokens += cacheReadTokens;
    cur.totalDurationMs += asNumber(task.elapsed_ms);
    if ((task.created_at || "") > cur.lastUsedAt) {
      cur.lastUsedAt = task.created_at || "";
    }
    byModelMap.set(modelKey, cur);
  }
  const byModel = [...byModelMap.entries()].map(([model, agg]) => ({
    model,
    taskCount: agg.taskCount,
    completedCount: agg.completedCount,
    failedCount: agg.failedCount,
    totalCredits: Number(agg.totalCredits.toFixed(4)),
    totalInputTokens: agg.totalInputTokens,
    totalOutputTokens: agg.totalOutputTokens,
    totalCacheReadTokens: agg.totalCacheReadTokens,
    avgDurationMs: agg.taskCount > 0 ? Math.round(agg.totalDurationMs / agg.taskCount) : 0,
    lastUsedAt: agg.lastUsedAt
  })).sort((a, b) => b.totalCredits - a.totalCredits || b.taskCount - a.taskCount);
  return {
    totalTasks: tasks.length,
    runningTasks,
    completedTasks,
    failedTasks,
    totalCredits: Number(totalCredits.toFixed(4)),
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    byModel
  };
}

// src/antigravity/update-checker.ts
var SAFE_SLUG_PART_RE = /^[A-Za-z0-9_.-]{1,100}$/;
async function checkCliLatestVersion(timeoutMs = 6e3) {
  try {
    const res = await fetch("https://registry.npmjs.org/@tencent-ai/codebuddy-code/latest", {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      return { error: `npm registry returned HTTP ${res.status}` };
    }
    const json = await res.json();
    if (typeof json?.version === "string" && json.version.trim()) {
      return { latestVersion: json.version.trim() };
    }
    return { error: "npm registry response missing version field" };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
function parseGithubSlug(repoUrl) {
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
function compareSemver(current, latest) {
  if (!current || !latest) return false;
  const parse = (v) => v.replace(/^v/i, "").split("-")[0].split(".").map((n) => Number.parseInt(n, 10) || 0);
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
async function checkGithubPluginLatest(repoUrl) {
  const slug = parseGithubSlug(repoUrl);
  if (!slug) {
    return { githubConfigured: false };
  }
  const repoFull = `${slug.owner}/${slug.repo}`;
  try {
    const relRes = await fetch(
      `https://api.github.com/repos/${slug.owner}/${slug.repo}/releases/latest`,
      {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "agy-buddy" },
        signal: AbortSignal.timeout(6e3)
      }
    );
    if (relRes.ok) {
      const json = await relRes.json();
      return {
        githubConfigured: true,
        repository: repoFull,
        latestVersion: json.tag_name?.replace(/^v/i, ""),
        releaseUrl: json.html_url
      };
    }
    const tagsRes = await fetch(
      `https://api.github.com/repos/${slug.owner}/${slug.repo}/tags?per_page=1`,
      {
        headers: { Accept: "application/vnd.github+json", "User-Agent": "agy-buddy" },
        signal: AbortSignal.timeout(6e3)
      }
    );
    if (tagsRes.ok) {
      const tags = await tagsRes.json();
      return {
        githubConfigured: true,
        repository: repoFull,
        latestVersion: tags[0]?.name?.replace(/^v/i, "")
      };
    }
    return {
      githubConfigured: true,
      repository: repoFull,
      error: `GitHub API returned HTTP ${relRes.status}`
    };
  } catch (err) {
    return {
      githubConfigured: true,
      repository: repoFull,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

// src/antigravity/sidecar-server.ts
var MAX_BODY_BYTES = 256 * 1024;
var HEALTH_CACHE_TTL_MS = 6e4;
var PROJECTS_CACHE_TTL_MS = 15e3;
var RESERVED_KEYS2 = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
var PRELOAD_SHIM_JS = `(function() {
  var params = new URLSearchParams(window.location.search);
  var boot = window.__SIDECAR_BOOT__ || {};
  var token = params.get('token') || boot.token || '';
  var conversationId = params.get('conversationId') || boot.conversationId || '';
  var workspaceUris = [];
  var wsListeners = new Set();
  var hasOwn = Object.prototype.hasOwnProperty;
  var SAFE_CSS_VAR_RE = /^--(?!bp-)[a-zA-Z0-9_-]+$/;

  function isAllowedEventOrigin(origin) {
    if (!origin || typeof origin !== 'string') return false;
    if (origin === window.location.origin) return true;
    if (/^vscode-webview:\\/\\/[a-zA-Z0-9._-]+$/i.test(origin)) return true;
    if (/^plugin:\\/\\/[a-zA-Z0-9._-]+$/i.test(origin)) return true;
    if (/^https?:\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(:\\d+)?$/i.test(origin)) return true;
    return false;
  }

  function resolveParentTargetOrigin() {
    if (document.referrer) {
      try {
        var refOrigin = new URL(document.referrer).origin;
        if (isAllowedEventOrigin(refOrigin)) return refOrigin;
      } catch (_) {}
    }
    var ownOrigin = window.location.origin;
    return ownOrigin && ownOrigin !== 'null' ? ownOrigin : '';
  }

  window.addEventListener('message', function(event) {
    if (!event || !event.data || typeof event.data !== 'object') return;
    if (event.source && event.source !== window && event.source !== window.parent) return;
    if (!isAllowedEventOrigin(event.origin)) return;
    if (event.data.type === 'theme-change') {
      var payload = event.data.payload;
      if (!payload || typeof payload !== 'object') return;
      var vars = payload.cssVariables;
      if (vars && typeof vars === 'object') {
        Object.keys(vars).forEach(function(k) {
          if (!hasOwn.call(vars, k) || !SAFE_CSS_VAR_RE.test(k)) return;
          if (typeof vars[k] !== 'string') return;
          document.documentElement.style.setProperty(k, vars[k]);
        });
      }
      if (typeof payload.theme === 'string' && payload.theme.trim()) {
        document.documentElement.setAttribute('data-theme', payload.theme);
      }
      window.dispatchEvent(new CustomEvent('agy-buddy-theme', { detail: payload }));
    } else if (event.data.type === 'workspace-change') {
      var wsPayload = event.data.payload;
      var list = (wsPayload && wsPayload.workspaceUris) || [];
      workspaceUris = Array.isArray(list) ? list.slice() : [];
      wsListeners.forEach(function(fn) { try { fn(workspaceUris.slice()); } catch (_) {} });
    }
  });

  function secureFetch(url, options) {
    var init = Object.assign({}, options || {});
    var headers = new Headers(init.headers || {});
    if (token) headers.set('X-Sidecar-Token', token);
    if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    init.headers = headers;
    return window.fetch(url, init);
  }

  function createUiFallback() {
    return {
      toggleAuxPane: function(request) {
        try {
          if (window.parent && window.parent !== window) {
            var targetOrigin = resolveParentTargetOrigin();
            if (targetOrigin) {
              window.parent.postMessage({ type: 'toggle-aux-pane', payload: request || {} }, targetOrigin);
            }
          }
        } catch (_) {}
      }
    };
  }

  if (!window.sidecar) {
    window.sidecar = {
      conversationId: conversationId,
      fetch: secureFetch,
      getWorkspaceUris: function() { return Promise.resolve(workspaceUris.slice()); },
      onWorkspaceChange: function(fn) {
        if (typeof fn !== 'function') return function() {};
        wsListeners.add(fn);
        return function() { wsListeners.delete(fn); };
      },
      ui: createUiFallback()
    };
  } else {
    var origFetch = window.sidecar.fetch ? window.sidecar.fetch.bind(window.sidecar) : window.fetch.bind(window);
    window.sidecar.__buddyFetch = function(url, options) {
      var init = Object.assign({}, options || {});
      var headers = new Headers(init.headers || {});
      if (token) headers.set('X-Sidecar-Token', token);
      if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      init.headers = headers;
      return origFetch(url, init);
    };
    if (!window.sidecar.ui) {
      window.sidecar.ui = createUiFallback();
    } else if (typeof window.sidecar.ui.toggleAuxPane !== 'function') {
      window.sidecar.ui.toggleAuxPane = createUiFallback().toggleAuxPane;
    }
  }
})();`;
function resolveDefaultPluginRoot() {
  const here = path4.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path4.resolve(here, ".."),
    path4.resolve(here, "..", ".."),
    here
  ];
  for (const dir of candidates) {
    if (fs4.existsSync(path4.join(dir, "plugin.json"))) {
      return dir;
    }
  }
  return path4.resolve(here, "..");
}
function safeCompareTokens(candidate, expected) {
  if (!candidate || !expected) return false;
  const a = Buffer.from(candidate, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== "string") return false;
  const normalized = hostHeader.trim().toLowerCase();
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(normalized);
}
function isAllowedOriginHeader(originHeader) {
  if (!originHeader) return true;
  if (typeof originHeader !== "string") return false;
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed.toLowerCase() === "null") return false;
  return /^(https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?|vscode-webview:\/\/[a-z0-9._-]+|plugin:\/\/[a-z0-9._-]+)$/i.test(
    trimmed
  );
}
function injectBootIntoHtml(rawHtml, payload, cspNonce) {
  const bootJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const bootScript = `<script nonce="${cspNonce}">window.__SIDECAR_BOOT__=${bootJson};</script>`;
  const preloadRe = /<script\b[^>]*\bsrc=(["'])\/preload\.js\1[^>]*>/i;
  let html;
  if (preloadRe.test(rawHtml)) {
    html = rawHtml.replace(preloadRe, (match) => `${bootScript}
  ${match}`);
  } else if (rawHtml.includes("</head>")) {
    html = rawHtml.replace("</head>", `${bootScript}
</head>`);
  } else {
    html = `${bootScript}
${rawHtml}`;
  }
  html = html.replace(/<script(?![^>]*\bnonce=)/gi, `<script nonce="${cspNonce}"`);
  return html;
}
function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  res.end(JSON.stringify(payload));
}
var BadRequestError = class extends Error {
};
async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new BadRequestError("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(
          parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {}
        );
      } catch {
        reject(new BadRequestError("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}
function readPluginManifest(pluginRoot) {
  try {
    const manifestPath = path4.join(pluginRoot, "plugin.json");
    if (!fs4.existsSync(manifestPath)) return { version: "0.3.0" };
    const parsed = JSON.parse(fs4.readFileSync(manifestPath, "utf8"));
    const version = typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : "0.3.0";
    let repositoryUrl;
    if (typeof parsed.repository === "string" && parsed.repository.trim()) {
      repositoryUrl = parsed.repository.trim();
    } else if (parsed.repository && typeof parsed.repository === "object" && typeof parsed.repository.url === "string") {
      repositoryUrl = String(parsed.repository.url).trim();
    }
    return { version, repositoryUrl };
  } catch {
    return { version: "0.3.0" };
  }
}
function normalizeFsPath(p) {
  const trimmed = p.trim();
  return process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
}
function isExistingDirectory(dirPath) {
  try {
    return fs4.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}
async function createWorkbuddySidecarServer(options = {}) {
  const pluginRoot = options.pluginRoot ?? resolveDefaultPluginRoot();
  const dataDir = options.dataDir ?? resolvePluginDataDir();
  const htmlPath = options.htmlPath ?? path4.join(pluginRoot, "sidecars", "dashboard", "index.html");
  fs4.mkdirSync(dataDir, { recursive: true });
  const generatedToken = options.sideToken || crypto.randomBytes(32).toString("hex");
  const hostEnvToken = String(
    process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN || process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN || ""
  ).trim();
  const validTokens = [generatedToken, hostEnvToken].filter(Boolean);
  const envPort = Number.parseInt(
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.ANTIGRAVITY_SIDECAR_PORT || process.env.PORT || "",
    10
  );
  const listenPort = options.port !== void 0 ? options.port : Number.isFinite(envPort) ? envPort : 0;
  let cachedHealth = null;
  let cachedProjects = null;
  async function getHealth(forceRefresh = false, probeAuth = false) {
    const now = Date.now();
    if (!forceRefresh && !probeAuth && cachedHealth && now - cachedHealth.fetchedAt < HEALTH_CACHE_TTL_MS) {
      return cachedHealth.value;
    }
    const prefs = loadPrefs(dataDir);
    const fresh = await checkCodebuddyHealth({
      probeAuth,
      defaultModel: prefs.defaultModel,
      dashboardUri: "sidecar://agy-buddy/dashboard/"
    });
    cachedHealth = { value: fresh, fetchedAt: Date.now() };
    return fresh;
  }
  function getProjects(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && cachedProjects && now - cachedProjects.fetchedAt < PROJECTS_CACHE_TTL_MS) {
      return cachedProjects.value;
    }
    const fresh = readLocalCodebuddyProjects();
    cachedProjects = { value: fresh, fetchedAt: Date.now() };
    return fresh;
  }
  async function buildOverview({
    forceRefresh = false,
    probeAuth = false
  } = {}) {
    const manifest = readPluginManifest(pluginRoot);
    const health = await getHealth(forceRefresh, probeAuth);
    const catalog = readDynamicModelCatalog(health.availableModels);
    const prefs = loadPrefs(dataDir);
    const tasks = reconcileStaleRunningTasks(dataDir);
    const stats = computeModelUsageStats(tasks);
    const localProjects = getProjects(forceRefresh);
    const pinnedWithExistence = prefs.pinnedProjects.map((proj) => ({
      ...proj,
      exists: isExistingDirectory(proj.path)
    }));
    return {
      pluginVersion: manifest.version,
      pluginDataDir: dataDir,
      dashboardUri: "sidecar://agy-buddy/dashboard/",
      customizationUri: "customization://agy-buddy",
      themeHint: "obsidian",
      health,
      catalog,
      prefs: {
        ...prefs,
        pinnedProjects: pinnedWithExistence
      },
      tasks,
      stats,
      localProjects,
      generatedAt: (/* @__PURE__ */ new Date()).toISOString()
    };
  }
  function verifyApiAuth(req) {
    if (!isAllowedOriginHeader(req.headers.origin)) {
      return { ok: false, status: 403, error: "Forbidden: disallowed Origin header" };
    }
    const reqToken = typeof req.headers["x-sidecar-token"] === "string" ? req.headers["x-sidecar-token"].trim() : "";
    const matched = validTokens.some((expected) => safeCompareTokens(reqToken, expected));
    if (!matched) {
      return { ok: false, status: 403, error: "Forbidden: invalid or missing X-Sidecar-Token" };
    }
    return { ok: true };
  }
  const server = http.createServer(async (req, res) => {
    try {
      if (!isLoopbackHostHeader(req.headers.host)) {
        sendJson(res, 403, { ok: false, error: "Forbidden: non-loopback Host header" });
        return;
      }
      const urlObj = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = urlObj.pathname;
      const method = (req.method || "GET").toUpperCase();
      if (method === "GET" && pathname === "/api/healthz") {
        const manifest = readPluginManifest(pluginRoot);
        sendJson(res, 200, { ok: true, pid: process.pid, version: manifest.version });
        return;
      }
      if (method === "GET" && pathname === "/preload.js") {
        res.writeHead(200, {
          "Content-Type": "text/javascript; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer"
        });
        res.end(PRELOAD_SHIM_JS);
        return;
      }
      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        if (req.headers["sec-fetch-site"] === "cross-site" || !isAllowedOriginHeader(req.headers.origin)) {
          sendJson(res, 403, { ok: false, error: "Forbidden: disallowed cross-site navigation" });
          return;
        }
        const manifest = readPluginManifest(pluginRoot);
        const rawHtml = fs4.existsSync(htmlPath) ? fs4.readFileSync(htmlPath, "utf8") : "<!doctype html><html><body><div>Missing sidecars/dashboard/index.html</div></body></html>";
        const convId = urlObj.searchParams.get("conversationId") || "";
        const queryTok = (urlObj.searchParams.get("token") || "").trim();
        const headerTok = typeof req.headers["x-sidecar-token"] === "string" ? req.headers["x-sidecar-token"].trim() : "";
        const verifiedReqTok = [queryTok, headerTok].find(
          (tk) => tk && validTokens.some((expected) => safeCompareTokens(tk, expected))
        ) || "";
        const bootToken = hostEnvToken || verifiedReqTok || generatedToken;
        const cspNonce = crypto.randomBytes(16).toString("base64");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": `default-src 'none'; script-src 'self' 'nonce-${cspNonce}'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' vscode-webview: plugin: http://127.0.0.1:* http://localhost:*;`
        });
        res.end(
          injectBootIntoHtml(
            rawHtml,
            {
              token: bootToken,
              conversationId: convId,
              pluginVersion: manifest.version
            },
            cspNonce
          )
        );
        return;
      }
      if (pathname.startsWith("/api/")) {
        const auth = verifyApiAuth(req);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
      }
      if (method === "GET" && pathname === "/api/overview") {
        const forceRefresh = urlObj.searchParams.get("refresh") === "1";
        const overview = await buildOverview({ forceRefresh });
        sendJson(res, 200, overview);
        return;
      }
      if (method === "POST" && pathname === "/api/refresh") {
        const body = await readJsonBody(req);
        const probeAuth = Boolean(body.probeAuth);
        const overview = await buildOverview({ forceRefresh: true, probeAuth });
        sendJson(res, 200, { ok: true, ...overview });
        return;
      }
      const cancelMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/cancel$/);
      if (method === "POST" && cancelMatch?.[1]) {
        let taskId;
        try {
          taskId = decodeURIComponent(cancelMatch[1]);
        } catch {
          sendJson(res, 400, { ok: false, error: "Invalid task id encoding" });
          return;
        }
        const tasks = reconcileStaleRunningTasks(dataDir);
        const existing = tasks.find((t) => t.task_id === taskId);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: `Task not found: ${taskId}` });
          return;
        }
        writeCancelFlag(taskId, dataDir);
        if (existing.status === "running" && existing.pid) {
          killPidTree(existing.pid);
        }
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const updated = {
          ...existing,
          status: existing.status === "running" ? "cancelled" : existing.status,
          updated_at: nowIso,
          ...existing.status === "running" ? { finished_at: nowIso, error: "Cancelled from AGY Buddy dashboard" } : {}
        };
        upsertTaskRecord(updated, dataDir);
        sendJson(res, 200, { ok: true, task: updated });
        return;
      }
      if (method === "POST" && pathname === "/api/tasks/clear-finished") {
        const remaining = clearFinishedTasks(dataDir);
        sendJson(res, 200, { ok: true, remaining });
        return;
      }
      if (method === "POST" && pathname === "/api/prefs") {
        const body = await readJsonBody(req);
        const patch = {};
        if ("defaultModel" in body) {
          patch.defaultModel = typeof body.defaultModel === "string" ? body.defaultModel : "";
        }
        if (body.modelNotes && typeof body.modelNotes === "object" && !Array.isArray(body.modelNotes)) {
          const cleanNotes = /* @__PURE__ */ Object.create(null);
          for (const [k, v] of Object.entries(body.modelNotes)) {
            if (RESERVED_KEYS2.has(k)) continue;
            if (typeof v === "string" && v.trim()) {
              cleanNotes[k] = v.trim();
            }
          }
          patch.modelNotes = cleanNotes;
        }
        if (Array.isArray(body.pinnedProjects)) {
          patch.pinnedProjects = body.pinnedProjects.filter(
            (p) => Boolean(
              p && typeof p === "object" && typeof p.path === "string" && p.path.trim()
            )
          ).map((p) => ({
            path: p.path.trim(),
            ...typeof p.label === "string" && p.label.trim() ? { label: p.label.trim() } : {},
            ...p.defaultMode === "readonly" || p.defaultMode === "write" ? { defaultMode: p.defaultMode } : {},
            pinnedAt: typeof p.pinnedAt === "string" ? p.pinnedAt : (/* @__PURE__ */ new Date()).toISOString()
          }));
        }
        const prefs = savePrefs(patch, dataDir);
        sendJson(res, 200, { ok: true, prefs });
        return;
      }
      if (method === "POST" && pathname === "/api/projects/pin") {
        const body = await readJsonBody(req);
        const rawPath = typeof body.path === "string" ? body.path.trim() : "";
        if (!rawPath) {
          sendJson(res, 400, { ok: false, error: "Project path is required" });
          return;
        }
        const label = typeof body.label === "string" && body.label.trim() ? body.label.trim() : void 0;
        const defaultMode = body.defaultMode === "readonly" || body.defaultMode === "write" ? body.defaultMode : void 0;
        const prefs = loadPrefs(dataDir);
        const normTarget = normalizeFsPath(rawPath);
        const nextList = prefs.pinnedProjects.filter(
          (p) => normalizeFsPath(p.path) !== normTarget
        );
        nextList.unshift({
          path: rawPath,
          ...label ? { label } : {},
          ...defaultMode ? { defaultMode } : {},
          pinnedAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        const updatedPrefs = savePrefs({ pinnedProjects: nextList }, dataDir);
        sendJson(res, 200, {
          ok: true,
          exists: isExistingDirectory(rawPath),
          prefs: {
            ...updatedPrefs,
            pinnedProjects: updatedPrefs.pinnedProjects.map((p) => ({
              ...p,
              exists: isExistingDirectory(p.path)
            }))
          }
        });
        return;
      }
      if (method === "DELETE" && pathname === "/api/projects/pin") {
        const queryPath = (urlObj.searchParams.get("path") || "").trim();
        let targetPath = queryPath;
        if (!targetPath) {
          const body = await readJsonBody(req);
          if (typeof body.path === "string") targetPath = body.path.trim();
        }
        if (!targetPath) {
          sendJson(res, 400, { ok: false, error: "Project path is required" });
          return;
        }
        const prefs = loadPrefs(dataDir);
        const normTarget = normalizeFsPath(targetPath);
        const updatedPrefs = savePrefs(
          {
            pinnedProjects: prefs.pinnedProjects.filter(
              (p) => normalizeFsPath(p.path) !== normTarget
            )
          },
          dataDir
        );
        sendJson(res, 200, {
          ok: true,
          prefs: {
            ...updatedPrefs,
            pinnedProjects: updatedPrefs.pinnedProjects.map((p) => ({
              ...p,
              exists: isExistingDirectory(p.path)
            }))
          }
        });
        return;
      }
      if (method === "POST" && pathname === "/api/check-updates") {
        const manifest = readPluginManifest(pluginRoot);
        const [health, cliLatest, githubPlugin] = await Promise.all([
          getHealth(true, false),
          checkCliLatestVersion(),
          checkGithubPluginLatest(manifest.repositoryUrl)
        ]);
        const cliUpdateAvailable = compareSemver(health.version, cliLatest.latestVersion);
        const pluginUpdateAvailable = compareSemver(manifest.version, githubPlugin.latestVersion);
        sendJson(res, 200, {
          ok: true,
          checkedAt: (/* @__PURE__ */ new Date()).toISOString(),
          cli: {
            packageName: "@tencent-ai/codebuddy-code",
            currentVersion: health.version ?? null,
            latestVersion: cliLatest.latestVersion ?? null,
            updateAvailable: cliUpdateAvailable,
            updateCommand: "npm install -g @tencent-ai/codebuddy-code@latest",
            ...cliLatest.error ? { error: cliLatest.error } : {}
          },
          plugin: {
            currentVersion: manifest.version,
            updateAvailable: pluginUpdateAvailable,
            ...githubPlugin
          }
        });
        return;
      }
      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof BadRequestError) {
        sendJson(res, 400, { ok: false, error: err.message });
        return;
      }
      sendJson(res, 500, { ok: false, error: "Internal server error" });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : listenPort;
  const origin = `http://127.0.0.1:${actualPort}`;
  const runtimePath = path4.join(dataDir, "sidecar-runtime.json");
  try {
    writeJsonAtomic(
      runtimePath,
      {
        pid: process.pid,
        port: actualPort,
        origin,
        startedAt: (/* @__PURE__ */ new Date()).toISOString()
      },
      384
    );
  } catch {
  }
  return {
    server,
    host: "127.0.0.1",
    port: actualPort,
    origin,
    token: hostEnvToken || generatedToken,
    close: () => new Promise((resolve) => {
      server.close(() => {
        resolve();
      });
    })
  };
}
var createBuddySidecarServer = createWorkbuddySidecarServer;
export {
  createBuddySidecarServer,
  createWorkbuddySidecarServer
};
