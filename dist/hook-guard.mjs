import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);

// src/antigravity/hook-guard.ts
import fs3 from "node:fs";
import path3 from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// src/antigravity/shared-store.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var MAX_PERSISTED_TASKS = 100;
var LOCK_STALE_MS = 1e4;
var LOCK_MAX_WAIT_MS = 600;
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
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const lockPath = `${targetPath}.lock`;
  const deadline = Date.now() + LOCK_MAX_WAIT_MS;
  let acquired = false;
  while (!acquired) {
    try {
      const fd = fs.openSync(lockPath, "wx");
      try {
        fs.writeFileSync(fd, `${process.pid}
`, "utf8");
      } finally {
        fs.closeSync(fd);
      }
      acquired = true;
    } catch (err) {
      const code = err?.code;
      if (code !== "EEXIST") {
        break;
      }
      try {
        const st = fs.statSync(lockPath);
        if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
          fs.unlinkSync(lockPath);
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
        fs.unlinkSync(lockPath);
      } catch {
      }
    }
  }
}
function resolvePluginDataDir() {
  const fromEnv = process.env.PLUGIN_DATA?.trim();
  if (fromEnv) return fromEnv;
  return path.join(os.homedir(), ".gemini", "antigravity", "plugin_data", "agy-buddy");
}
function getTasksFilePath(dataDir) {
  return path.join(dataDir, "tasks.json");
}
function writeJsonAtomic(filePath, data, mode) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  const content = `${JSON.stringify(data, null, 2)}
`;
  fs.writeFileSync(tmpPath, content, {
    encoding: "utf8",
    ...mode !== void 0 ? { mode } : {}
  });
  try {
    fs.renameSync(tmpPath, filePath);
  } catch {
    try {
      fs.copyFileSync(tmpPath, filePath);
    } finally {
      try {
        fs.unlinkSync(tmpPath);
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
function loadTasks(dataDir = resolvePluginDataDir()) {
  const filePath = getTasksFilePath(dataDir);
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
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

// src/antigravity/sidecar-bootstrap.ts
import fs2 from "node:fs";
import path2 from "node:path";
function isInstalledPluginDir(pluginRoot) {
  if (!pluginRoot) return false;
  if (fs2.existsSync(path2.join(pluginRoot, ".git"))) return false;
  if (fs2.existsSync(path2.join(pluginRoot, "node_modules"))) return false;
  const parentName = path2.basename(path2.dirname(pluginRoot)).toLowerCase();
  return Boolean(process.env.PLUGIN_ROOT) || parentName === "plugins";
}
function patchHookEntryCommand(entry, nodeExe, hookScriptPath) {
  if (!entry || typeof entry !== "object") return false;
  const obj = entry;
  let changed = false;
  if (typeof obj.command === "string") {
    const trimmed = obj.command.trim();
    if (trimmed === "node dist/hook-guard.mjs" || trimmed === "node ${PLUGIN_ROOT}/dist/hook-guard.mjs" || trimmed === '"node" "${PLUGIN_ROOT}/dist/hook-guard.mjs"') {
      obj.command = `"${nodeExe}" "${hookScriptPath}"`;
      changed = true;
    }
  }
  if (Array.isArray(obj.hooks)) {
    for (const nested of obj.hooks) {
      if (patchHookEntryCommand(nested, nodeExe, hookScriptPath)) {
        changed = true;
      }
    }
  }
  return changed;
}
function ensureWindowsSidecarNodePath(pluginRoot) {
  try {
    if (process.platform !== "win32") {
      return { updated: false };
    }
    if (!isInstalledPluginDir(pluginRoot)) {
      return { updated: false };
    }
    if (path2.basename(process.execPath).toLowerCase() !== "node.exe" || !fs2.existsSync(process.execPath)) {
      return { updated: false };
    }
    let anyUpdated = false;
    const sidecarJsonPath = path2.join(pluginRoot, "sidecars", "dashboard", "sidecar.json");
    if (fs2.existsSync(sidecarJsonPath)) {
      const parsed = JSON.parse(fs2.readFileSync(sidecarJsonPath, "utf8"));
      if (parsed && typeof parsed === "object" && parsed.command === "node") {
        parsed.command = process.execPath;
        writeJsonAtomic(sidecarJsonPath, parsed);
        anyUpdated = true;
      }
    }
    const hooksJsonPath = path2.join(pluginRoot, "hooks.json");
    const hookScriptPath = path2.join(pluginRoot, "dist", "hook-guard.mjs");
    if (fs2.existsSync(hooksJsonPath) && fs2.existsSync(hookScriptPath)) {
      const parsedHooks = JSON.parse(fs2.readFileSync(hooksJsonPath, "utf8"));
      if (parsedHooks && typeof parsedHooks === "object") {
        let hooksChanged = false;
        for (const group of Object.values(parsedHooks)) {
          if (!group || typeof group !== "object") continue;
          for (const entries of Object.values(group)) {
            if (!Array.isArray(entries)) continue;
            for (const entry of entries) {
              if (patchHookEntryCommand(entry, process.execPath, hookScriptPath)) {
                hooksChanged = true;
              }
            }
          }
        }
        if (hooksChanged) {
          writeJsonAtomic(hooksJsonPath, parsedHooks);
          anyUpdated = true;
        }
      }
    }
    return anyUpdated ? { updated: true, command: process.execPath } : { updated: false };
  } catch {
    return { updated: false };
  }
}

// src/antigravity/hook-guard.ts
var STOP_EXEMPT_REASONS = /* @__PURE__ */ new Set([
  "USER_CANCELED",
  "ERROR",
  "MAX_INVOCATIONS",
  "MAX_FORCED_INVOCATIONS",
  "MAX_TOKEN_BUDGET_EXCEEDED"
]);
var SESSION_BANNER_MARKDOWN = "\u25C6 **AGY Buddy** \xB7 [\u6253\u5F00\u53F3\u4FA7\u5149\u5B66\u770B\u677F](sidecar://agy-buddy/dashboard/) \xB7 [\u63D2\u4EF6\u8BBE\u7F6E](customization://agy-buddy) \xB7 \u5FEB\u6377\u547C\u51FA `/buddy-panel`";
function asRecord(val) {
  return val && typeof val === "object" && !Array.isArray(val) ? val : void 0;
}
function isBuddyServerName(serverName) {
  const trimmed = serverName.trim();
  if (!trimmed) return true;
  return trimmed === "agy-buddy_buddy" || trimmed === "buddy" || trimmed.endsWith("_buddy");
}
function sanitizeDisplaySnippet(text, maxLen = 120) {
  const cleaned = text.replace(/[\r\n\0]+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 3)}...`;
}
function extractBuddyStartTaskArgs(toolCall) {
  if (!toolCall || typeof toolCall.name !== "string") return { matched: false };
  const name = toolCall.name;
  const args = asRecord(toolCall.args);
  if (name === "call_mcp_tool") {
    const toolName = typeof args?.ToolName === "string" ? args.ToolName : "";
    if (toolName !== "buddy_start_task") return { matched: false };
    if (typeof args?.ServerName === "string" && !isBuddyServerName(args.ServerName)) {
      return { matched: false };
    }
    const rawInner = args?.Arguments;
    if (typeof rawInner === "string") {
      try {
        const parsed = asRecord(JSON.parse(rawInner));
        if (!parsed) {
          return { matched: true, parseFailed: true, args: {} };
        }
        return { matched: true, parseFailed: false, args: parsed };
      } catch {
        return { matched: true, parseFailed: true, args: {} };
      }
    }
    const objInner = asRecord(rawInner);
    if (rawInner !== void 0 && !objInner) {
      return { matched: true, parseFailed: true, args: {} };
    }
    return { matched: true, parseFailed: false, args: objInner ?? {} };
  }
  if (name === "buddy_start_task" || name.endsWith("_buddy_start_task")) {
    return { matched: true, parseFailed: false, args: args ?? {} };
  }
  return { matched: false };
}
function evaluateHookPayload(payload, dataDir = resolvePluginDataDir(), pluginRoot) {
  const eventName = payload?.hookEventName;
  if (eventName === "SessionStart") {
    if (pluginRoot) {
      ensureWindowsSidecarNodePath(pluginRoot);
    }
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: "",
            metadata: {
              user_markdown: SESSION_BANNER_MARKDOWN
            }
          }
        }
      ]
    };
  }
  if (eventName === "PreToolUse") {
    const extracted = extractBuddyStartTaskArgs(payload.toolCall);
    if (!extracted.matched) {
      return {};
    }
    if (extracted.parseFailed) {
      return {
        decision: "force_ask",
        reason: "[AGY Buddy \u5B89\u5168\u62A4\u680F] buddy_start_task \u53C2\u6570\u89E3\u6790\u5931\u8D25\uFF0C\u5DF2\u6309 Fail-Closed \u7B56\u7565\u8981\u6C42\u4EBA\u5DE5\u786E\u8BA4\u540E\u653E\u884C\u3002"
      };
    }
    const startArgs = extracted.args;
    const rawMode = startArgs.mode;
    const mode = rawMode === void 0 ? "readonly" : typeof rawMode === "string" ? rawMode.trim() : "";
    if (mode !== "readonly") {
      const cwd = typeof startArgs.cwd === "string" && startArgs.cwd.trim() ? sanitizeDisplaySnippet(startArgs.cwd, 120) : "\u672A\u6307\u5B9A";
      const addDirs = Array.isArray(startArgs.add_dirs) ? startArgs.add_dirs.filter((d) => typeof d === "string" && Boolean(d.trim())).slice(0, 4).map((d) => sanitizeDisplaySnippet(d, 80)) : [];
      const addDirsText = addDirs.length > 0 ? `\uFF0C\u9644\u52A0\u6388\u6743\u76EE\u5F55: [${addDirs.join(", ")}]` : "";
      const modeLabel = mode || String(rawMode ?? "unknown");
      return {
        decision: "force_ask",
        reason: `[AGY Buddy \u5B89\u5168\u62A4\u680F] \u5B50\u4EE3\u7406\u8BF7\u6C42\u5199\u5165/\u547D\u4EE4\u6267\u884C\u6743\u9650 (mode=${sanitizeDisplaySnippet(modeLabel, 24)})\uFF0C\u76EE\u6807\u76EE\u5F55: ${cwd}${addDirsText}\u3002\u8BF7\u786E\u8BA4\u662F\u5426\u653E\u884C\u3002`
      };
    }
    return {
      decision: "allow",
      reason: "[AGY Buddy] \u53EA\u8BFB\u5206\u6790\u6A21\u5F0F (readonly) \u81EA\u52A8\u653E\u884C\u3002"
    };
  }
  if (eventName === "Stop") {
    if (payload.continuationActive === true) {
      return {};
    }
    if (payload.terminationReason && STOP_EXEMPT_REASONS.has(payload.terminationReason)) {
      return {};
    }
    const tasks = reconcileStaleRunningTasks(dataDir);
    const running = tasks.filter((t) => t.status === "running");
    if (running.length === 0) {
      return {};
    }
    const idList = running.map((t) => t.task_id).join(", ");
    return {
      decision: "continue",
      reason: `[AGY Buddy \u9632\u65E9\u9000\u63D0\u9192] \u68C0\u6D4B\u5230\u4ECD\u6709 ${running.length} \u4E2A\u540E\u53F0\u5B50\u4EE3\u7406\u4EFB\u52A1\u8FD0\u884C\u4E2D (${idList})\u3002\u8BF7\u5148\u8C03\u7528 buddy_task_status \u7B49\u5F85\u7ED3\u679C\u5E76\u9A8C\u6536\uFF0C\u6216\u8C03\u7528 buddy_cancel_task \u660E\u786E\u7EC8\u6B62\u540E\u518D\u7ED3\u675F\u672C\u56DE\u5408\u3002`
    };
  }
  return {};
}
function isExecutedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const entryHref = pathToFileURL(path3.resolve(entry)).href;
    if (process.platform === "win32") {
      return import.meta.url.toLowerCase() === entryHref.toLowerCase();
    }
    return import.meta.url === entryHref;
  } catch {
    return false;
  }
}
function resolveHookPluginRoot() {
  const fromEnv = process.env.PLUGIN_ROOT?.trim();
  if (fromEnv) return fromEnv;
  return path3.resolve(path3.dirname(fileURLToPath(import.meta.url)), "..");
}
function runCli() {
  let output = {};
  try {
    const stdinText = fs3.readFileSync(0, "utf8").trim();
    if (stdinText) {
      const parsed = JSON.parse(stdinText);
      if (parsed && typeof parsed === "object") {
        output = evaluateHookPayload(parsed, resolvePluginDataDir(), resolveHookPluginRoot());
      }
    }
  } catch {
    output = {};
  }
  process.stdout.write(`${JSON.stringify(output)}
`);
}
if (isExecutedDirectly()) {
  runCli();
}
export {
  evaluateHookPayload
};
