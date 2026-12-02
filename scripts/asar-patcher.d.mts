export interface AsarIntegrity {
  algorithm: string;
  hash: string;
  blockSize: number;
  blocks: string[];
}

export interface AsarArchive {
  header: { files: Record<string, unknown> };
  packedDataMap: Map<string, Buffer>;
}

export function computeAsarIntegrity(buf: Buffer): AsarIntegrity;
export function findAntigravityAppAsar(options?: {
  appDir?: string;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
}): string | null;
export function readAsarArchive(asarPath: string): AsarArchive;
export function getAsarEntryText(archive: AsarArchive, relPath: string): string | null;
export function setAsarEntryText(archive: AsarArchive, relPath: string, text: string): void;
export function writeAsarArchive(
  asarPath: string,
  archive: AsarArchive,
  options?: { createBackup?: boolean },
): void;
export function stageAsarArchive(
  asarPath: string,
  archive: AsarArchive,
  options?: { createBackup?: boolean },
): { stagedPath: string; originalMtimeMs: number };
export function applyStagedAsar(
  asarPath: string,
  stagedPath: string,
  expectedMtimeMs?: number,
): { applied: boolean; reason?: string };
export function upsertMarkedBlock(
  sourceText: string,
  beginMarker: string,
  endMarker: string,
  blockBody: string,
): string;
export function removeMarkedBlock(
  sourceText: string,
  beginMarker: string,
  endMarker: string,
): string;
