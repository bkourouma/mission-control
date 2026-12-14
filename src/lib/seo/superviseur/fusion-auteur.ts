/**
 * « Qui a fusionné cette pull request, et quand ? » pour une recommandation de code.
 *
 * Trois origines, toutes lues en base (aucun appel réseau dans `lireAuteurFusion`) :
 * - `AUTOPILOTE` : fusion automatique (`AutopilotRecState.mergedBy = AUTOPILOT`, événement `MERGED` d'acteur AUTOPILOT) ;
 * - `CHAT` : fusion demandée par l'utilisateur dans la discussion (même `mergedBy = AUTOPILOT` : décision du superviseur, mais l'événement
 *   `MERGED` porte l'acteur USER, voir `mergeRecommendationNow`) ;
 * - `GITHUB` : fusion FAITE À LA MAIN sur GitHub. `mergedBy = USER`, `mergedAt` et `mergeCommitSha` de l'état, plus `mergedByLogin` (login de
 *   la personne), sont écrits par `synchroniserFusionGithub`, que le suivi des PR appelle (worker, toutes les 10 minutes) avec le jeton GitHub
 *   déjà configuré (`GITHUB_TOKEN`, lecture seule). Tant que la synchronisation n'a pas eu lieu, l'origine est `INCONNUE`.
 *
 * `synchroniserFusionGithub` ne touche JAMAIS une fusion de l'autopilote (ni du chat) : seule une PR sans intention de fusion automatique
 * est renseignée. Idempotente (rien n'est réécrit si l'état est déjà complet). Ne lève jamais : un GitHub injoignable est un résultat.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import { prisma as prismaParDefaut } from "@/lib/db";
import { findSiteRepo } from "../autopilote/depot-site";
import { githubToken, GithubIndisponible } from "./github";
import { lireFusionPullRequest, type LectureFusion } from "./pr-lecture";

export type OrigineFusion = "AUTOPILOTE" | "CHAT" | "GITHUB" | "INCONNUE";

export interface AuteurFusion {
  origine: OrigineFusion;
  /** Phrase prête à afficher : « Autopilote », « Vous, depuis la discussion (chat) », « Manuellement sur GitHub par login »… */
  libelle: string;
  /** Login GitHub de la personne, seulement pour `GITHUB` (et seulement s'il a pu être lu). */
  login: string | null;
  /** Date de fusion ; null si inconnue (synchronisation pas encore faite). */
  le: Date | null;
  /** Commit de fusion sur la branche principale, s'il est connu. */
  commit: string | null;
}

export const LIBELLES_ORIGINE: Record<OrigineFusion, string> = {
  AUTOPILOTE: "Autopilote (fusion automatique)",
  CHAT: "Vous, depuis la discussion (chat)",
  GITHUB: "À la main, sur GitHub",
  INCONNUE: "Fusionnée sur GitHub (auteur et date en cours de synchronisation)",
};

/** Libellé d'une origine, avec le login quand il est connu (« À la main, sur GitHub, par octocat »). */
export function libelleAuteur(origine: OrigineFusion, login: string | null): string {
  return origine === "GITHUB" && login ? `${LIBELLES_ORIGINE.GITHUB}, par ${login}` : LIBELLES_ORIGINE[origine];
}

type Lecteur = Pick<PrismaClient, "seoRecommendation" | "autopilotRecState" | "autopilotEvent">;

/**
 * Qui a fusionné la PR de cette recommandation. `null` si la PR n'est pas fusionnée (ou si la recommandation n'existe pas / n'a pas de PR).
 * Aucune écriture, aucun réseau.
 */
export async function lireAuteurFusion(recommendationId: string, client: Lecteur = prismaParDefaut): Promise<AuteurFusion | null> {
  const rec = await client.seoRecommendation.findUnique({ where: { id: recommendationId }, select: { kind: true, prNumber: true, prState: true, status: true } });
  if (!rec || rec.kind !== "CODE" || rec.prNumber === null) return null;
  const etat = await client.autopilotRecState.findUnique({ where: { recommendationId }, select: { mergedBy: true, mergedAt: true, mergeCommitSha: true, mergedByLogin: true } });
  const fusionneeSelonSuivi = rec.prState === "MERGED" || ["MERGED", "DEPLOYING", "ROLLED_BACK"].includes(rec.status) || etat?.mergedAt != null;
  if (!fusionneeSelonSuivi) return null;

  // L'intention de fusion de l'autopilote est posée AVANT l'appel à GitHub (`mergedAt` renseigné) : sans confirmation (commit absent) et sans
  // statut fusionné, ce n'est pas encore une fusion.
  if (etat?.mergedBy === "AUTOPILOT" && etat.mergedAt) {
    const confirmee = etat.mergeCommitSha !== null || rec.prState === "MERGED" || ["MERGED", "DEPLOYING", "DONE", "ROLLED_BACK"].includes(rec.status);
    if (!confirmee) return null;
    const evenement = await client.autopilotEvent.findFirst({ where: { recommendationId, type: "MERGED" }, orderBy: { createdAt: "desc" }, select: { actor: true } });
    const origine: OrigineFusion = evenement?.actor === "USER" ? "CHAT" : "AUTOPILOTE";
    return { origine, libelle: libelleAuteur(origine, null), login: null, le: etat.mergedAt, commit: etat.mergeCommitSha };
  }
  if (etat?.mergedBy === "USER" && etat.mergedAt) {
    return { origine: "GITHUB", libelle: libelleAuteur("GITHUB", etat.mergedByLogin), login: etat.mergedByLogin, le: etat.mergedAt, commit: etat.mergeCommitSha };
  }
  return { origine: "INCONNUE", libelle: LIBELLES_ORIGINE.INCONNUE, login: null, le: null, commit: etat?.mergeCommitSha ?? null };
}

