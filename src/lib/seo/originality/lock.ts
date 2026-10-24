/**
 * Verrou en mémoire : une seule analyse d'originalité à la fois par texte.
 * Le contrôle et la pose du verrou se font dans la même tâche synchrone (aucun `await` entre les deux).
 */
import { OriginalityHttpError } from "./errors";

interface OriginalityRegistry {
  /** Textes dont une analyse est en cours dans ce processus. */
  locked: Set<string>;
}

/** Clé du registre sur `globalThis` : un module rechargé ou dupliqué doit voir les mêmes verrous. */
export const ORIGINALITY_REGISTRY_KEY = "__accDashboardSeoOriginalityRegistry";

function getRegistry(): OriginalityRegistry {
  const g = globalThis as unknown as Record<string, Partial<OriginalityRegistry> | undefined>;
  const reg = (g[ORIGINALITY_REGISTRY_KEY] ??= {});
  // Complète un registre posé par une version antérieure du module.
  reg.locked ??= new Set();
  return reg as OriginalityRegistry;
}

const registry = getRegistry();

export const isDocumentLocked = (documentId: string): boolean => registry.locked.has(documentId);

/** Pose le verrou du texte ou lève 409 `run_running`. Renvoie la libération (idempotente). */
export function acquireDocumentLock(documentId: string): () => void {
  if (registry.locked.has(documentId)) {
    throw new OriginalityHttpError(409, "Une analyse d'originalité est déjà en cours pour ce texte.", "run_running");
  }
  registry.locked.add(documentId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    registry.locked.delete(documentId);
  };
}

/** Exécute `fn` sous verrou ; le verrou est libéré dans tous les cas. */
export async function withDocumentLock<T>(documentId: string, fn: () => Promise<T>): Promise<T> {
  const release = acquireDocumentLock(documentId);
  try {
    return await fn();
  } finally {
    release();
  }
}
