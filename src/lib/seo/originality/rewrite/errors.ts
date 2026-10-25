import { HttpError } from "@/lib/http";

/** Codes applicatifs de la réécriture anti-reprise (en plus du statut HTTP). */
export type RewriteErrorCode = "run_stale" | "cap_reached" | "cost_changed";

/** Erreur HTTP portant un code applicatif : `{ error, code }` avec son statut (+ champs ajoutés au corps). */
export class RewriteHttpError extends HttpError {
  constructor(
    status: number,
    message: string,
    public readonly code: RewriteErrorCode,
    public readonly extra: Record<string, unknown> = {},
  ) {
    super(status, message);
    this.name = "RewriteHttpError";
  }
}
