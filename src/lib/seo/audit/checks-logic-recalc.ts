/**
 * Réévaluation d'un audit en tâche de fond, dans le processus web, avec coalescence (lot 2).
 *
 * Une route qui change un contrôle appelle requestReevaluation : elle répond tout de suite et le calcul continue après la
 * réponse. Par audit : un seul calcul à la fois ; les demandes reçues pendant un calcul sont fusionnées en UN recalcul
 * de plus (5 demandes pendant un calcul = 2 exécutions au total). Chaque audit a son propre état.
 * Une erreur de la tâche est journalisée sans fuite (identifiant de l'audit et nom de l'erreur seulement : jamais le
 * message brut, un chemin ou une pile) et ne remonte jamais ; l'état est nettoyé même en cas d'échec, et un échec
 * n'empêche pas le recalcul « à refaire ». Le cache des nouveaux problèmes (compare.ts) est invalidé à la fin de chaque
 * exécution, réussie ou non.
 */
import { prisma } from "@/lib/db";
import { invalidateNewIssueCounts } from "./compare";
import { reevaluateAudit } from "./checks-run";

type RecalcState = { again: boolean; done: Promise<void> };

const states = new Map<string, RecalcState>();

function errorName(e: unknown): string {
  return e instanceof Error && /^[A-Za-z0-9_]{1,60}$/.test(e.name) ? e.name : "Erreur";
}

async function runLoop(auditId: string, state: RecalcState): Promise<void> {
  try {
    do {
      state.again = false;
      try {
        await reevaluateAudit(auditId);
      } catch (e) {
        // Message fixe : le détail technique (base de données, chemin, pile) ne sort pas dans les journaux.
        console.error(`[audit] Réévaluation en tâche de fond échouée (audit ${auditId}, ${errorName(e)}).`);
      } finally {
        try {
          invalidateNewIssueCounts(auditId);
        } catch {
          // l'invalidation ne doit jamais faire échouer la boucle
        }
      }
    } while (state.again);
  } finally {
    states.delete(auditId);
  }
}

/** Lance la réévaluation de l'audit sans l'attendre ; fusionne les demandes reçues pendant un calcul en un seul recalcul. */
export function scheduleReevaluation(auditId: string): void {
  const running = states.get(auditId);
  if (running) {
    running.again = true;
    return;
  }
  const state: RecalcState = { again: false, done: Promise.resolve() };
  states.set(auditId, state);
  state.done = runLoop(auditId, state);
}

/** Vrai tant qu'un calcul tourne ou qu'un recalcul est en attente pour cet audit. */
export function isRecalculating(auditId: string): boolean {
  return states.has(auditId);
}

/** Dernier audit terminé et non purgé du site ; lance sa réévaluation en tâche de fond et répond immédiatement. */
export async function requestReevaluation(siteId: string): Promise<{ auditId: string | null; recalculating: boolean }> {
  const audit = await prisma.siteAudit.findFirst({
    where: { siteId, status: "SUCCESS", detailsPurgedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (!audit) return { auditId: null, recalculating: false };
  scheduleReevaluation(audit.id);
  return { auditId: audit.id, recalculating: true };
}

/** Pour les tests : attend qu'aucun calcul ne soit en cours ni en attente. */
export async function waitForRecalculations(): Promise<void> {
  while (states.size > 0) await Promise.all([...states.values()].map((s) => s.done));
}
