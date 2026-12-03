export function resolveDataDir(homeDir?: string): string;
export function resolvePluginDir(homeDir?: string): string;
export function sha256File(filePath: string): string;
export function writeJsonAtomic(filePath: string, payload: unknown): void;
export function readLauncherTarget(options?: {
  dataDir?: string;
  homeDir?: string;
  asarPath?: string;
  exePath?: string;
}): {
  dataDir: string;
  targetFile: string;
  asarPath: string;
  exePath: string;
  saved: Record<string, unknown>;
};
export function applyStagedWithAudit(options?: {
  dataDir?: string;
  homeDir?: string;
  asarPath?: string;
  exePath?: string;
  mode?: string;
}): {
  status: string;
  appliedAt: string;
  mode: string;
  asarPath: string;
  oldSha256?: string;
  newSha256?: string;
  shaVerified?: boolean;
  stagedRemoved?: boolean;
  error?: string;
};
export function launchTargetDetached(exePath: string, passArgs?: string[]): number | null;
