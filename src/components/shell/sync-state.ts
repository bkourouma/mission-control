/** État de la synchronisation des messages (logique pure, testée dans sync-state.test.ts). */

/** Une synchro plus vieille que ça (sur un compte actif) suggère que la synchronisation est arrêtée. */
export const STALE_MS = 5 * 60_000;

export interface SyncAccount {
  enabled: boolean;
  demo?: boolean;
  lastSyncAt: string | null;
}

export interface SyncState {
  /** `none` : aucun compte réel actif, rien à dire. */
  status: "none" | "ok" | "stale";
  lastSync: string | null;
}

export function syncState(accounts: readonly SyncAccount[], now: number): SyncState {
  // Les comptes de démo n'ont pas de vraie synchro : ils ne déclenchent pas l'alerte.
  const active = accounts.filter((a) => a.enabled && !a.demo);
  const lastSync = active.map((a) => a.lastSyncAt).filter((d): d is string => !!d).sort().pop() ?? null;
  if (active.length === 0) return { status: "none", lastSync };
  const stale = !lastSync || now - new Date(lastSync).getTime() > STALE_MS;
  return { status: stale ? "stale" : "ok", lastSync };
}

/** `since` : ancienneté déjà formatée (« il y a 3 heures »), ou null s'il n'y a jamais eu de synchro. */
export function staleMessage(since: string | null): string {
  const detail = since ? `dernière synchro ${since}` : "aucune synchro pour l'instant";
  return `Les nouveaux messages n'arrivent plus (${detail}). Prévenez la personne qui gère le serveur.`;
}
