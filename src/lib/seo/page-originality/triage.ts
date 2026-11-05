/**
 * Moteur de triage et diagnostic IA des problèmes d'originalité :
 * - Détecte les anomalies d'originalité (notes faibles, doublons élevés, erreurs de lecture).
 * - Identifie automatiquement la cause :
 *     * TECHNICAL_TWIN : URLs miroirs, slash final, protocole, paramètres d'URL (écarté par l'IA car problème technique).
 *     * SITEMAP_ARTIFACT : Page introuvable, 404, redirection ou erreur d'exploration sitemap (écarté du travail éditorial).
 *     * BOILERPLATE : Page courte dont le score est faussé par les éléments communs de gabarit (en-tête, pied de page).
 *     * CONTENT_CLONE : Vrai doublon éditorial / cannibalisation de contenu (action requise).
 * - Propose des correctifs concrets (redirection 301, balise canonical, réécriture IA, enrichissement de contenu).
 */
import type { PageDuplicate, PageOriginalityItem } from "./types";

export type IssueCategory =
  | "TECHNICAL_TWIN"
  | "SITEMAP_ARTIFACT"
  | "BOILERPLATE"
  | "CONTENT_CLONE";

export type TriageStatus = "PENDING" | "DISMISSED" | "FIXED";

export interface OriginalityIssue {
  id: string; // ID de l'item de scan
  url: string;
  title: string | null;
  score: number | null;
  wordCount: number;
  readError: string | null;
  category: IssueCategory;
  categoryLabel: string;
  autoDismissed: boolean;
  status: TriageStatus;
  aiDiagnosis: string;
  suggestedFix: string;
  fixSnippet?: string;
  fixActionHref?: string;
  fixActionLabel?: string;
  primaryDuplicate?: PageDuplicate;
}

export const CATEGORY_LABELS: Record<IssueCategory, string> = {
  TECHNICAL_TWIN: "Doublon technique (URL)",
  SITEMAP_ARTIFACT: "Erreur sitemap / exploration",
  BOILERPLATE: "Gabarit / En-tête & pied de page",
  CONTENT_CLONE: "Cannibalisation éditoriale",
};

export const CATEGORY_COLORS: Record<IssueCategory, { bg: string; text: string; border: string }> = {
  TECHNICAL_TWIN: { bg: "bg-blue-500/10", text: "text-blue-500", border: "border-blue-500/30" },
  SITEMAP_ARTIFACT: { bg: "bg-purple-500/10", text: "text-purple-500", border: "border-purple-500/30" },
  BOILERPLATE: { bg: "bg-amber-500/10", text: "text-amber-500", border: "border-amber-500/30" },
  CONTENT_CLONE: { bg: "bg-destructive/10", text: "text-destructive", border: "border-destructive/30" },
};

/** Normalise une URL pour détecter si deux adresses pointent vers la même ressource technique */
export function normalizeUrlForComparison(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    let pathname = url.pathname.toLowerCase();
    if (pathname.endsWith("/")) {
      pathname = pathname.replace(/\/+$/, "");
    }
    const host = url.host.replace(/^www\./i, "").toLowerCase();
    return `${host}${pathname}`;
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, "");
  }
}

/** Vérifie si deux URLs ne diffèrent que par des détails techniques (protocole, trailing slash, query) */
export function areTechnicalTwins(urlA: string, urlB: string): boolean {
  if (urlA === urlB) return true;
  return normalizeUrlForComparison(urlA) === normalizeUrlForComparison(urlB);
}

