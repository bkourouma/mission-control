/**
 * Aides communes aux outils de tâches et de réglages du chat (lot 4). Pures ou presque : aucune lecture d'environnement,
 * aucun accès à la base à l'import.
 *
 * Règle d'or du lot : chaque outil écrit par le SERVICE métier qu'appelle la route API de l'écran correspondant (validations,
 * anti-doublon, limites, journaux), jamais par une écriture Prisma directe. Les services lèvent des `HttpError` (404, 409…) :
 * `echecDepuisErreur` les traduit en refus métier lisibles (`echec(code, message)`), jamais en exception.
 */
import { ZodError } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { HttpError } from "@/lib/http";
import { echec, type ResultatEchec } from "../contrat";
import type { ChatToolErrorCode } from "../../types";

/** Traduit le code HTTP d'un service en code d'erreur d'outil. */
function codePourStatut(status: number): ChatToolErrorCode {
  if (status === 404) return "INTROUVABLE";
  if (status === 403) return "NON_AUTORISE";
  if (status === 400 || status === 422) return "ENTREES_INVALIDES";
  if (status === 409 || status === 503 || status === 502) return "INDISPONIBLE";
  return "ERREUR";
}

/**
 * Refus métier d'un service (HttpError) ou erreur de validation (ZodError) : renvoie `echec(code, message)` avec le message
 * français du service. Toute autre erreur est RELEVÉE (le moteur la journalise et renvoie un message générique).
 */
export function echecDepuisErreur(erreur: unknown): ResultatEchec {
  if (erreur instanceof HttpError) {
    const code = codePourStatut(erreur.status);
    if (code === "ERREUR") throw erreur;
    return echec(code, erreur.message);
  }
  if (erreur instanceof ZodError) {
    const premier = erreur.issues[0];
    const chemin = premier?.path.length ? ` (« ${premier.path.join(".")} »)` : "";
    return echec("ENTREES_INVALIDES", `${premier?.message ?? "Valeur invalide"}${chemin}`);
  }
  throw erreur;
}

export interface SiteLu {
  readonly id: string;
  readonly name: string;
  readonly domain: string;
  readonly archivedAt: Date | null;
}

/**
 * Site existant pour une ÉCRITURE : introuvable -> `INTROUVABLE` ; archivé -> `INDISPONIBLE` (même règle que les routes, qui
 * refusent les écritures sur un site archivé). Lecture seule.
 */
export async function chargerSiteEcriture(prisma: PrismaClient, siteId: string): Promise<SiteLu | ResultatEchec> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, archivedAt: true } });
  if (!site) return echec("INTROUVABLE", "Ce site n'existe pas.");
  if (site.archivedAt) return echec("INDISPONIBLE", "Ce site est archivé : il faut le réactiver avant de le modifier.");
  return site;
}

/** Vrai si `valeur` est un refus (résultat d'échec) plutôt qu'une valeur lue. */
export function estEchec(valeur: unknown): valeur is ResultatEchec {
  return typeof valeur === "object" && valeur !== null && (valeur as { ok?: unknown }).ok === false;
}

/** Chemins d'écran (relatifs à l'application) pour retrouver ce que l'outil vient de créer. */
export const chemins = {
  actionsSeo: (siteId: string) => `/seo/${siteId}/actions`,
  motsCles: (siteId: string) => `/seo/${siteId}/mots-cles`,
  concurrents: (siteId: string) => `/seo/${siteId}/concurrents`,
  alertes: (siteId: string) => `/seo/${siteId}/alertes`,
  redaction: (siteId: string) => `/seo/${siteId}/redaction`,
  documentRedaction: (siteId: string, docId: string) => `/seo/${siteId}/redaction/${docId}`,
  projet: (projetId: string) => `/projects/${projetId}`,
  run: (runId: string) => `/runs/${runId}`,
  parametresSeo: (siteId: string) => `/seo/${siteId}/parametres`,
} as const;

/** Texte borné sur une ligne (pour un résumé de carte) : espaces ramenés à un seul, coupé avec « … » au-delà de `max`. */
export function borner(texte: string, max: number): string {
  const t = texte.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, Math.max(0, max - 1))}…` : t;
}

/** Dollars lisibles pour un résumé : « 12,50 $ ». */
export function dollars(n: number): string {
  return `${(Math.round(n * 100) / 100).toFixed(2).replace(".", ",")} $`;
}

/**
 * Texte lu en base, cité dans un résumé de carte : une ligne, borné à `max`, et les guillemets français « » du texte remplacés par
 * des guillemets droits (une citation ne peut ainsi pas se refermer toute seule, ni imiter la fin de la phrase du serveur).
 */
export function cite(texte: string, max: number): string {
  return `« ${borner(texte.replace(/[«»]/g, '"'), max)} »`;
}

/** Clés qui désignent le site de la conversation dans les dépôts de projet : son identifiant et son identifiant Umami. */
export async function clesDuSite(prisma: PrismaClient, siteId: string): Promise<ReadonlySet<string>> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true } });
  return new Set([siteId, ...(site?.umamiWebsiteId ? [site.umamiWebsiteId] : [])]);
}

/**
 * Périmètre d'un PROJET pour une conversation. En conversation générale (`siteConversation === null`) : aucune lecture, rien ne
 * change (renvoie `null`). En conversation rattachée à un site : le projet doit avoir au moins un dépôt relié à CE site et aucun
 * dépôt relié à un autre site ; sinon `NON_AUTORISE` (un projet sans dépôt relié, ou relié ailleurs, n'est pas celui du site).
 * Projet inconnu : `INTROUVABLE`. Lecture seule ; renvoie `null` quand le projet est dans le périmètre.
 */
export async function controlerProjetDuSite(prisma: PrismaClient, projetId: string, siteConversation: string | null): Promise<ResultatEchec | null> {
  if (siteConversation === null) return null;
  const projet = await prisma.project.findUnique({ where: { id: projetId }, select: { repos: { select: { siteId: true } } } });
  if (!projet) return echec("INTROUVABLE", "Ce projet n'existe pas.");
  const miennes = await clesDuSite(prisma, siteConversation);
  const cles = projet.repos.map((r) => r.siteId).filter((c): c is string => c !== null);
  if (cles.length === 0 || cles.some((c) => !miennes.has(c))) {
    return echec(
      "NON_AUTORISE",
      cles.length === 0
        ? "Ce projet n'a aucun dépôt relié à ce site : il ne peut pas être modifié depuis une discussion rattachée à un site."
        : "Ce projet a un dépôt relié à un autre site que celui de la conversation : il ne peut pas être modifié depuis cette discussion.",
    );
  }
  return null;
}
