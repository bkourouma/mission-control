/**
 * Verrou en mémoire : une seule analyse des pages à la fois par site, et registre des analyses actives de ce processus
 * (drapeau d'annulation). Le contrôle et la pose du verrou se font dans la même tâche synchrone (aucun `await` entre les deux).
 */
import { PageScanHttpError } from "./errors";

interface ActiveScan {
  siteId: string;
  canceled: boolean;
}

interface PageScanRegistry {
  /** Sites dont une analyse est en cours (ou en démarrage) dans ce processus. */
  locked: Set<string>;
  /** Analyses actives de ce processus, par identifiant. */
  active: Map<string, ActiveScan>;
}

/** Clé du registre sur `globalThis` : un module rechargé ou dupliqué doit voir les mêmes verrous. */
export const PAGE_SCAN_REGISTRY_KEY = "__accDashboardSeoPageScanRegistry";

function getRegistry(): PageScanRegistry {
  const g = globalThis as unknown as Record<string, Partial<PageScanRegistry> | undefined>;
  const reg = (g[PAGE_SCAN_REGISTRY_KEY] ??= {});
  reg.locked ??= new Set();
  reg.active ??= new Map();
  return reg as PageScanRegistry;
}

const registry = getRegistry();

export const isSiteScanLocked = (siteId: string): boolean => registry.locked.has(siteId);

/** Pose le verrou du site ou lève 409 `scan_running`. Renvoie la libération (idempotente). */
export function acquireSiteScanLock(siteId: string): () => void {
  if (registry.locked.has(siteId)) {
    throw new PageScanHttpError(409, "Une analyse d'originalité des pages est déjà en cours pour ce site.", "scan_running");
  }
  registry.locked.add(siteId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    registry.locked.delete(siteId);
  };
}

export interface ActiveScanHandle {
  isCanceled(): boolean;
  /** Retire l'analyse du registre (idempotent). */
  release(): void;
}

/** Inscrit une analyse active de ce processus. */
export function registerActiveScan(scanId: string, siteId: string): ActiveScanHandle {
  const entry: ActiveScan = { siteId, canceled: false };
  registry.active.set(scanId, entry);
  return {
    isCanceled: () => entry.canceled,
    release: () => {
      if (registry.active.get(scanId) === entry) registry.active.delete(scanId);
    },
  };
}

/** Pose le drapeau d'annulation ; renvoie false si l'analyse n'est pas active dans ce processus. */
export function requestScanCancel(scanId: string): boolean {
  const entry = registry.active.get(scanId);
  if (!entry) return false;
  entry.canceled = true;
  return true;
}

export const isScanActive = (scanId: string): boolean => registry.active.has(scanId);

/** Identifiants des analyses actives de ce site dans ce processus. */
export function activeScanIds(siteId: string): string[] {
  return [...registry.active.entries()].filter(([, e]) => e.siteId === siteId).map(([id]) => id);
}
