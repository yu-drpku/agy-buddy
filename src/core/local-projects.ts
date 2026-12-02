import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface DiscoveredProjectEntry {
  path: string;
  dirName: string;
  exists: boolean;
  sessionCount: number;
  historyCount: number;
  lastActiveAt: string;
  lastPromptPreview?: string;
}

export interface DiscoveredSessionEntry {
  sessionId: string;
  projectPath: string;
  fileName: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface LocalProjectsSnapshot {
  projects: DiscoveredProjectEntry[];
  recentSessions: DiscoveredSessionEntry[];
}

const MAX_HISTORY_READ_BYTES = 2 * 1024 * 1024;

export function encodeProjectDirName(projectPath: string): string {
  const normalized = projectPath.trim().replace(/[\\/]+$/, '');
  const driveNormalized = normalized.replace(/^([A-Za-z]):/, (_, d: string) => d.toLowerCase());
  return driveNormalized.replace(/[\\/]+/g, '-');
}

function truncatePreview(text: string, maxLen = 80): string {
  const compact = text.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 3)}...`;
}

function readBoundedTailLines(filePath: string, maxBytes: number): string[] {
  const st = fs.statSync(filePath);
  if (!st.isFile() || st.size === 0) return [];
  if (st.size <= maxBytes) {
    return fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  }
  const fd = fs.openSync(filePath, 'r');
  try {
    const startOffset = st.size - maxBytes;
    const buf = Buffer.allocUnsafe(maxBytes);
    const bytesRead = fs.readSync(fd, buf, 0, maxBytes, startOffset);
    const text = buf.subarray(0, bytesRead).toString('utf8');
    const firstNewline = text.indexOf('\n');
    const trimmedText = firstNewline >= 0 ? text.slice(firstNewline + 1) : text;
    return trimmedText.split(/\r?\n/);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Strictly read-only discovery of local CodeBuddy projects & recent session transcripts.
 */
export function readLocalCodebuddyProjects(options?: {
  codebuddyDir?: string;
}): LocalProjectsSnapshot {
  const codebuddyDir = options?.codebuddyDir ?? path.join(os.homedir(), '.codebuddy');
  const historyPath = path.join(codebuddyDir, 'history.jsonl');
  const projectsRoot = path.join(codebuddyDir, 'projects');

  const historyByEncoded = new Map<
    string,
    { path: string; count: number; lastTs: number; lastPrompt?: string }
  >();

  if (fs.existsSync(historyPath)) {
    try {
      const lines = readBoundedTailLines(historyPath, MAX_HISTORY_READ_BYTES);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const item = JSON.parse(trimmed) as {
            display?: unknown;
            timestamp?: unknown;
            project?: unknown;
          };
          if (typeof item.project !== 'string' || !item.project.trim()) continue;
          const projectPath = item.project.trim();
          const encoded = encodeProjectDirName(projectPath);
          const ts = typeof item.timestamp === 'number' ? item.timestamp : 0;
          const prev = historyByEncoded.get(encoded);
          if (!prev) {
            historyByEncoded.set(encoded, {
              path: projectPath,
              count: 1,
              lastTs: ts,
              ...(typeof item.display === 'string' && item.display.trim()
                ? { lastPrompt: truncatePreview(item.display) }
                : {}),
            });
          } else {
            prev.count += 1;
            if (ts >= prev.lastTs) {
              prev.lastTs = ts;
              prev.path = projectPath;
              if (typeof item.display === 'string' && item.display.trim()) {
                prev.lastPrompt = truncatePreview(item.display);
              }
            }
          }
        } catch {
          // Ignore malformed history lines.
        }
      }
    } catch {
      // Ignore unreadable history.jsonl.
    }
  }

  const projects: DiscoveredProjectEntry[] = [];
  const recentSessions: DiscoveredSessionEntry[] = [];
  const seenEncoded = new Set<string>();

  if (fs.existsSync(projectsRoot)) {
    try {
      const entries = fs.readdirSync(projectsRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const dirName = entry.name;
        const dirPath = path.join(projectsRoot, dirName);
        const hist = historyByEncoded.get(dirName);
        seenEncoded.add(dirName);

        let sessionFiles: string[] = [];
        let latestMtime = hist?.lastTs ?? 0;
        try {
          sessionFiles = fs
            .readdirSync(dirPath)
            .filter((f) => f.endsWith('.jsonl'));
          for (const fileName of sessionFiles) {
            const fullFile = path.join(dirPath, fileName);
            try {
              const st = fs.statSync(fullFile);
              if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
              recentSessions.push({
                sessionId: fileName.replace(/\.jsonl$/, ''),
                projectPath: hist?.path ?? dirName,
                fileName,
                sizeBytes: st.size,
                updatedAt: new Date(st.mtimeMs).toISOString(),
              });
            } catch {
              // Ignore unreadable session file.
            }
          }
        } catch {
          // Ignore unreadable project directory.
        }

        const resolvedPath = hist?.path ?? dirName;
        const exists = hist?.path ? fs.existsSync(hist.path) : false;
        projects.push({
          path: resolvedPath,
          dirName,
          exists,
          sessionCount: sessionFiles.length,
          historyCount: hist?.count ?? 0,
          lastActiveAt: latestMtime > 0 ? new Date(latestMtime).toISOString() : '',
          ...(hist?.lastPrompt ? { lastPromptPreview: hist.lastPrompt } : {}),
        });
      }
    } catch {
      // Ignore unreadable projects directory.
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
      lastActiveAt: hist.lastTs > 0 ? new Date(hist.lastTs).toISOString() : '',
      ...(hist.lastPrompt ? { lastPromptPreview: hist.lastPrompt } : {}),
    });
  }

  projects.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  recentSessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return {
    projects: projects.slice(0, 40),
    recentSessions: recentSessions.slice(0, 40),
  };
}
