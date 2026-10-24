/**
 * Enveloppe des routes `/api/seo/[siteId]/redaction/documents/[docId]/originalite/**` : comme `writingHandler`, mais une
 * `OriginalityHttpError` garde son code applicatif (`{ error, code }`).
 */
import { json, writingHandler } from "@/lib/seo/writing/route-kit";
import { OriginalityHttpError } from "./errors";

export function originalityHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return writingHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof OriginalityHttpError) return json({ ...err.extra, error: err.message, code: err.code }, err.status);
      throw err;
    }
  });
}
