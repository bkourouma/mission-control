/**
 * Générateur d'idées « indexation dans Google » du plan d'actions (lot 6).
 *
 * Règle « indexation-excluded » (type technique, source Search Console) : une idée par page importante EXCLUE de l'index de
 * Google d'après une inspection récente (`SiteIndexationStatus.excluded`, lue par `getSiteIndexationStatus` : aucune
 * inspection n'est lancée ici, aucun quota Google consommé). L'accueil est traité d'abord.
 *  - Titre selon la cause (`exclusionCauseOf`) : « Faire indexer la page d'accueil » (exploration sans indexation), « Retirer le noindex
 *    de … », « Autoriser … dans robots.txt », « Corriger l'erreur de … », « Corriger l'adresse de référence de … » ; pour une autre page,
 *    son chemin remplace « la page d'accueil ». Les vérifications viennent de `exclusionChecksFor`. Règle et sujet (clé) inchangés.
 *  - Priorité HAUTE, et ces idées passent devant toutes les autres de même priorité (voir `ideaIndexationRank`) : une page
 *    exclue ne peut recevoir aucune visite de Google.
 *  - Justification : raison donnée par Google, date du dernier passage du robot, date de l'inspection, et les trois
 *    vérifications à faire (`EXCLUSION_CHECKS`).
 *  - Une page jamais inspectée, indexée, ou dont l'inspection est périmée (« stale ») ne donne aucune idée. L'idée disparaît
 *    à l'actualisation suivante, dès que la page est indexée (une idée « NEW » que plus aucun générateur ne produit est retirée).
 *  - Lecture en échec : le générateur lève l'exception ; l'orchestrateur la note et ne retire alors AUCUNE idée existante.
 */
import { exclusionCauseOf, exclusionChecksFor, formatInstantDayFr, verdictLabel, type ExclusionCause } from "@/lib/seo/indexation/labels";
import { getSiteIndexationStatus } from "@/lib/seo/indexation/read";
import type { PageIndexationStatus, SiteIndexationStatus } from "@/lib/seo/indexation/status";
import { cleanRationale, cleanTitle, type IdeaCandidate, type IdeaGenerator } from "./idea-candidate";
import { INDEXATION_RULE } from "./types";

/** Au plus ce nombre de pages (accueil compris) donnent une idée : la vue d'indexation en suit 20 au plus. */
export const MAX_INDEXATION_IDEAS = 10;

/** Titre de l'idée selon la cause de l'exclusion (« la page d'accueil » ou « la page <chemin> »). */
export function indexationTitle(cause: ExclusionCause, page: Pick<PageIndexationStatus, "isHome" | "path">): string {
  const target = page.isHome ? "la page d'accueil" : `la page ${page.path}`;
  switch (cause) {
    case "noindex":
      return `Retirer le noindex de ${target}`;
    case "robots":
      return `Autoriser ${target} dans robots.txt`;
    case "fetch_error":
      return page.isHome ? "Corriger l'erreur de la page d'accueil" : `Corriger l'erreur de la page ${page.path}`;
    case "canonical":
      return `Corriger l'adresse de référence de ${target}`;
    default:
      return `Faire indexer ${target}`;
  }
}

function candidateFor(page: PageIndexationStatus): IdeaCandidate {
  const cause = exclusionCauseOf(page);
  const checks = Object.fromEntries(exclusionChecksFor(page).map((text, i) => [`verification_${i + 1}`, text]));
  return {
    type: "technical",
    source: "gsc",
    rule: INDEXATION_RULE,
    subject: page.path,
    page: page.url,
    keyword: null,
    title: cleanTitle(indexationTitle(cause, page)),
    rationale: cleanRationale({
      raison_google: page.reason ?? verdictLabel(page.verdict),
      dernier_passage_robot: page.lastCrawlAt ? formatInstantDayFr(page.lastCrawlAt) : "Aucun passage connu",
      inspection_du: formatInstantDayFr(page.inspectedAt),
      ...checks,
    }),
    priority: "high",
  };
}

/** Candidates d'indexation d'un site (fonction pure) : l'accueil d'abord, puis les autres pages exclues. */
export function indexationIdeaCandidates(status: Pick<SiteIndexationStatus, "excluded">): IdeaCandidate[] {
  const pages = status.excluded.filter((p) => p.state === "excluded");
  const ordered = [...pages.filter((p) => p.isHome), ...pages.filter((p) => !p.isHome)];
  return ordered.slice(0, MAX_INDEXATION_IDEAS).map(candidateFor);
}

export type ReadIndexation = (siteId: string, opts: { now: Date }) => Promise<SiteIndexationStatus>;

/** Fabrique le générateur avec une lecture injectable (tests). */
export function makeIndexationGenerator(read: ReadIndexation = getSiteIndexationStatus): IdeaGenerator {
  return async (siteId, now) => indexationIdeaCandidates(await read(siteId, { now }));
}

export const generateIndexationIdeas: IdeaGenerator = makeIndexationGenerator();
