import type { RecommendationStatus } from "@/lib/seo/superviseur/types";
import { DEFAULT_STAGE } from "./logic";
import type { InboxFilters } from "./types";

/** Changement de filtres quand on choisit une valeur dans la liste « Statut » : un statut précis remplace l'étape ; vide = retour à l'étape par défaut. */
export function statusSelectPatch(value: string): Partial<InboxFilters> {
  return value ? { status: value as RecommendationStatus, stage: "" } : { status: "", stage: DEFAULT_STAGE };
}
