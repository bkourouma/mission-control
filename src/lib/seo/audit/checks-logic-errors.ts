/**
 * Compteur des exceptions de contrôle neutralisées pendant une évaluation (lot 2). Un contrôle qui lève est ignoré pour
 * la page (l'audit n'échoue jamais à cause d'un contrôle) ; au lieu de se taire, le moteur compte et émet UN SEUL
 * avertissement récapitulatif par audit : identifiants de contrôles et nombres, jamais de donnée de page.
 */
import type { CheckErrorCounter } from "./checks-logic-types";

export function createCheckErrorCounter(): CheckErrorCounter {
  const counts = new Map<string, number>();
  return {
    record(checkId) {
      counts.set(checkId, (counts.get(checkId) ?? 0) + 1);
    },
    summary() {
      return [...counts.entries()].map(([checkId, count]) => ({ checkId, count })).sort((a, b) => b.count - a.count || a.checkId.localeCompare(b.checkId));
    },
    warnIfAny(auditId) {
      const s = this.summary();
      if (s.length === 0) return;
      const detail = s.map((x) => `${x.checkId} (${x.count})`).join(", ");
      console.warn(`[audit] ${auditId} : des contrôles ont échoué et ont été ignorés : ${detail}.`);
    },
  };
}
