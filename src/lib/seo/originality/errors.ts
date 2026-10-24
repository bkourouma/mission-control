import { HttpError } from "@/lib/http";

/** Codes applicatifs lisibles par l'écran (en plus du statut HTTP). */
export type OriginalityErrorCode =
  | "site_archived"
  | "run_running"
  | "no_text"
  | "no_location"
  | "not_configured"
  | "cap_reached"
  | "cost_changed"
  | "not_ready";

/** Erreur HTTP portant un code applicatif : `{ error, code }` avec son statut. */
export class OriginalityHttpError extends HttpError {
  constructor(
    status: number,
    message: string,
    public readonly code: OriginalityErrorCode,
    /** Champs ajoutés au corps JSON (ex. le devis à jour pour `cost_changed`). */
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(status, message);
    this.name = "OriginalityHttpError";
  }
}
