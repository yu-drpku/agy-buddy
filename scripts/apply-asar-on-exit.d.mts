export function waitAndApplyOnExit(options?: {
  asarPath?: string;
  dataDir?: string;
  homeDir?: string;
  pollMs?: number;
  maxWaitMs?: number;
  isProcessAlive?: () => Promise<boolean>;
}): Promise<{
  status: string;
  asarPath?: string;
  newSha256?: string;
  shaVerified?: boolean;
  error?: string;
}>;
