/**
 * Aides communes des routes `/api/seo/[siteId]/mots-cles/{recherche,listes,strategie,envoi,export}/**`.
 *
 * Codes de réponse (tous avec `{ error: "message français" }`, plus `code` pour les refus que l'écran distingue) :
 *  - 400 corps ou paramètre invalide ; 404 site (ou ressource du site) inconnu ;
 *  - 402 `cap_reached` : plafond mensuel DataForSEO atteint, rien n'a été envoyé ;
 *  - 409 conflit : site archivé (`site_archived`), nom de liste déjà pris, stratégie déjà en cours, coût qui a changé (`cost_changed`) ;
 *  - 503 `not_configured` : identifiants DataForSEO absents ; 502 : DataForSEO a échoué (message traduit, sans secret).
 */
import { apiHandler, HttpError, notFound } from "@/lib/http";
import { DataForSeoApiError, DataForSeoCapReachedError, DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";

export const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Réponse JSON qui n'est jamais mise en cache. */
export function jsonNoStore(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

/** Erreur HTTP portant un code stable lisible par l'écran. */
export class CodedHttpError extends HttpError {
  constructor(
    status: number,
    message: string,
    public readonly code: string,
  ) {
    super(status, message);
    this.name = "CodedHttpError";
  }
}

export interface KeywordSite {
  id: string;
  name: string;
  domain: string;
  country: string;
  language: string;
  archivedAt: Date | null;
}

/**
 * Site de la route ; 404 s'il n'existe pas. `paid: true` (appel DataForSEO) ou `write: true` (écriture) refusent un site archivé (409).
 * Toute lecture ou écriture d'une route passe par ce contrôle, puis filtre ses requêtes sur `site.id` (isolation par site).
 */
export async function loadKeywordSite(siteId: string, opts: { paid?: boolean; write?: boolean } = {}): Promise<KeywordSite> {
  const { prisma } = await import("@/lib/db");
  const site = await prisma.site.findUnique({
    where: { id: siteId },
    select: { id: true, name: true, domain: true, country: true, language: true, archivedAt: true },
  });
  if (!site) throw notFound("Site");
  if ((opts.paid || opts.write) && site.archivedAt) {
    throw new CodedHttpError(
      409,
      opts.paid
        ? "Ce site est archivé : plus aucun appel payant n'est lancé. Désarchivez-le pour faire une recherche."
        : "Ce site est archivé : désarchivez-le pour modifier ses mots-clés.",
      "site_archived",
    );
  }
  return site;
}

/** Traduit une erreur du moteur en réponse HTTP ; null si l'erreur n'est pas de ce domaine. */
export function keywordErrorResponse(err: unknown): Response | null {
  if (err instanceof CodedHttpError) return Response.json({ error: err.message, code: err.code }, { status: err.status, headers: NO_STORE });
  if (err instanceof DataForSeoCapReachedError) {
    return Response.json({ error: err.message, code: "cap_reached", spentUsd: err.spentUsd, capUsd: err.capUsd, estimatedUsd: err.estimatedUsd }, { status: 402, headers: NO_STORE });
  }
  if (err instanceof DataForSeoNotConfiguredError) {
    return Response.json({ error: err.message, code: "not_configured" }, { status: 503, headers: NO_STORE });
  }
  if (err instanceof DataForSeoApiError) {
    return Response.json({ error: err.message, code: err.code }, { status: err.code === "invalid_param" ? 400 : 502, headers: NO_STORE });
  }
  return null;
}

/** `apiHandler` + traduction des erreurs DataForSEO (402, 503, 502) et des erreurs à code (409). */
export function keywordRoute<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return apiHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      const response = keywordErrorResponse(err);
      if (response) return response;
      throw err;
    }
  });
}
