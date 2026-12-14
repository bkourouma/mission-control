/**
 * Annotation automatique « Mise en ligne » à la fusion d'une pull request GitHub d'un dépôt relié à un site.
 *
 * Distincte de l'événement lu `auto:deploiement:…` (annotations/auto.ts : mise en ligne VÉRIFIÉE) : ici c'est la FUSION de la PR.
 * Idempotente : la clé `ref = « pr:<dépôt>#<numéro> »` est unique par site ; un doublon (relecture, réconciliation, course) ne crée rien
 * et ne lève jamais d'exception. Source `autopilot` : l'annotation n'est ni modifiable ni supprimable depuis l'écran (voir store.ts).
 */
import { prisma } from "@/lib/db";
import { maskSecrets } from "../superviseur/masque";
import { routesProbables } from "../superviseur/pr-lecture";
import { cleanLabel } from "./schema";
import { ANNOTATION_LABEL_MAX, ANNOTATION_URL_MAX } from "./types";

export const ANNOTATION_DETAIL_MAX = 2000;
const FICHIERS_DETAIL_MAX = 20;

export interface EntreeAnnotationPr {
  siteId: string;
  /** « proprietaire/depot ». */
  depot: string;
  numero: number;
  /** Titre de la PR (texte tiers : masqué ici). */
  titre: string;
  url: string;
  mergedAt: Date;
  commitSha: string | null;
  fichiers: string[];
  /** Page du site connue (recommandation qui a produit la PR), sinon null. */
  pageUrl: string | null;
  origine: "FUSION" | "RECONSTITUTION";
}

export interface ResultatAnnotationPr {
  cree: boolean;
  id: string | null;
  ref: string;
}

/** Sous-ensemble de Prisma utilisé (permet un faux client dans les tests). */
export interface BaseAnnotations {
  seoChartAnnotation: Pick<typeof prisma.seoChartAnnotation, "findFirst" | "create">;
}

export const refAnnotationPr = (depot: string, numero: number): string => `pr:${depot}#${numero}`;

/** Pourquoi une PR fusionnée ne peut changer aucune page du site (`hors_site` : plusieurs de ces familles à la fois). */
export type RaisonSansEffet = "dependances" | "documentation" | "integration_continue" | "tests" | "hors_site";

/**
 * Dossiers servis tels quels (`public/`) ou dont les fichiers sont des routes par convention (`pages/`, `app/`), à la racine, sous `src/`
 * ou dans une application d'un monorepo : un fichier qui s'y trouve n'est JAMAIS « sans effet », quel que soit son nom.
 */
const TOUJOURS_SERVI = /^((apps|packages)\/[^/]+\/)?(src\/)?(public|pages|app)\//;

/**
 * Fichiers d'un dépôt de site qui ne changent aucune page servie. Liste volontairement courte et certaine :
 * - dépendances : manifeste et verrous seuls (une PR qui ne touche qu'eux est une mise à jour d'outillage, même faite à la main) ;
 * - documentation : Markdown sous `docs/` (rapports, notes) et fichiers connus de la racine. PAS le reste de `docs/` (export statique,
 *   site de documentation en `.mdx`), ni un Markdown ailleurs (article, page), ni un `.md` quelconque à la racine (il peut être lu par une page) ;
 * - tests : dossiers de tests de la racine, `__tests__/`, fichiers `.test.` / `.spec.`.
 */
