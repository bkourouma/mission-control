/**
 * Enveloppe des routes `.../originalite/reecriture/**` : comme `originalityHandler`, et une `RewriteHttpError` garde son code
 * applicatif (`{ error, code }`, plus les champs ajoutés au corps).
 */
import { originalityHandler } from "@/lib/seo/originality/route-kit";
import { json } from "@/lib/seo/writing/route-kit";
import { RewriteHttpError } from "./errors";

export function rewriteHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return originalityHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof RewriteHttpError) return json({ ...err.extra, error: err.message, code: err.code }, err.status);
      throw err;
    }
  });
}
