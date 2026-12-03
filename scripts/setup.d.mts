export function parseArgs(argv: string[]): {
  uninstall: boolean;
  skipBuild: boolean;
  skipPlugin: boolean;
  skipWidget: boolean;
  noWatcher: boolean;
  forceAsar: boolean;
  appDir?: string;
  appAsar?: string;
};
export function detectRunningAntigravityTarget(): {
  exePath: string;
  asarPath: string;
  commandLine: string;
  launcherParentName: string;
  launcherParentPath: string;
} | null;
export function resolveTargetPaths(options?: {
  appAsar?: string;
  appDir?: string;
  homeDir?: string;
}): {
  asarPath: string | null;
  exePath: string;
  liveTarget: ReturnType<typeof detectRunningAntigravityTarget>;
};
export function cleanupResidualStateFiles(options?: {
  dataDir?: string;
  asarPath?: string;
  removeBackup?: boolean;
}): string[];
export function uninstallWidget(options?: {
  appAsar?: string;
  appDir?: string;
  homeDir?: string;
}): {
  restored: boolean;
  asarPath: string | null;
  cleaned: string[];
  coexisting?: string[];
};