const FAMILLES_SANS_EFFET: { raison: Exclude<RaisonSansEffet, "hors_site">; motif: RegExp }[] = [
  { raison: "dependances", motif: /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/ },
  { raison: "integration_continue", motif: /^\.github\// },
  { raison: "documentation", motif: /^(docs\/.+\.md|(README|CHANGELOG|CONTRIBUTING|LICENSE|SECURITY|CLAUDE|AGENTS|HANDOFF[^/]*)\.md)$/ },
  { raison: "tests", motif: /^(e2e|tests?|__tests__)\/|(^|\/)__tests__\/|\.(test|spec)\.[cm]?[jt]sx?$/ },
];

/**
 * Raison pour laquelle une PR fusionnée ne marque pas la courbe (elle ne change aucune page : mise à jour de dépendances, rapport ou
 * documentation du dépôt, intégration continue, tests), sinon `null`. Dans le doute (liste de fichiers vide, inconnue ou coupée), `null` :
 * la PR est annotée. Même règle à la fusion et à la reconstitution. `fichiers` doit contenir aussi les ANCIENS chemins des renommages :
 * une page déplacée vers `docs/` reste un changement de page.
 */
export function raisonSansEffet(pr: { brancheTete?: string | null; fichiers: string[]; fichiersTronques?: boolean }): RaisonSansEffet | null {
  if (pr.brancheTete?.startsWith("dependabot/")) return "dependances";
  if (pr.fichiers.length === 0 || pr.fichiersTronques) return null;
  const raisons = new Set<Exclude<RaisonSansEffet, "hors_site">>();
  for (const fichier of pr.fichiers) {
    const famille = TOUJOURS_SERVI.test(fichier) ? undefined : FAMILLES_SANS_EFFET.find((f) => f.motif.test(fichier));
    if (!famille) return null;
    raisons.add(famille.raison);
  }
  return raisons.size === 1 ? [...raisons][0]! : "hors_site";
}

/** « PR n°42 : titre », coupé proprement à 80 caractères avec « … ». */
export function libelleAnnotationPr(numero: number, titre: string): string {
  const propre = cleanLabel(maskSecrets(titre));
  const base = propre ? `PR n°${numero} : ${propre}` : `PR n°${numero}`;
  return base.length <= ANNOTATION_LABEL_MAX ? base : `${base.slice(0, ANNOTATION_LABEL_MAX - 1).trimEnd()}…`;
}

function urlSure(url: string): string | null {
  if (url.length > ANNOTATION_URL_MAX) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/** JSON de détail borné à 2 000 caractères : on retire des fichiers puis des routes tant que c'est trop long. */
function detailBorne(entree: EntreeAnnotationPr): string {
  const probables = routesProbables(entree.fichiers);
  let fichiers = entree.fichiers.slice(0, FICHIERS_DETAIL_MAX).map((f) => f.slice(0, 200));
  let pages = probables.map((p) => p.slice(0, 200));
  const build = () =>
    JSON.stringify({
      pr: entree.numero,
      depot: entree.depot,
      mergedAt: entree.mergedAt.toISOString(),
      commit: entree.commitSha,
      pages: entree.pageUrl ? [entree.pageUrl.slice(0, 300)] : [],
      pagesProbables: pages,
      fichiers,
      nombreFichiers: entree.fichiers.length,
      origine: entree.origine,
    });
  let json = build();
  while (json.length > ANNOTATION_DETAIL_MAX && (fichiers.length > 0 || pages.length > 0)) {
    if (fichiers.length > 0) fichiers = fichiers.slice(0, Math.floor(fichiers.length / 2));
    else pages = pages.slice(0, Math.floor(pages.length / 2));
    json = build();
  }
  return json.length > ANNOTATION_DETAIL_MAX ? JSON.stringify({ pr: entree.numero, depot: entree.depot.slice(0, 200), origine: entree.origine }) : json;
}

/** Crée l'annotation « Mise en ligne » d'une PR fusionnée, une seule fois par site et par PR. */
export async function annoterPrFusionnee(entree: EntreeAnnotationPr, db: BaseAnnotations = prisma): Promise<ResultatAnnotationPr> {
  const ref = refAnnotationPr(entree.depot, entree.numero);
  const existante = await db.seoChartAnnotation.findFirst({ where: { siteId: entree.siteId, ref }, select: { id: true } });
  if (existante) return { cree: false, id: existante.id, ref };
  try {
    const ligne = await db.seoChartAnnotation.create({
      data: {
        siteId: entree.siteId,
        date: entree.mergedAt.toISOString().slice(0, 10),
        type: "deploy",
        label: libelleAnnotationPr(entree.numero, entree.titre),
        url: urlSure(entree.url),
        source: "autopilot",
        ref,
        detail: detailBorne(entree),
      },
      select: { id: true },
    });
    return { cree: true, id: ligne.id, ref };
  } catch (err) {
    if ((err as { code?: string } | null)?.code === "P2002") return { cree: false, id: null, ref };
    throw err;
  }
}
