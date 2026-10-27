import { HttpError } from "@/lib/http";
import type { RecommendationFilter } from "@/lib/seo/superviseur/store";
import {
  RECOMMENDATION_KINDS,
  RECOMMENDATION_PRIORITIES,
  RECOMMENDATION_SOURCES,
  RECOMMENDATION_STATUSES,
} from "@/lib/seo/superviseur/types";

/** Analyse pure des paramètres d'URL de la liste des recommandations (aucun accès à la base). */

export const LIMITE_PAR_DEFAUT = 50;
export const LIMITE_MAX = 200;

/** Découpe un paramètre (répétable, valeurs séparées par des virgules). Absent ou vide : `undefined` (pas de filtre). */
function listeBrute(params: URLSearchParams, nom: string): string[] | undefined {
  const valeurs = params
    .getAll(nom)
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v) => v !== "");
  if (valeurs.length === 0) return undefined;
  return [...new Set(valeurs)];
}

function listeValidee<T extends string>(params: URLSearchParams, nom: string, autorisees: readonly T[]): T[] | undefined {
  const valeurs = listeBrute(params, nom);
  if (!valeurs) return undefined;
  const inconnue = valeurs.find((v) => !(autorisees as readonly string[]).includes(v));
  if (inconnue !== undefined) {
    throw new HttpError(400, `Valeur inconnue pour « ${nom} » : ${inconnue.slice(0, 60)}. Valeurs admises : ${autorisees.join(", ")}.`);
  }
  return valeurs as T[];
}

function entier(params: URLSearchParams, nom: string): number | undefined {
  const brut = params.get(nom)?.trim();
  if (brut === undefined || brut === "") return undefined;
  if (!/^-?\d{1,9}$/.test(brut)) throw new HttpError(400, `Le paramètre « ${nom} » doit être un nombre entier.`);
  return Number(brut);
}

export interface FiltresAnalyses {
  filter: RecommendationFilter;
  /** Sites demandés (pour les compteurs par statut), `undefined` = tous les sites. */
  siteIds: string[] | undefined;
  /** Valeurs effectives après bornage. */
  limit: number;
  offset: number;
}

/** Analyse les paramètres `site`, `status`, `priority`, `kind`, `source`, `q`, `sort`, `limit`, `offset`. Valeur inconnue : HttpError 400. */
export function analyserFiltres(params: URLSearchParams): FiltresAnalyses {
  const siteIds = listeBrute(params, "site");
  const sortBrut = params.get("sort")?.trim() ?? "";
  if (sortBrut !== "" && sortBrut !== "priority" && sortBrut !== "recent") {
    throw new HttpError(400, `Valeur inconnue pour « sort » : ${sortBrut.slice(0, 60)}. Valeurs admises : priority, recent.`);
  }
  // Bornage silencieux : limit dans [1, 200] (50 par défaut), offset ≥ 0. Seul un texte non numérique est refusé (400).
  const limit = Math.min(LIMITE_MAX, Math.max(1, entier(params, "limit") ?? LIMITE_PAR_DEFAUT));
  const offset = Math.max(0, entier(params, "offset") ?? 0);
  const search = params.get("q")?.trim().slice(0, 200);

  const filter: RecommendationFilter = { sort: sortBrut === "recent" ? "recent" : "priority", limit, offset };
  if (siteIds) filter.siteIds = siteIds;
  const statuses = listeValidee(params, "status", RECOMMENDATION_STATUSES);
  if (statuses) filter.statuses = statuses;
  const priorities = listeValidee(params, "priority", RECOMMENDATION_PRIORITIES);
  if (priorities) filter.priorities = priorities;
  const kinds = listeValidee(params, "kind", RECOMMENDATION_KINDS);
  if (kinds) filter.kinds = kinds;
  const sources = listeValidee(params, "source", RECOMMENDATION_SOURCES);
  if (sources) filter.sources = sources;
  if (search) filter.search = search;
  return { filter, siteIds, limit, offset };
}

/**
 * Nettoie le motif d'un rejet (texte libre, jamais interprété) : retours à la ligne normalisés, autres caractères de contrôle
 * retirés, blancs de bord supprimés. Vide : `null`.
 */
export function nettoyerMotif(brut: string | null | undefined): string | null {
  if (!brut) return null;
  const propre = brut.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, "").trim();
  return propre === "" ? null : propre;
}
