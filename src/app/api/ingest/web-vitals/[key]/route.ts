import { emptyResponse, handleVitalsBeacon, preflightResponse } from "@/lib/seo/web-vitals/ingest";

export const dynamic = "force-dynamic";

/**
 * Point d'entrée PUBLIC du script public/mc-vitals.js (navigateurs des visiteurs, aucune session, aucun jeton : la clé du chemin
 * est publique). Réponses toujours SANS CORPS : 204 accepté ; 404 clé refusée ; 400 / 413 / 415 corps refusé ; 429 débit dépassé.
 * Pas d'`apiHandler` ici : il renverrait un message JSON détaillé. Détails et ordre des contrôles : src/lib/seo/web-vitals/ingest.ts.
 */
export async function POST(req: Request, ctx: { params: Promise<{ key: string }> }): Promise<Response> {
  let key: unknown;
  try {
    ({ key } = await ctx.params);
  } catch {
    return emptyResponse(404);
  }
  return emptyResponse(await handleVitalsBeacon(req, key));
}

/** Pré-vol CORS éventuel : 204 avec les seuls en-têtes nécessaires (POST, Content-Type). */
export async function OPTIONS(): Promise<Response> {
  return preflightResponse();
}