// ── Synchronisation des fusions faites à la main ─────────────

export type ResultatSynchro = "ECRITE" | "DEJA_A_JOUR" | "NON_FUSIONNEE" | "AUTOPILOTE" | "SANS_PR_OU_DEPOT" | "GITHUB_INDISPONIBLE";

export interface DepsSynchro {
  /**
   * Lecture de la fusion d'une PR (UNE requête GitHub, lecture seule). Absente : lecture réelle avec `GITHUB_TOKEN` ; `null` : aucune lecture
   * (tests, ou pas de jeton) : la synchronisation répond `GITHUB_INDISPONIBLE` sans rien faire.
   */
  lireFusion?: ((depot: string, numero: number) => Promise<LectureFusion | null>) | null;
  prisma?: PrismaClient;
}

/** Lecture réelle (jeton GitHub du serveur, lecture seule), ou `null` sans jeton. */
export function lecteurFusionParDefaut(): ((depot: string, numero: number) => Promise<LectureFusion | null>) | null {
  return githubToken() ? (depot, numero) => lireFusionPullRequest(depot, numero) : null;
}

/**
 * Lit sur GitHub qui a fusionné la PR de la recommandation et l'écrit dans l'état (mergedBy = USER, mergedAt, mergeCommitSha, mergedByLogin).
 * Seulement pour une PR fusionnée SANS intention de fusion automatique ; ne remplace jamais une fusion de l'autopilote ou du chat.
 */
export async function synchroniserFusionGithub(recommendationId: string, deps: DepsSynchro = {}): Promise<ResultatSynchro> {
  const client = deps.prisma ?? prismaParDefaut;
  const lire = deps.lireFusion === undefined ? lecteurFusionParDefaut() : deps.lireFusion;
  const rec = await client.seoRecommendation.findUnique({ where: { id: recommendationId }, select: { kind: true, siteId: true, prNumber: true } });
  if (!rec || rec.kind !== "CODE" || rec.prNumber === null) return "SANS_PR_OU_DEPOT";
  const etat = await client.autopilotRecState.findUnique({ where: { recommendationId }, select: { mergedBy: true, mergedAt: true, mergedByLogin: true, mergeCommitSha: true } });
  if (etat?.mergedBy === "AUTOPILOT" && etat.mergedAt) return "AUTOPILOTE";
  // Complet : un login absent de GitHub (compte supprimé) ne relance pas la lecture à chaque passage.
  if (etat?.mergedBy === "USER" && etat.mergedAt) return "DEJA_A_JOUR";
  if (!lire) return "GITHUB_INDISPONIBLE";
  const info = await findSiteRepo(rec.siteId).catch(() => null);
  if (!info) return "SANS_PR_OU_DEPOT";
  let fusion: LectureFusion | null;
  try {
    fusion = await lire(info.repo, rec.prNumber);
  } catch (e) {
    if (e instanceof GithubIndisponible) return "GITHUB_INDISPONIBLE";
    throw e;
  }
  if (!fusion || fusion.etat !== "MERGED" || !fusion.mergedAt) return "NON_FUSIONNEE";
  // Relecture juste avant l'écriture : une intention de l'autopilote posée entre-temps l'emporte.
  const maintenant = await client.autopilotRecState.findUnique({ where: { recommendationId }, select: { mergedBy: true, mergedAt: true } });
  if (maintenant?.mergedBy === "AUTOPILOT" && maintenant.mergedAt) return "AUTOPILOTE";
  const donnees = { mergedBy: "USER", mergedAt: fusion.mergedAt, mergeCommitSha: fusion.mergeCommitSha, mergedByLogin: fusion.mergedBy };
  await client.autopilotRecState.upsert({ where: { recommendationId }, create: { recommendationId, ...donnees }, update: donnees });
  return "ECRITE";
}
