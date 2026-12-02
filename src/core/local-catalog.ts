import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface ModelPromotionInfo {
  id: string;
  label: string;
  color?: string;
  discountedCredits?: string;
  factor?: number;
  validFrom?: string;
  validUntil?: string;
  active: boolean;
  textZh?: string;
}

export interface DynamicModelEntry {
  id: string;
  name: string;
  vendor?: string;
  cliSupported: boolean;
  creditsText?: string;
  baseMultiplier: number | null;
  effectiveMultiplier: number | null;
  effectiveCreditsLabel: string;
  promotion?: ModelPromotionInfo;
  maxInputTokens?: number;
  maxOutputTokens?: number;
  supportsImages?: boolean;
  supportsToolCall?: boolean;
}

export interface DynamicModelCatalog {
  source: 'codebuddy-cache' | 'workbuddy-cache' | 'cli-help-fallback';
  syncedAt: string | null;
  cacheFileCount: number;
  models: DynamicModelEntry[];
  activePromotions: ModelPromotionInfo[];
}

const MAX_INFO_FILE_BYTES = 2 * 1024 * 1024;
const MEDIA_ONLY_TAGS = new Set([
  'text-to-image',
  'image-to-image',
  'text-to-video',
  'image-to-video',
]);

export function parseCreditMultiplier(creditsText?: string): number | null {
  if (!creditsText || typeof creditsText !== 'string') return null;
  const trimmed = creditsText.trim();
  const match = trimmed.match(
    /^(?:x\s*([0-9]+(?:\.[0-9]+)?)(?:\s*credits?)?|([0-9]+(?:\.[0-9]+)?)\s*x)$/i,
  );
  const rawNum = match?.[1] ?? match?.[2];
  if (!rawNum) return null;
  const parsed = Number(rawNum);
  return Number.isFinite(parsed) ? parsed : null;
}

function asRecord(val: unknown): Record<string, unknown> | undefined {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : undefined;
}

interface ParsedCatalogCandidate {
  source: 'codebuddy-cache' | 'workbuddy-cache';
  tsMs: number;
  data: Record<string, unknown>;
}

function scanStorageForCatalog(
  baseDir: string,
  source: 'codebuddy-cache' | 'workbuddy-cache',
): { candidates: ParsedCatalogCandidate[]; fileCount: number } {
  const storageDir = path.join(baseDir, 'local_storage');
  if (!fs.existsSync(storageDir)) {
    return { candidates: [], fileCount: 0 };
  }

  let files: string[];
  try {
    files = fs.readdirSync(storageDir).filter((name) => name.endsWith('.info'));
  } catch {
    return { candidates: [], fileCount: 0 };
  }

  const candidates: ParsedCatalogCandidate[] = [];
  for (const name of files) {
    const fullPath = path.join(storageDir, name);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size > MAX_INFO_FILE_BYTES || stat.size < 20) continue;
      const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      const item = asRecord(Array.isArray(parsed) ? parsed[0] : parsed);
      const data = asRecord(item?.data);
      if (!data || !Array.isArray(data.models)) continue;
      const tsMs = typeof item?.ts === 'number' && Number.isFinite(item.ts) ? item.ts : stat.mtimeMs;
      candidates.push({ source, tsMs, data });
    } catch {
      // Ignore malformed or unrelated local_storage files.
    }
  }

  return { candidates, fileCount: files.length };
}

function isPromotionActive(schedule: Record<string, unknown> | undefined, nowMs: number): boolean {
  if (!schedule) return true;
  const from = typeof schedule.validFrom === 'string' ? Date.parse(schedule.validFrom) : NaN;
  const until = typeof schedule.validUntil === 'string' ? Date.parse(schedule.validUntil) : NaN;
  if (Number.isFinite(from) && nowMs < from) return false;
  if (Number.isFinite(until) && nowMs > until) return false;
  return true;
}

function formatMultiplierLabel(val: number): string {
  if (val === 0) return '0x 免费';
  return `${val.toFixed(2)}x`;
}

/**
 * Dynamically scans local CodeBuddy / WorkBuddy cache files (without hardcoding hashed filenames
 * and without exposing any userId/secret fields) to build a real-time model & multiplier catalog.
 */
