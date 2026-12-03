export const AGY_BUDDY_BEGIN: string;
export const AGY_BUDDY_END: string;
export function parseLoopbackOrigin(raw: unknown): { origin: string; port: number } | null;
export function createSidecarLifecycleManager(deps: Record<string, unknown>): {
  readRuntime: () => { origin: string; port: number; pid: number | null } | null;
  cleanupStaleRuntime: () => boolean;
  probeHealth: (rt: { origin: string; port: number; pid?: number | null } | null) => Promise<boolean>;
  killOwnedSidecar: () => void;
  ensureSidecarRunning: () => Promise<{ origin: string; port: number; pid: number | null }>;
  getBootToken: (rt: { origin: string; port: number }) => Promise<string>;
  callSidecarApi: (method: string, reqPath: string, bodyObj?: unknown) => Promise<{ origin: string; data: Record<string, unknown> }>;
  resetTokenCache: () => void;
};
export function getWidgetFingerprint(): {
  version: string;
  buildHash: string;
  label: string;
};
export function createDockController(deps: Record<string, unknown>): {
  fingerprint: { version: string; buildHash: string; label: string };
  boot: () => void;
  dispose: () => void;
  mountControls: () => void;
  mountGlobalListeners: () => void;
  setOpen: (nextOpen: boolean) => boolean;
  toggleOpen: () => boolean;
  isOpen: () => boolean;
  getOpenToken: () => number;
  getState: () => {
    isOpen: boolean;
    openToken: number;
    loading: boolean;
    error: string;
    badgeError: string;
    hasOverview: boolean;
    badge: { running: number; total: number; defaultModel: string };
  };
  refreshOverview: (opts?: Record<string, unknown>) => Promise<void>;
  refreshBadge: () => Promise<void>;
};
export function buildMainBridgeBlock(): string;
export function buildPreloadWidgetBlock(): string;
export function buildDockWidgetScript(): string;
