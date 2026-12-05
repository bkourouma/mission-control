/**
 * Maquettes typées du kit Audit (problèmes, compteurs, scores) : identifiants réels du catalogue, valeurs réalistes.
 * Servent aux tests et à la vérification visuelle ; jamais importées par du code de production.
 */
import { getCheck } from "@/lib/seo/audit/checks-catalog";
import { AUDIT_SEVERITIES } from "@/lib/seo/audit/types";
import type { IssueRowView, SeverityCountsView } from "./types";

/** Construit une ligne à partir du catalogue (libellé, rapport, niveau et portée réels). Un contrôle de site compte 0 page. */
function row(checkId: string, pages: number, occurrences: number, newCount: number | null): IssueRowView {
  const check = getCheck(checkId);
  if (!check) throw new Error(`Maquette : contrôle inconnu ${checkId}`);
  return {
    checkId,
    label: check.label,
    severity: check.defaultSeverity,
    report: check.report,
    pages: check.scope === "site" ? 0 : pages,
    occurrences,
    newCount,
    scope: check.scope,
    isCustom: false,
  };
}

/** Une quinzaine de problèmes (dans le désordre, pour exercer le tri) : contrôles de site, nouveaux nuls, et un contrôle personnalisé. */
export const FIXTURE_ISSUES: IssueRowView[] = [
  row("title-too-short", 41, 41, 3),
  row("internal-link-broken", 12, 35, 0),
  row("description-missing", 87, 87, 0),
  row("page-http-4xx", 6, 6, 2),
  row("url-uppercase", 3, 3, null),
  row("mixed-content", 1, 4, 1),
  row("redirect-chain", 24, 24, 0),
  row("page-orphan", 15, 15, 6),
  row("title-missing", 2, 2, 2),
  row("sitemap-missing", 0, 1, null),
  row("images-too-heavy", 33, 58, 0),
  row("hreflang-no-return", 18, 18, 0),
  row("page-one-inlink", 126, 126, 4),
  row("robots-ai-gptbot-blocked", 0, 1, 0),
  row("title-duplicate", 29, 29, 7),
  {
    checkId: "custom:mentions-legales",
    label: "Mention légale absente du pied de page",
    severity: "WARNING",
    report: null,
    pages: 9,
    occurrences: 9,
    newCount: null,
    scope: "page",
    isCustom: true,
  },
];

/**
 * Mêmes problèmes avec l'impact Search Console (audit récent d'un site relié à Search Console) : contrôles de site sans
 * impact (null), une page peu vue mais très cliquée, une occurrence représentative sur chaque ligne.
 */
export const FIXTURE_ISSUES_IMPACT: IssueRowView[] = FIXTURE_ISSUES.map((r, i) => {
  const base = { ...r, sampleIssueId: 500 + i };
  if (r.scope === "site") return { ...base, impressions: null, clicks: null };
  if (r.checkId === "url-uppercase") return { ...base, impressions: 12000, clicks: 4 };
  return { ...base, impressions: (i % 5) * 100, clicks: i % 3 };
});

/** Compteurs par niveau déduits des maquettes (somme des occurrences), l'audit précédent étant déduit des nouveaux. */
export const FIXTURE_COUNTS: SeverityCountsView = (() => {
  const counts = { ERROR: { value: 0, previous: 0 }, WARNING: { value: 0, previous: 0 }, NOTICE: { value: 0, previous: 0 } };
  for (const issue of FIXTURE_ISSUES) {
    counts[issue.severity].value += issue.occurrences;
    counts[issue.severity].previous += Math.max(0, issue.occurrences - (issue.newCount ?? 0));
  }
  return counts;
})();

/** Premier audit : aucune comparaison possible. */
export const FIXTURE_COUNTS_FIRST_AUDIT: SeverityCountsView = {
  ERROR: { value: 21, previous: null },
  WARNING: { value: 215, previous: null },
  NOTICE: { value: 171, previous: null },
};

/** Site sans aucun problème. */
export const FIXTURE_COUNTS_CLEAN: SeverityCountsView = Object.fromEntries(
  AUDIT_SEVERITIES.map((s) => [s, { value: 0, previous: 0 }]),
) as SeverityCountsView;

/** Scores de santé de démonstration. */
export const FIXTURE_SCORES = {
  current: 72.4,
  previous: 68,
  excellent: 96,
  weak: 18.5,
  none: null,
} as const;