export function readDynamicModelCatalog(
  cliHelpModels: string[] = [],
  options?: { codebuddyDir?: string; workbuddyDir?: string; nowMs?: number },
): DynamicModelCatalog {
  const codebuddyDir = options?.codebuddyDir ?? path.join(os.homedir(), '.codebuddy');
  const workbuddyDir = options?.workbuddyDir ?? path.join(os.homedir(), '.workbuddy');
  const nowMs = options?.nowMs ?? Date.now();

  const cbScan = scanStorageForCatalog(codebuddyDir, 'codebuddy-cache');
  const wbScan = scanStorageForCatalog(workbuddyDir, 'workbuddy-cache');
  const totalFileCount = cbScan.fileCount + wbScan.fileCount;

  const allCandidates = [...cbScan.candidates, ...wbScan.candidates].sort(
    (a, b) => b.tsMs - a.tsMs,
  );

  if (allCandidates.length === 0) {
    const fallbackModels: DynamicModelEntry[] = [...new Set(cliHelpModels)].map((id) => ({
      id,
      name: id,
      cliSupported: true,
      baseMultiplier: id.endsWith('-free') ? 0 : null,
      effectiveMultiplier: id.endsWith('-free') ? 0 : null,
      effectiveCreditsLabel: id.endsWith('-free') ? '0x 免费' : '实时倍率未知',
    }));
    return {
      source: 'cli-help-fallback',
      syncedAt: null,
      cacheFileCount: totalFileCount,
      models: fallbackModels,
      activePromotions: [],
    };
  }

  const best = allCandidates[0];
  const cliSet = new Set<string>(cliHelpModels);
  if (Array.isArray(best.data.agents)) {
    for (const agentRaw of best.data.agents) {
      const agent = asRecord(agentRaw);
      if (agent?.name === 'cli' && Array.isArray(agent.models)) {
        for (const mId of agent.models) {
          if (typeof mId === 'string' && mId.trim()) {
            cliSet.add(mId.trim());
          }
        }
      }
    }
  }

  const promoByModel = new Map<string, ModelPromotionInfo>();
  const activePromotions: ModelPromotionInfo[] = [];

  if (Array.isArray(best.data.modelPromotions)) {
    for (const promoRaw of best.data.modelPromotions) {
      const promo = asRecord(promoRaw);
      if (!promo || promo.enabled === false) continue;
      const schedule = asRecord(promo.schedule);
      const active = isPromotionActive(schedule, nowMs);
      const badge = asRecord(promo.badge);
      const discount = asRecord(promo.discount);
      const hover = asRecord(promo.hover);
      const modelIds = Array.isArray(promo.modelIds)
        ? promo.modelIds.filter((x): x is string => typeof x === 'string')
        : [];
      const info: ModelPromotionInfo = {
        id: typeof promo.id === 'string' ? promo.id : 'promo',
        label: typeof badge?.label === 'string' ? badge.label : '优惠活动',
        ...(typeof badge?.color === 'string' ? { color: badge.color } : {}),
        ...(typeof discount?.discountedCredits === 'string'
          ? { discountedCredits: discount.discountedCredits }
          : {}),
        ...(typeof discount?.factor === 'number' ? { factor: discount.factor } : {}),
        ...(typeof schedule?.validFrom === 'string' ? { validFrom: schedule.validFrom } : {}),
        ...(typeof schedule?.validUntil === 'string' ? { validUntil: schedule.validUntil } : {}),
        active,
        ...(typeof hover?.textZh === 'string' ? { textZh: hover.textZh } : {}),
      };
      if (active) activePromotions.push(info);
      for (const mId of modelIds) {
        if (active || !promoByModel.has(mId)) {
          promoByModel.set(mId, info);
        }
      }
    }
  }

  const seenIds = new Set<string>();
  const models: DynamicModelEntry[] = [];

  for (const modelRaw of best.data.models as unknown[]) {
    const m = asRecord(modelRaw);
    if (!m || typeof m.id !== 'string' || !m.id.trim()) continue;
    const id = m.id.trim();
    if (seenIds.has(id)) continue;

    const tags = Array.isArray(m.tags)
      ? m.tags.filter((t): t is string => typeof t === 'string')
      : [];
    const cliSupported = cliSet.has(id);
    if (!cliSupported && tags.some((t) => MEDIA_ONLY_TAGS.has(t))) {
      continue;
    }

    seenIds.add(id);
    const creditsText = typeof m.credits === 'string' ? m.credits : undefined;
    const baseMultiplier = parseCreditMultiplier(creditsText);
    const promo = promoByModel.get(id);

    let effectiveMultiplier = baseMultiplier;
    let effectiveCreditsLabel =
      baseMultiplier !== null ? formatMultiplierLabel(baseMultiplier) : '实时倍率未知';

    if (promo?.active) {
      if (promo.factor === 0 || promo.discountedCredits === '0x') {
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
      name: typeof m.name === 'string' && m.name.trim() ? m.name.trim() : id,
      ...(typeof m.vendor === 'string' ? { vendor: m.vendor } : {}),
      cliSupported,
      ...(creditsText ? { creditsText } : {}),
      baseMultiplier,
      effectiveMultiplier,
      effectiveCreditsLabel,
      ...(promo ? { promotion: promo } : {}),
      ...(typeof m.maxInputTokens === 'number' ? { maxInputTokens: m.maxInputTokens } : {}),
      ...(typeof m.maxOutputTokens === 'number' ? { maxOutputTokens: m.maxOutputTokens } : {}),
      ...(typeof m.supportsImages === 'boolean' ? { supportsImages: m.supportsImages } : {}),
      ...(typeof m.supportsToolCall === 'boolean' ? { supportsToolCall: m.supportsToolCall } : {}),
    });
  }

  // Ensure any CLI-help model missing from local_storage cache is still listed.
  for (const helpId of cliSet) {
    if (seenIds.has(helpId)) continue;
    seenIds.add(helpId);
    models.push({
      id: helpId,
      name: helpId,
      cliSupported: true,
      baseMultiplier: helpId.endsWith('-free') ? 0 : null,
      effectiveMultiplier: helpId.endsWith('-free') ? 0 : null,
      effectiveCreditsLabel: helpId.endsWith('-free') ? '0x 免费' : '实时倍率未知',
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
    activePromotions,
  };
}
