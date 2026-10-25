import { HttpError } from "@/lib/http";
import { json, writingHandler } from "@/lib/seo/writing/route-kit";

/** Codes applicatifs lisibles par l'écran (en plus du statut HTTP). */
export type PageScanErrorCode = "site_archived" | "scan_running" | "no_pages" | "scan_finished";

/** Erreur HTTP portant un code applicatif : `{ error, code }` avec son statut. */
export class PageScanHttpError extends HttpError {
  constructor(
    status: number,
    message: string,
    public readonly code: PageScanErrorCode,
  ) {
    super(status, message);
    this.name = "PageScanHttpError";
  }
}

/** Enveloppe des routes `originalite-pages/**` : comme `writingHandler`, mais une `PageScanHttpError` garde son code applicatif. */
export function pageScanHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return writingHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof PageScanHttpError) return json({ error: err.message, code: err.code }, err.status);
      throw err;
    }
  });
}
