/**
 * Devis d'un relevé de backlinks : calcul PUR (aucun accès réseau ni base).
 * Un relevé = jusqu'à 5 appels DataForSEO (SURVEY_CALL_IDS) ; ceux dont le cache a moins de 30 jours ne sont pas facturés.
 */
import { estimateBacklinksCost, roundUsd } from "@/lib/dataforseo/config";
import { normalizeDomain } from "@/lib/dataforseo/domain";
import {
  HISTORY_MONTHS,
  SURVEY_CALL_IDS,
  SURVEY_CALL_LABELS,
  SURVEY_LIMITS,
  type SurveyCallId,
  type SurveyQuote,
  type SurveyQuoteLine,
} from "./types";

/** Lignes estimées de l'historique (un point par mois sur 24 mois au plus). */
export const HISTORY_ESTIMATED_ROWS = 24;

/** Les appels d'un relevé, dans l'ordre, avec le nombre de lignes demandées (utile à l'estimation). */
export function surveyPlan(limits: typeof SURVEY_LIMITS = SURVEY_LIMITS): Array<{ id: SurveyCallId; rows: number }> {
  const rows: Record<SurveyCallId, number> = {
    summary: 0,
    domains: limits.domains,
    links: limits.links,
    anchors: limits.anchors,
    history: HISTORY_ESTIMATED_ROWS,
  };
  return SURVEY_CALL_IDS.map((id) => ({ id, rows: rows[id] }));
}

/** Cible de la clé de cache d'un appel du relevé. */
export function backlinksTarget(id: SurveyCallId, domain: string, limits: typeof SURVEY_LIMITS = SURVEY_LIMITS): string {
  const d = normalizeDomain(domain);
  switch (id) {
    case "summary":
      return d;
    case "domains":
      return `${d}|limit=${limits.domains}`;
    case "links":
      return `${d}|limit=${limits.links}`;
    case "anchors":
      return `${d}|limit=${limits.anchors}`;
    case "history":
      return `${d}|months=${HISTORY_MONTHS}`;
  }
}

function buildQuote(lines: SurveyQuoteLine[], remainingUsd: number): SurveyQuote {
  const payableUsd = roundUsd(lines.filter((l) => !l.cached).reduce((sum, l) => sum + l.estimateUsd, 0));
  return {
    lines,
    payableUsd,
    remainingUsd,
    exceedsCap: payableUsd > roundUsd(remainingUsd),
    allCached: lines.every((l) => l.cached),
  };
}

function quoteLine(id: string, label: string, rows: number, cachedAt: Date | null | undefined, refresh: boolean): SurveyQuoteLine {
  return {
    id,
    label,
    rows,
    estimateUsd: estimateBacklinksCost(rows),
    cached: !!cachedAt && !refresh,
    cachedAt: cachedAt ? cachedAt.toISOString() : null,
  };
}

/** Devis d'un relevé complet du site. */
export function buildSurveyQuote(opts: {
  cachedAt: Partial<Record<SurveyCallId, Date | null>>;
  remainingUsd: number;
  limits?: typeof SURVEY_LIMITS;
  refresh?: boolean;
}): SurveyQuote {
  const refresh = opts.refresh === true;
  const lines = surveyPlan(opts.limits ?? SURVEY_LIMITS).map(({ id, rows }) =>
    quoteLine(id, SURVEY_CALL_LABELS[id], rows, opts.cachedAt[id], refresh),
  );
  return buildQuote(lines, opts.remainingUsd);
}

/** Devis de la comparaison avec les concurrents : un résumé par domaine. */
export function buildDomainsQuote(opts: {
  domains: string[];
  cachedAt: Record<string, Date | null>;
  remainingUsd: number;
  refresh?: boolean;
}): SurveyQuote {
  const refresh = opts.refresh === true;
  const lines = opts.domains.map((domain) =>
    quoteLine(domain, `Résumé de ${domain}`, 0, opts.cachedAt[domain], refresh),
  );
  return buildQuote(lines, opts.remainingUsd);
}

/** « 0,15 $ » : format français, 2 à 4 décimales utiles, jamais d'exposant. */
export function formatUsd(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  let text = roundUsd(safe).toFixed(4);
  text = text.replace(/(\.\d\d)0+$/, "$1").replace(/(\.\d\d\d)0$/, "$1");
  if (text === "-0.00") text = "0.00";
  return `${text.replace(".", ",")} $`;
}
