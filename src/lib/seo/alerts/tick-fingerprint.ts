/**
 * Empreinte d'un site pour le tour d'évaluation des alertes SEO. TypeScript pur : l'empreinte résume, à partir de quelques
 * agrégats peu coûteux, tout ce qui peut faire changer le résultat des évaluateurs. Tant qu'elle ne change pas, le site
 * n'est pas réévalué.
 */

/** Ce qui peut changer le résultat d'une évaluation (chaque champ vient d'une requête d'agrégat). */
export interface FingerprintParts {
  /**
   * Dernière semaine de relevé de positions (lundi, AAAA-MM-JJ) et nombre de relevés de cette semaine : le nombre bouge à
   * mesure que la collecte de la semaine progresse. Les lectures sont bornées à cette semaine (index siteId, semaine).
   */
  lastRankWeek: string | null;
  lastRankWeekChecks: number;
  /** Dernière écriture parmi les relevés de cette semaine : un relevé refait sur place change l'empreinte. */
  lastRankCheckAt: Date | null;
  /** Dernière confirmation `:cf` parmi les relevés de cette semaine : une confirmation réévalue aussitôt les alertes. */
  lastRankConfirmedAt?: Date | null;
  /** Répartition des statuts de collecte et confirmation de la semaine courante (`status:confirmStatus:count,...`). */
  lastRankStatusSummary?: string | null;
  /** Dernier audit terminé avec succès : identifiant et fin. */
  lastAuditId: string | null;
  lastAuditFinishedAt: Date | null;
  /** Dernier jour Search Console importé (AAAA-MM-JJ). */
  lastGscDate: string | null;
  /**
   * Fin du dernier import Search Console réussi : un import qui ne reçoit aucune ligne (chute du trafic à zéro) ne change
   * pas `lastGscDate` mais peut rendre un jour jugeable (voir anomaly.ts). Facultatif : absent, rien ne change.
   */
  lastGscSyncAt?: Date | null;
  /** Dernière modification des réglages d'alertes du site (null = aucune ligne). */
  settingsUpdatedAt: Date | null;
  /** Règles personnalisées : nombre et dernière modification. */
  ruleCount: number;
  rulesUpdatedAt: Date | null;
  /** Dernière modification d'un mot-clé suivi. */
  keywordsUpdatedAt: Date | null;
  competitorCount: number;
  /** Jour courant (AAAA-MM-JJ) : le récapitulatif et les semaines Search Console se réévaluent à minuit. */
  today: string;
}

/** Jour local au format AAAA-MM-JJ. */
export function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const t = (d: Date | null): number | null => (d ? d.getTime() : null);

/** Texte stable : deux jeux d'agrégats identiques donnent la même empreinte. */
export function buildFingerprint(p: FingerprintParts): string {
  return JSON.stringify([
    p.lastRankWeek,
    p.lastRankWeekChecks,
    t(p.lastRankCheckAt),
    t(p.lastRankConfirmedAt ?? null),
    p.lastRankStatusSummary ?? null,
    p.lastAuditId,
    t(p.lastAuditFinishedAt),
    p.lastGscDate,
    t(p.lastGscSyncAt ?? null),
    t(p.settingsUpdatedAt),
    p.ruleCount,
    t(p.rulesUpdatedAt),
    t(p.keywordsUpdatedAt),
    p.competitorCount,
    p.today,
  ]);
}
