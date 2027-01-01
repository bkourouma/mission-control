/**
 * Compteur de dépense DataForSEO : calculs PURS (aucune lecture Prisma, aucun accès Node), testés sans base.
 * La lecture des données est dans `spend-summary.ts`.
 */

/** Service des marqueurs de tâches en cours (coût 0) : jamais une dépense. Valeur identique à `PENDING_SERVICE` de rank-collect. */
export const PENDING_SERVICE_NAME = "serp_pending";

/** Seuil d'alerte « bientôt au plafond », en % du plafond. */
export const ALERT_THRESHOLD_PERCENT = 80;

export type SpendAlertLevel = "ok" | "warning" | "cap_reached";

export type SpendCollectionState = "collecting" | "paused" | "not_configured" | "up_to_date" | "no_keywords" | "degraded";

export interface SpendServiceLine {
  /** Identifiant technique du service (ex. « serp_task_post »). */
  service: string;
  /** Nom français affiché. */
  label: string;
  costUsd: number;
  /** Nombre de lignes de dépense (appels facturés). */
  count: number;
}

export interface SpendSummary {
  /** Mois (AAAA-MM, UTC). */
  month: string;
  spentUsd: number;
  capUsd: number;
  remainingUsd: number;
  /** Part du plafond consommée, en % arrondi à 1 décimale, bornée à 0-100 pour la barre. */
  percentUsed: number;
  alertLevel: SpendAlertLevel;
  /** Identifiants renseignés ? (jamais leur valeur). */
  configured: boolean;
  forecast: {
    /** Tous les sites suivis (non archivés) : le plafond est global. */
    totalUsd: number;
    /** Part du site demandé, ou null si aucun site demandé. */
    siteUsd: number | null;
    trackedKeywords: number;
    siteTrackedKeywords: number | null;
    devices: number;
    percentOfCap: number;
    withinCap: boolean;
  };
  collection: {
    state: SpendCollectionState;
    /** Phrase d'état issue du moteur de collecte (sans valeur secrète). */
    message: string;
    /** Date ISO du dernier relevé, ou null. */
    lastCheckedAt: string | null;
    expected: number;
    collected: number;
    pending: number;
  };
  /** Ventilation du mois par service, marqueurs exclus ; null si non demandée. */
  breakdown: SpendServiceLine[] | null;
}

const SERVICE_LABELS: Record<string, string> = {
  serp_task_post: "Relevés de positions (SERP)",
  labs_keyword_overview: "Métriques de mots-clés",
  labs_domain_rank_overview: "Aperçu des domaines concurrents",
  labs_ranked_keywords: "Mots-clés des concurrents",
  labs_domain_intersection: "Écart de mots-clés avec les concurrents",
  // Recherche de mots-clés
  kw_serp_top10: "10 premiers résultats",
  kw_page_metrics: "Trafic estimé des pages",
  kw_ranked_count: "Nombre de mots-clés par page",
  kw_ideas: "Idées de mots-clés",
  kw_related: "Termes associés",
  kw_suggestions: "Suggestions de saisie",
  serp_live_top10: "Relevé de la page de résultats pour un brief",
  // Backlinks (DataForSEO Backlinks API), relevé à la demande : un seul service de dépense
  backlinks: "Backlinks et autorité de domaine",
  // Score d'originalité : lecture du top 10 du mot-clé du texte (aucune IA)
  originality_serp: "Originalité (lecture SERP)",
};

/** Codes de service de la recherche de mots-clés (tous libellés ci-dessus). */
export const KEYWORD_RESEARCH_SERVICES = [
  "labs_keyword_overview",
  "kw_serp_top10",
  "kw_page_metrics",
  "kw_ranked_count",
  "kw_ideas",
  "kw_related",
  "kw_suggestions",
  "serp_live_top10",
] as const;

/** Nom français d'un service ; un service inconnu garde une étiquette générique (jamais l'identifiant brut). */
export function serviceLabel(service: string): string {
  return SERVICE_LABELS[service] ?? "Autre service DataForSEO";
}

/** Part consommée du plafond, en % (1 décimale), bornée à 0-100. Plafond nul ou négatif : 100 si quelque chose est dépensé. */
export function percentUsed(spentUsd: number, capUsd: number): number {
  if (!Number.isFinite(spentUsd) || spentUsd <= 0) return 0;
  if (!Number.isFinite(capUsd) || capUsd <= 0) return 100;
  return Math.min(100, Math.round((spentUsd / capUsd) * 1000) / 10);
}

/** Niveau d'alerte : plafond atteint dès que la dépense l'égale ; avertissement à partir de 80 %. */
export function alertLevel(spentUsd: number, capUsd: number): SpendAlertLevel {
  if (spentUsd >= capUsd) return "cap_reached";
  if (capUsd > 0 && (spentUsd / capUsd) * 100 >= ALERT_THRESHOLD_PERCENT) return "warning";
  return "ok";
}

/**
 * Ventilation par service : exclut les marqueurs `serp_pending` et les lignes sans coût, nomme les services en français,
 * fusionne les services inconnus sous une même étiquette, trie du plus coûteux au moins coûteux.
 */
export function buildBreakdown(rows: Array<{ service: string; costUsd: number; count: number }>): SpendServiceLine[] {
  const byLabel = new Map<string, SpendServiceLine>();
  for (const r of rows) {
    if (r.service === PENDING_SERVICE_NAME || !(r.costUsd > 0)) continue;
    const label = serviceLabel(r.service);
    const cur = byLabel.get(label);
    if (cur) {
      cur.costUsd = Math.round((cur.costUsd + r.costUsd) * 1e6) / 1e6;
      cur.count += r.count;
    } else byLabel.set(label, { service: r.service, label, costUsd: Math.round(r.costUsd * 1e6) / 1e6, count: r.count });
  }
  return [...byLabel.values()].sort((a, b) => b.costUsd - a.costUsd || a.label.localeCompare(b.label, "fr"));
}

/** Texte d'avancement « 120 sur 200 relevés reçus cette semaine », ou null s'il n'y a rien d'attendu. */
export function progressText(c: Pick<SpendSummary["collection"], "expected" | "collected" | "pending">): string | null {
  if (c.expected <= 0) return null;
  const base = `${c.collected} sur ${c.expected} relevé${c.expected > 1 ? "s" : ""} reçu${c.collected > 1 ? "s" : ""} cette semaine`;
  return c.pending > 0 ? `${base}, ${c.pending} en attente de DataForSEO` : base;
}

/** Libellé court de l'état de collecte. */
export function collectionStateLabel(state: SpendCollectionState): string {
  switch (state) {
    case "collecting":
      return "Relevé en cours";
    case "paused":
      return "En pause : plafond atteint";
    case "not_configured":
      return "Non configuré";
    case "up_to_date":
      return "À jour";
    case "no_keywords":
      return "Aucun mot-clé à relever";
    case "degraded":
      return "Relevés illisibles";
  }
}

/** Libellé court du niveau d'alerte. */
export function alertLabel(level: SpendAlertLevel): string {
  return level === "cap_reached" ? "Plafond atteint" : level === "warning" ? "Plafond bientôt atteint" : "Dans le budget";
}

/** « 2026-10 » -> « octobre 2026 ». */
export function monthLabel(month: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

/** Dernière collecte datée en français (« 19 octobre 2026 »), ou null. */
export function lastCheckedLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}
