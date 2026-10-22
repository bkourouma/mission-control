/**
 * Logique pure de la barre de recherche de mots-clés : validation de la saisie et listes de choix.
 */
import { keywordSearchParamsSchema, type KeywordSearchParams } from "@/lib/seo/keywords-research/types";
import { LANGUAGE_OPTIONS, LOCATION_OPTIONS, languageLabel, locationLabel, type LanguageOption, type LocationOption } from "./location-options";

export type SearchValidation = { ok: true; params: KeywordSearchParams } | { ok: false; error: string };

/** Valide la saisie ; en cas d'échec, renvoie le premier message français du contrat. */
export function validateSearchInput(input: { query: string; locationCode: number; languageCode: string }): SearchValidation {
  const parsed = keywordSearchParamsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "La recherche est invalide." };
  return { ok: true, params: parsed.data };
}

/** Pays proposés : la liste habituelle, plus le pays par défaut du site s'il n'y figure pas. */
export function locationChoices(defaultCode: number): LocationOption[] {
  const list = [...LOCATION_OPTIONS];
  if (!list.some((o) => o.code === defaultCode)) list.unshift({ code: defaultCode, iso: String(defaultCode), label: locationLabel(defaultCode) });
  return list;
}

/** Langues proposées : la liste habituelle, plus la langue par défaut du site si elle n'y figure pas. */
export function languageChoices(defaultCode: string): LanguageOption[] {
  const list = [...LANGUAGE_OPTIONS];
  if (!list.some((o) => o.code === defaultCode)) list.unshift({ code: defaultCode, label: languageLabel(defaultCode) });
  return list;
}