/** Détermine la catégorie d'un problème d'originalité */
export function categorizeIssue(item: PageOriginalityItem): {
  category: IssueCategory;
  aiDiagnosis: string;
  suggestedFix: string;
  fixSnippet?: string;
  fixActionHref?: string;
  fixActionLabel?: string;
  primaryDuplicate?: PageDuplicate;
  autoDismissed: boolean;
} {
  // 1. Erreur d'exploration / sitemap
  if (item.readError) {
    return {
      category: "SITEMAP_ARTIFACT",
      autoDismissed: true,
      aiDiagnosis: `Cette page n'a pas pu être analysée : ${item.readError}. Il s'agit d'une URL inaccessible dans le sitemap ou d'une erreur serveur.`,
      suggestedFix: "Vérifiez que la page renvoie un code HTTP 200, ou supprimez cette URL du fichier sitemap.xml si elle n'existe plus.",
      fixSnippet: `# Vérifier l'état de l'URL\ncurl -I "${item.url}"`,
    };
  }

  const primaryDup = item.duplicates[0];

  // 2. Doublon technique (URL miroir, slash, casse, www)
  if (primaryDup && primaryDup.kind === "PAGE" && primaryDup.url) {
    const isTwin =
      primaryDup.ratio >= 0.95 ||
      areTechnicalTwins(item.url, primaryDup.url);

    if (isTwin && areTechnicalTwins(item.url, primaryDup.url)) {
      return {
        category: "TECHNICAL_TWIN",
        autoDismissed: true,
        primaryDuplicate: primaryDup,
        aiDiagnosis: `URL miroir technique : cette page partage 100 % de son contenu avec « ${primaryDup.url} ». La différence est uniquement technique (slash, protocole ou alias).`,
        suggestedFix: `Configurez une redirection 301 permanente vers l'adresse préférée, ou insérez une balise canonical dans l'en-tête HTML.`,
        fixSnippet: `<link rel="canonical" href="${primaryDup.url}" />`,
      };
    }
  }

  // 3. Gabarit / Boilerplate sur page courte (ex: < 180 mots où le footer/header pèse 40%+)
  if (item.wordCount > 0 && item.wordCount < 180 && primaryDup && primaryDup.ratio >= 0.35) {
    return {
      category: "BOILERPLATE",
      autoDismissed: true,
      primaryDuplicate: primaryDup,
      aiDiagnosis: `Page courte (${item.wordCount} mots). Le taux de reprise (${Math.round(primaryDup.ratio * 100)} %) provient principalement des menus, pied de page et mentions légales récurrentes.`,
      suggestedFix: `Enrichissez la page avec au moins 300 à 500 mots de contenu rédactionnel unique, ou passez-la en noindex si elle n'a pas d'objectif de référencement.`,
      fixSnippet: `<meta name="robots" content="noindex, follow" />`,
    };
  }

  // 4. Cannibalisation / Vrai doublon éditorial
  if (primaryDup) {
    const isDocument = primaryDup.kind === "DOCUMENT" && primaryDup.documentId;
    const ratioPct = Math.round(primaryDup.ratio * 100);
    const sharedWords = primaryDup.sharedWordCount;

    return {
      category: "CONTENT_CLONE",
      autoDismissed: false,
      primaryDuplicate: primaryDup,
      aiDiagnosis: `Cannibalisation détectée : ${sharedWords} mots partagés (${ratioPct} % de la page) avec « ${primaryDup.label} ». Risque de dilution de positionnement sur Google.`,
      suggestedFix: isDocument
        ? `Un texte identique existe dans l'éditeur. Utilisez l'outil « Réécriture anti-reprise » dans la rédaction pour reformuler les passages dupliqués.`
        : `Deux pages du site se concurrencent sur les mêmes textes. Réécrivez les sections communes pour différencier les intentions de recherche ou fusionnez-les.`,
      fixActionHref: isDocument
        ? `/seo/redaction/${encodeURIComponent(primaryDup.documentId!)}`
        : undefined,
      fixActionLabel: isDocument ? "Ouvrir dans l'éditeur IA" : undefined,
    };
  }

  // Cas par défaut si note basse sans doublon identifié (ex: répétitions internes)
  return {
    category: "CONTENT_CLONE",
    autoDismissed: false,
    aiDiagnosis: `La note d'originalité est faible (${item.score ?? 0}/100). Le contenu manque d'éléments distinctifs.`,
    suggestedFix: "Rédigez des paragraphes uniques ou étoffez les réponses aux questions fréquentes de cette thématique.",
  };
}

/** Filtre les items présentant un problème d'originalité */
export function isOriginalityIssue(item: PageOriginalityItem): boolean {
  if (item.readError !== null) return true;
  if (item.score === null) return true;
  // Niveau "Trop repris" (< 60)
  if (item.score < 60) return true;
  // Niveau "À surveiller" avec un doublon significatif (≥ 35%)
  if (item.score < 85 && item.duplicates.length > 0 && item.duplicates[0].ratio >= 0.35) {
    return true;
  }
  return false;
}

/** Génère la liste complète des problèmes d'originalité diagnostiqués */
export function buildOriginalityIssues(
  items: readonly PageOriginalityItem[],
  overrides: Record<string, TriageStatus> = {},
): OriginalityIssue[] {
  const issues: OriginalityIssue[] = [];

  for (const item of items) {
    if (!isOriginalityIssue(item)) continue;

    const diagnosis = categorizeIssue(item);
    const userStatus = overrides[item.id];
    const initialStatus: TriageStatus = diagnosis.autoDismissed ? "DISMISSED" : "PENDING";
    const status: TriageStatus = userStatus ?? initialStatus;

    issues.push({
      id: item.id,
      url: item.url,
      title: item.title,
      score: item.score,
      wordCount: item.wordCount,
      readError: item.readError,
      category: diagnosis.category,
      categoryLabel: CATEGORY_LABELS[diagnosis.category],
      autoDismissed: diagnosis.autoDismissed,
      status,
      aiDiagnosis: diagnosis.aiDiagnosis,
      suggestedFix: diagnosis.suggestedFix,
      fixSnippet: diagnosis.fixSnippet,
      fixActionHref: diagnosis.fixActionHref,
      fixActionLabel: diagnosis.fixActionLabel,
      primaryDuplicate: diagnosis.primaryDuplicate,
    });
  }

  // Tri : En attente d'abord, puis par score croissant (les plus critiques en premier)
  return issues.sort((a, b) => {
    if (a.status === "PENDING" && b.status !== "PENDING") return -1;
    if (a.status !== "PENDING" && b.status === "PENDING") return 1;
    const scoreA = a.score ?? -1;
    const scoreB = b.score ?? -1;
    return scoreA - scoreB;
  });
}
