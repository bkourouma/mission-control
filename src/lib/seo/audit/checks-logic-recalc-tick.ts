/**
 * Traitement des demandes de réévaluation (lot 2), exécuté par le WORKER (jamais par le processus web).
 * Voir le flux en tête de checks-logic-recalc.ts.
 *
 * Journalisation sans fuite : identifiant de l'audit et nom de l'erreur seulement (jamais le message brut,
 * un chemin ou une pile). Rien ne remonte : une erreur d'un audit n'empêche pas le suivant.
 */
import { prisma } from "@/lib/db";
import { reevaluateAudit } from "./checks-run";

function errorName(e: unknown): string {
  return e instanceof Error && /^[A-Za-z0-9_]{1,60}$/.test(e.name) ? e.name : "Erreur";
}

/** Nombre d'échecs consécutifs tolérés (erreurs transitoires) avant d'abandonner la demande de réévaluation d'un audit. */
export const MAX_REEVALUATION_FAILURES = 3;

/** Échecs consécutifs par audit, en mémoire du worker (remis à zéro à chaque succès ou abandon). */
const failures = new Map<string, number>();

/** Pour les tests : efface le compteur d'échecs. */
export function resetReevaluationFailures(): void {
  failures.clear();
}

/** Erreur qui ne se réglera pas en réessayant : audit introuvable ou détail purgé entre-temps. */
function isPermanentFailure(e: unknown): boolean {
  const m = e instanceof Error ? e.message : "";
  return m.includes("introuvable") || m.includes("n'est plus conservé");
}

/** Remet la demande à nul seulement si elle porte encore la valeur mémorisée (sinon une demande plus récente est conservée). */
async function clearRequest(auditId: string, requestedAt: Date): Promise<void> {
  await prisma.siteAudit.updateMany({ where: { id: auditId, reevaluateRequestedAt: requestedAt }, data: { reevaluateRequestedAt: null } });
}

async function handleOne(audit: { id: string; status: string; detailsPurgedAt: Date | null; reevaluateRequestedAt: Date | null }): Promise<boolean> {
  const requestedAt = audit.reevaluateRequestedAt;
  if (!requestedAt) return false;
  if (audit.status !== "SUCCESS") {
    await clearRequest(audit.id, requestedAt);
    console.warn(`[audit] Réévaluation abandonnée : l'audit ${audit.id} n'est pas terminé.`);
    return false;
  }
  if (audit.detailsPurgedAt) {
    await clearRequest(audit.id, requestedAt);
    console.warn(`[audit] Réévaluation abandonnée : le détail de l'audit ${audit.id} est purgé.`);
    return false;
  }
  try {
    await reevaluateAudit(audit.id);
    failures.delete(audit.id);
  } catch (e) {
    // Message fixe : le détail technique (base de données, chemin, pile) ne sort pas dans les journaux.
    console.error(`[audit] Réévaluation échouée (audit ${audit.id}, ${errorName(e)}).`);
    if (!isPermanentFailure(e)) {
      // Erreur transitoire (base occupée…) : la demande est CONSERVÉE et reprise au tick suivant, jusqu'à MAX_REEVALUATION_FAILURES
      // échecs consécutifs ; ensuite elle est abandonnée avec une ligne claire (compteur en mémoire du worker, par audit).
      const n = (failures.get(audit.id) ?? 0) + 1;
      if (n < MAX_REEVALUATION_FAILURES) {
        failures.set(audit.id, n);
        return true;
      }
      console.error(`[audit] Réévaluation abandonnée après ${n} échecs consécutifs : l'audit ${audit.id} garde ses problèmes précédents.`);
    }
    failures.delete(audit.id);
  }
  await clearRequest(audit.id, requestedAt);
  return true;
}

/**
 * Traite, l'un après l'autre, les audits dont la réévaluation est demandée (la plus ancienne demande d'abord).
 * Renvoie le nombre d'audits réévalués (tentés). Ne lève jamais.
 */
export async function runReevaluationTick(): Promise<number> {
  let processed = 0;
  try {
    const pending = await prisma.siteAudit.findMany({
      where: { reevaluateRequestedAt: { not: null } },
      orderBy: [{ reevaluateRequestedAt: "asc" }, { id: "asc" }],
      select: { id: true, status: true, detailsPurgedAt: true, reevaluateRequestedAt: true },
    });
    for (const audit of pending) {
      try {
        if (await handleOne(audit)) processed += 1;
      } catch (e) {
        console.error(`[audit] Traitement de la demande de réévaluation échoué (audit ${audit.id}, ${errorName(e)}).`);
      }
    }
  } catch (e) {
    console.error(`[audit] Lecture des demandes de réévaluation échouée (${errorName(e)}).`);
  }
  return processed;
}
