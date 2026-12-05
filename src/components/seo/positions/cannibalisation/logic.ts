/** Logique pure de l'écran Cannibalisation (score de santé, tri, libellés) — testée dans logic.test.ts. */
import { urlMatchesTarget } from "@/lib/seo/rank-metrics-core";
import type { CannibalizedKeyword, CannibalizingUrl } from "@/lib/seo/rank-metrics-types";

export type HealthLevel = "good" | "warn" | "bad" | "unknown";

/** Seuils du score : ≥ 90 % bonne santé, ≥ 70 % à surveiller, sinon à corriger. */
export function healthLevel(pct: number | null): HealthLevel {
  if (pct === null || !Number.isFinite(pct)) return "unknown";
  if (pct >= 90) return "good";
  if (pct >= 70) return "warn";
  return "bad";
}

export const HEALTH_LABELS: Record<HealthLevel, string> = {
  good: "Bonne santé",
  warn: "À surveiller",
  bad: "À corriger",
  unknown: "Non calculable",
};

/** « 87,5 % » ; « — » si le score n'est pas calculable (aucun mot-clé classé). */
export function healthText(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return "—";
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(pct)} %`;
}

/** Phrase sous le score. */
export function healthSentence(pct: number | null, rankedKeywords: number, cannibalized: number): string {
  if (pct === null || rankedKeywords === 0) return "Aucun mot-clé n'a encore été classé : le score sera calculé dès le premier classement.";
  if (cannibalized === 0) return `Sur vos ${rankedKeywords} mots-clés classés, aucun n'a vu plusieurs pages de votre site se succéder dans Google sur la période.`;
  return `${cannibalized} mot${cannibalized > 1 ? "s" : ""}-clé${cannibalized > 1 ? "s" : ""} sur ${rankedKeywords} classé${rankedKeywords > 1 ? "s" : ""} ${cannibalized > 1 ? "ont vu" : "a vu"} plusieurs pages de votre site se succéder dans Google sur la période.`;
}

/** État vide quand aucun mot-clé n'est cannibalisé : félicitations seulement si des mots-clés sont classés. */
export function emptyStateText(pct: number | null, rankedKeywords: number): { title: string; body: string | null; celebrate: boolean } {
  if (pct === null || !Number.isFinite(pct) || rankedKeywords === 0) {
    return { title: "Aucun mot-clé classé pour l'instant : la cannibalisation ne peut pas être évaluée.", body: null, celebrate: false };
  }
  return {
    title: "Aucune cannibalisation détectée",
    body: "Sur cette période, une seule page de votre site se classe pour chacun de vos mots-clés. Continuez ainsi.",
    celebrate: true,
  };
}

/** Du plus fort trafic en jeu au plus faible (inconnu en dernier), puis volume, puis ordre alphabétique. */
export function sortCannibalized(list: CannibalizedKeyword[]): CannibalizedKeyword[] {
  return [...list].sort(
    (a, b) => (b.estimatedTraffic ?? -1) - (a.estimatedTraffic ?? -1) || (b.volume ?? -1) - (a.volume ?? -1) || a.query.localeCompare(b.query, "fr"),
  );
}

/** Page actuellement classée parmi les URL (la marquée `current`). */
export function currentUrl(urls: CannibalizingUrl[]): CannibalizingUrl | null {
  return urls.find((u) => u.current) ?? null;
}

/** L'URL classée est-elle la page cible ? null si aucune page cible n'est prévue. */
export function currentIsTarget(keyword: CannibalizedKeyword): boolean | null {
  if (!keyword.targetPage) return null;
  const current = currentUrl(keyword.urls);
  if (!current) return null;
  return urlMatchesTarget(current.url, keyword.targetPage);
}

/** Libellé court d'une ligne d'URL concurrente. */
export function weeksText(weeks: number): string {
  return weeks > 1 ? `${weeks} semaines` : "1 semaine";
}

/** Conseil court affiché sous chaque mot-clé. */
export function adviceFor(keyword: CannibalizedKeyword): string {
  const base = "Gardez une seule page, redirigez ou regroupez l'autre.";
  const isTarget = currentIsTarget(keyword);
  if (isTarget === false) return `${base} Google classe actuellement une autre page que votre page cible : renforcez la page cible ou changez la cible.`;
  if (isTarget === true) return `${base} Votre page cible est bien celle qui est classée : redirigez ou regroupez les autres pages vers elle.`;
  return base;
}
