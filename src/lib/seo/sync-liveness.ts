/**
 * Battement de vie des collectes (`SeoSyncRun`) : règles COMMUNES aux imports Search Console et GA4.
 *
 * - Une collecte RUNNING ou RETRYING met à jour `heartbeatAt` à chaque jour (Search Console) ou tranche (GA4) écrit, et à
 *   chaque changement d'état (création, reprise, nouvelle tentative).
 * - Dernier signe de vie = `heartbeatAt`, à défaut `startedAt` (lignes antérieures à la colonne, ou collecte qui n'a rien écrit).
 * - Une collecte dont le dernier signe de vie date de moins de 30 minutes est considérée comme VIVANTE : un autre processus
 *   (le site web ou le worker) travaille, on ne démarre rien d'autre pour ce site. Au-delà, elle est ABANDONNÉE : le prochain
 *   passage la reprend (GA4) ou la clôt en échec « interrompu » puis repart de la dernière date importée (Search Console).
 * - Une longue reprise d'historique n'est donc plus abandonnée à tort tant qu'elle avance : le seuil se mesure depuis le dernier
 *   jour écrit, pas depuis le démarrage.
 */

/*
 * Règles comparées GSC / GA4 (gsc-import.ts, ga4-import.ts) — à jour au lot 4 « Données ».
 *
 * | Règle                      | Search Console (GSC)                                          | Google Analytics 4 (GA4)                                   |
 * |----------------------------|---------------------------------------------------------------|------------------------------------------------------------|
 * | Fréquence                  | tick horaire du worker ; une collecte RÉUSSIE par site et par | tick horaire ; une collecte terminée (réussie OU échouée)  |
 * |                            | jour (Europe/Paris) ; relance manuelle possible, qui ignore   | par site et par jour (Europe/Paris) ; pas de relance       |
 * |                            | cette règle (requestGscSync)                                  | manuelle                                                   |
 * | Premier passage (BACKFILL) | 16 mois, tranches de 30 jours, du plus ancien au plus récent  | 16 mois, tranches d'un mois calendaire, idem               |
 * | Ensuite (DAILY)            | 4 derniers jours disponibles (fin = avant-hier à Los Angeles) | 4 derniers jours (fin = hier à Paris)                      |
 * | Unité d'écriture           | une transaction PAR JOUR : GscRow, agrégats, puis GscDay      | une transaction PAR TRANCHE (plage remplacée en bloc)      |
 * |                            | « ALL » en dernier (marqueur de reprise)                      |                                                            |
 * | Ce qui est repris          | le lendemain du dernier GscDay « ALL » ; une collecte         | le curseur (rangeTo) de la collecte RUNNING/RETRYING, ou   |
 * |                            | abandonnée est close FAILED « interrompue », une nouvelle     | FAILED pour un BACKFILL : la même ligne SeoSyncRun est     |
 * |                            | collecte repart du marqueur                                   | réutilisée (startedAt remis à maintenant)                  |
 * | Tentatives                 | 3 par collecte ; chaque tentative recalcule la plage depuis   | 3 par collecte ; le curseur reste en mémoire               |
 * |                            | le marqueur                                                   |                                                            |
 * | Pauses entre tentatives    | 30 s puis 2 min ; l'état repasse à RUNNING après la pause     | 2 s puis 5 s ; l'état reste RETRYING jusqu'à la fin        |
 * | Battement de vie           | création, début de tranche, chaque jour écrit, chaque         | création ou reprise, chaque tranche écrite, chaque         |
 * | (heartbeatAt)              | changement d'état                                             | changement d'état                                          |
 * | Seuil d'abandon            | 30 min sans signe de vie (heartbeatAt, à défaut startedAt) :  | 30 min sans signe de vie (même règle, isRunAlive) :        |
 * |                            | en deçà « déjà en cours », au-delà abandonnée                 | en deçà « déjà en cours », au-delà reprise                 |
 * | Cooldown après un échec    | 6 h avant la relance automatique (un FAILED « interrompu » ne | jusqu'au lendemain (jour Paris) ; le BACKFILL échoué est   |
 * |                            | compte pas) ; la relance manuelle l'ignore                    | repris le lendemain à son curseur                          |
 * | Sans clé Google            | rien n'est écrit (ni collecte ni échec)                       | clé absente : rien ; clé illisible : un FAILED par site et |
 * |                            |                                                               | par jour                                                   |
 * | Au démarrage               | reconstruction des agrégats vides (ensureGscAggregates)       | rien                                                       |
 */

/** Silence maximal (ms) au-delà duquel une collecte RUNNING / RETRYING est considérée comme abandonnée. */
export const ABANDON_AFTER_MS = 30 * 60_000;

export interface RunLiveness {
  startedAt: Date;
  heartbeatAt?: Date | null;
}

/** Instant du dernier signe de vie de la collecte. */
export function lastSignOfLife(run: RunLiveness): Date {
  return run.heartbeatAt ?? run.startedAt;
}

/** La collecte (supposée RUNNING / RETRYING) a-t-elle donné signe de vie depuis moins de 30 minutes ? */
export function isRunAlive(run: RunLiveness, now: Date): boolean {
  return now.getTime() - lastSignOfLife(run).getTime() < ABANDON_AFTER_MS;
}
