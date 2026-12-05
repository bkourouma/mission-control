/**
 * Types des données reçues par les composants de l'écran Audit (kit `src/components/seo/audit/`).
 * Les composants ne lisent jamais la base : les pages serveur construisent ces objets (sérialisables : dates en
 * texte ISO, pas de fonctions) et les passent en props. Les composants le consomment.
 */
import type { AuditReportId, AuditSeverity, AuditStatusValue, AuditTriggerValue } from "@/lib/seo/audit/types";

/** Un nombre et sa valeur lors de l'audit précédent (null : pas d'audit précédent comparable). */
export type CountWithPrevious = { value: number; previous: number | null };

/** Compteurs par niveau, avec la variation par rapport à l'audit précédent. */
export type SeverityCountsView = Record<AuditSeverity, CountWithPrevious>;

/** Une ligne de la liste « Principaux problèmes » et du tableau des problèmes (vient de `IssueSummary` de score-issues.ts, voir mappers.ts). */
export type IssueRowView = {
  checkId: string; // identifiant du catalogue ou « custom:<id> »
  label: string; // libellé du catalogue, ou nom du contrôle personnalisé
  severity: AuditSeverity;
  report: AuditReportId | null; // null : contrôle personnalisé sans rapport d'accueil
  pages: number; // pages distinctes concernées (0 pour un contrôle de site)
  occurrences: number; // occurrences (lignes de problème)
  newCount: number | null; // nouveaux depuis l'audit précédent ; null : pas d'audit précédent (afficher « — »)
  scope: "page" | "site";
  isCustom: boolean;
  /** Impressions Search Console (28 jours) des pages concernées ; null : pas de données Search Console ou contrôle de site. Facultatif : absent = inconnu. */
  impressions?: number | null;
  /** Clics Search Console (28 jours) des pages concernées ; mêmes règles. */
  clicks?: number | null;
  /** Occurrence représentative (AuditIssue.id) à transmettre à « Créer une tâche » ; null ou absent : bouton indisponible. */
  sampleIssueId?: number | null;
};

/** Une carte de rapport thématique : compteurs de problèmes du rapport pour l'audit affiché. */
export type ReportSummaryView = {
  id: AuditReportId;
  label: string;
  description: string;
  errors: number;
  warnings: number;
  notices: number;
  checksCount: number; // contrôles actifs du rapport
};

/** Un point de la courbe d'évolution du score (un audit terminé). */
export type ScorePointView = {
  auditId: string;
  date: string; // ISO
  score: number | null;
  /** Score d'optimisation (compte aussi avertissements et remarques) ; null : audit antérieur à ce score. */
  optimizationScore?: number | null;
  errors: number;
  warnings: number;
  notices: number;
};

/** Une tranche d'une répartition (temps de réponse, profondeur, codes HTTP). */
export type DistributionBucketView = {
  id: string;
  label: string;
  count: number;
  tone: "good" | "neutral" | "warn" | "bad";
};
export type DistributionView = { id: string; title: string; description?: string; buckets: DistributionBucketView[]; total: number };

/** Audit en cours ou en file. */
export type RunProgressView = {
  auditId: string;
  status: Extract<AuditStatusValue, "QUEUED" | "RUNNING">;
  trigger: AuditTriggerValue;
  queuedAt: string;
  startedAt: string | null;
  pagesCrawled: number;
  pagesDiscovered: number;
  maxPages: number;
};

/** Un audit dans une liste de sélection (comparaison, historique). */
export type AuditChoiceView = {
  id: string;
  date: string; // ISO (fin, sinon début, sinon mise en file)
  status: AuditStatusValue;
  trigger: AuditTriggerValue | null; // null : origine inconnue (lecture de comparaison)
  score: number | null;
  /** Score d'optimisation ; null : audit antérieur à ce score. */
  optimizationScore?: number | null;
  errors: number;
  warnings: number;
  notices: number;
  pagesCrawled: number;
  detailsPurged: boolean;
};

/** Comparaison de deux audits (A = ancien, B = récent). */
export type CompareIssueView = {
  checkId: string;
  label: string;
  severity: AuditSeverity;
  pages: number;
};
export type CompareView = {
  from: AuditChoiceView;
  to: AuditChoiceView;
  newIssues: CompareIssueView[];
  fixedIssues: CompareIssueView[];
  pagesAdded: number;
  pagesRemoved: number;
  pagesAddedSample: string[]; // quelques adresses
  pagesRemovedSample: string[];
};
