import type { GlobalPolicyResponse } from "../types";
import type { ImmediateAction } from "./logic";

/** Écritures de l'écran : les actions immédiates et l'enregistrement du formulaire. */
export type PolicyRequest = ImmediateAction | "save";
export type PendingRequests = ReadonlySet<PolicyRequest>;

const EXCLUSIVE: PolicyRequest[] = ["relight", "suspendMerge", "resumeMerge"];

/**
 * « Tout couper » est un arrêt d'urgence : seule sa propre demande en cours l'empêche de partir. Les autres actions
 * immédiates partent une à la fois, et jamais pendant un « Tout couper ». L'enregistrement n'attend que lui-même.
 */
export function canSend(pending: PendingRequests, request: PolicyRequest): boolean {
  if (request === "cut" || request === "save") return !pending.has(request);
  return !pending.has("cut") && !EXCLUSIVE.some((r) => pending.has(r));
}

/** État du bouton d'une action : `busy` = sa demande attend sa réponse ; `blocked` = une autre demande l'empêche de partir. */
export function buttonState(pending: PendingRequests, action: ImmediateAction | null): { busy: boolean; blocked: boolean } {
  if (!action) return { busy: false, blocked: false };
  const busy = pending.has(action);
  return { busy, blocked: !busy && !canSend(pending, action) };
}

/**
 * Suit les écritures en cours. Chaque réponse contient TOUS les réglages : quand deux demandes se croisent, la dernière arrivée
 * n'est pas forcément la plus récente. Une réponse n'est donc affichée directement que si aucune autre demande ne l'a
 * croisée, et l'état est relu depuis le serveur à la fin de chaque demande, réussie ou non. Exception : une coupure réussie est
 * toujours affichée, même si la relecture échoue ensuite.
 */
export function createPolicyRequests() {
  let pending: PendingRequests = new Set();
  let sent = 0;
  const listeners = new Set<() => void>();
  const update = (change: (next: Set<PolicyRequest>) => void) => {
    const next = new Set(pending);
    change(next);
    pending = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    pending: () => pending,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Envoie la demande ; faux si elle ne peut pas partir (rien n'est envoyé). `call` affiche lui-même son échec. */
    async send<T>(request: PolicyRequest, call: () => Promise<T>, { apply, reread }: { apply: (res: T, crossed: boolean) => void; reread: () => void }): Promise<boolean> {
      if (!canSend(pending, request)) return false;
      const alone = pending.size === 0;
      const rank = ++sent;
      update((next) => next.add(request));
      try {
        const res = await call();
        const crossed = !alone || rank !== sent;
        if (!crossed || request === "cut") apply(res, crossed);
      } catch {
        // Déjà affiché par `call`.
      } finally {
        update((next) => next.delete(request));
        reread();
      }
      return true;
    },
  };
}

/** Une seule instance, hors de l'écran : quitter la page puis y revenir garde les demandes en attente et l'ordre des réponses. */
export const policyRequests = createPolicyRequests();

/** Réponse d'une coupure croisée par une autre demande : seul ce qui dit « coupé » en est repris, le reste attend la relecture. */
export function withCut(current: GlobalPolicyResponse | undefined, cut: GlobalPolicyResponse): GlobalPolicyResponse {
  if (!current) return cut;
  return { ...current, state: cut.state, mergeState: cut.mergeState, sites: cut.sites, policy: { ...current.policy, enabled: cut.policy.enabled } };
}
