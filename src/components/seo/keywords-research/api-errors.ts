/**
 * Erreurs de l'accès aux routes de recherche de mots-clés.
 *
 * `CodedApiError` est une `ApiError` qui garde le code stable renvoyé par le serveur (`cap_reached`, `not_configured`,
 * `site_archived`, `cost_changed`, `search_not_cached`…). `CostChangedError` signale un devis dépassé entre l'affichage et
 * la confirmation : elle porte le nouveau devis pour que l'écran le présente sans repartir de zéro.
 */
import { ApiError } from "@/lib/api-client";
import type { KeywordQuote } from "./api-types";

export class CodedApiError extends ApiError {
  constructor(
    status: number,
    message: string,
    public readonly code: string | null,
  ) {
    super(status, message);
    this.name = "CodedApiError";
  }
}

export class CostChangedError extends CodedApiError {
  constructor(
    message: string,
    /** Nouveau devis ; nul si le serveur n'a pas pu le recalculer (l'écran affiche alors seulement le message). */
    public readonly quote: KeywordQuote | null,
  ) {
    super(409, message, "cost_changed");
    this.name = "CostChangedError";
  }
}

/** Message affiché quand le coût a changé depuis le devis. */
export const COST_CHANGED_NOTICE = "Le coût de cette recherche a changé depuis l’affichage du devis. Vérifiez le nouveau montant ci-dessous avant de confirmer.";

export function isCostChangedError(error: unknown): error is CostChangedError {
  return error instanceof CostChangedError;
}

/** Code du serveur d'une erreur, s'il y en a un. */
export function errorCode(error: unknown): string | null {
  return error instanceof CodedApiError ? error.code : null;
}
