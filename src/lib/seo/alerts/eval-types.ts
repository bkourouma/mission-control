/**
 * Types communs du moteur d'évaluation des alertes SEO : ce que produit chaque évaluateur (positions, Search Console, audit,
 * sonde des pages) et ce que consomme l'enregistrement (`store.ts`). TypeScript pur : aucun import de Prisma ni de Node.
 *
 * Principe : chaque évaluateur calcule les situations VRAIES maintenant (`candidates`) et indique quelles alertes déjà
 * ouvertes restent vraies sans changement (`keepKeys`). Tout le reste des alertes ouvertes du même type est résolu
 * automatiquement par `reconcileAlerts` (store.ts). Un évaluateur ne touche jamais à la base en écriture.
 */
import type { AlertDetail, AlertDetailValue, AlertSeverity, AlertStatus, ResolvedCause, SeoAlertKind, SeoAlertRuleDto, SiteAlertSettings } from "./types";

/** Situation vraie maintenant, prête à être enregistrée. `dedupKey` vient des fonctions `*Key` du contrat. */
export interface AlertCandidate {
  dedupKey: string;
  kind: SeoAlertKind;
  /** Mot-clé, page ou contrôle concerné (texte court, sans secret). */
  subject: string;
  /** Phrase française courte, sans secret ni donnée personnelle. */
  title: string;
  detail: AlertDetail;
  severity: AlertSeverity;
  /** Règle personnalisée à l'origine de l'alerte (kind « custom » seulement). */
  ruleId?: string | null;
  /**
   * Vrai si le candidat repose sur un relevé `SUSPECT` ou non confirmé (ex. chute brutale sur un seul relevé ou salve
   * non confirmée sur 2 relevés `OK`). Empêche la réouverture automatique d'une alerte déjà auto-résolue (`store.ts`).
   */
  unconfirmed?: boolean;
  /**
   * Titre et détail à utiliser si l'alerte, résolue automatiquement après un retour constaté à la normale (voir
   * `EvaluationResult.returnedKeys`), se rouvre : elle est alors réarmée (un nouveau message part). Sans ce champ, la
   * réouverture ne renvoie jamais rien.
   */
  reentry?: { title: string; detail: AlertDetail };
  /** Alertes de baisse : semaine du premier relevé bas et semaine où la baisse a été confirmée (voir `alert-episodes.ts`). */
  episode?: { start: string; confirmedWeek: string };
  /**
   * L'alerte ouverte passe de « à surveiller » à « critique » : même ligne, mais réarmée pour UN nouveau message. Sans effet si elle
   * est déjà critique.
   */
  escalate?: boolean;
  /** Si l'alerte, résolue automatiquement, se rouvre : réarmée, un nouveau message part (elle avait été close faute de preuve). */
  rearm?: boolean;
}

/** Résultat d'un évaluateur. */
export interface EvaluationResult {
  /** Situations à créer ou à remettre à jour (`lastSeenAt`, titre, détail). */
  candidates: AlertCandidate[];
  /**
   * Clés d'alertes DÉJÀ ouvertes (OPEN ou SEEN) dont la situation est toujours vraie mais qui ne sont pas recréées par ce
   * passage (ex. une chute de position de la semaine dernière qui n'est pas rattrapée). Elles restent ouvertes, intactes.
   */
  keepKeys: string[];
  /**
   * Dernière valeur observée (`detail.current`) pour certaines clés de `keepKeys` : seul `detail.current` (et `lastSeenAt`)
   * est rafraîchi en base, sans jamais modifier `firstSeenAt`, `title`, `detail.before`, `detail.after` ni `detail.beforeWeek`.
   */
  keepCurrent?: Record<string, AlertDetailValue>;
  /**
   * Clés dont la situation a été vue RÉSOLUE par une observation positive pendant ce passage (ex. page vue indexée). Une
   * alerte déjà résolue automatiquement pour une de ces clés est marquée « revenue à la normale » : si elle se rouvre, un
   * nouveau message part. Une résolution pour toute autre raison (verdict inconnu, interrupteur coupé) n'y figure pas.
   */
  returnedKeys?: string[];
  /** Motif lisible de la résolution automatique, par clé d'alerte ouverte (`detail.resolvedCause`). */
  resolveCauses?: Record<string, ResolvedCause>;
}

export const EMPTY_EVALUATION: EvaluationResult = { candidates: [], keepKeys: [] };

/** Alerte ouverte (OPEN ou SEEN) telle que la voit un évaluateur. */
export interface OpenAlertRef {
  dedupKey: string;
  kind: SeoAlertKind;
  subject: string;
  detail: AlertDetail;
  ruleId: string | null;
  severity?: AlertSeverity;
}

/** Alerte récente, ouverte ou résolue, telle que la voit le rapprochement des épisodes. */
export interface RecentAlertRef extends OpenAlertRef {
  status: AlertStatus;
  severity: AlertSeverity;
  autoResolved: boolean;
  /** Un message WhatsApp l'a-t-il annoncée ? Absent = oui (on ne rafraîchit alors pas son contenu). */
  notified?: boolean;
}

/** Site évalué (site actif, c'est-à-dire non archivé). */
export interface EvalSite {
  id: string;
  name: string;
  /** Domaine sans protocole ni « www. ». */
  domain: string;
}

/** Entrée commune des évaluateurs branchés dans le tick. */
export interface EvalInput {
  site: EvalSite;
  settings: SiteAlertSettings;
  /** Règles personnalisées du site, actives ou non (les évaluateurs ignorent les inactives). */
  rules: SeoAlertRuleDto[];
  /** Alertes ouvertes du site pour les types gérés par l'évaluateur. */
  openAlerts: OpenAlertRef[];
  now: Date;
}

/** Types gérés par chaque évaluateur (sert à `reconcileAlerts` : seuls ces types sont résolus automatiquement). */
export const RANK_EVAL_KINDS = ["position_drop", "position_drop_batch", "leave_top10", "competitor_ahead", "cannibalisation", "custom", "digest"] as const satisfies readonly SeoAlertKind[];
export const GSC_EVAL_KINDS = ["new_keywords", "traffic_drop"] as const satisfies readonly SeoAlertKind[];
export const AUDIT_EVAL_KINDS = ["new_blocking_issue"] as const satisfies readonly SeoAlertKind[];
export const ANOMALY_EVAL_KINDS = ["traffic_anomaly"] as const satisfies readonly SeoAlertKind[];
export const PROBE_EVAL_KINDS = ["page_error"] as const satisfies readonly SeoAlertKind[];
