/**
 * Enveloppe des routes `/api/seo/[siteId]/visibilite-ia/**` : comme `writingHandler` (erreurs du client IA traduites en français,
 * jamais de secret), mais une `VisibilityHttpError` garde son code applicatif : `{ error, code }` avec son statut.
 */
import { json, writingHandler } from "@/lib/seo/writing/route-kit";
import { VisibilityHttpError } from "./service";

export function visibilityHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return writingHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof VisibilityHttpError) return json({ error: err.message, code: err.code }, err.status);
      throw err;
    }
  });
}
