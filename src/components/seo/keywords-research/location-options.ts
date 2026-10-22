import { COUNTRY_LOCATION_CODES } from "@/lib/dataforseo/locations";

/** Pays proposés dans la barre de recherche (codes de lieu DataForSEO déjà utilisés par le suivi des positions). */
export interface LocationOption {
  code: number;
  iso: string;
  label: string;
}

const COUNTRY_LABELS: Record<string, string> = {
  fr: "France",
  ci: "Côte d'Ivoire",
  sn: "Sénégal",
  ma: "Maroc",
  tn: "Tunisie",
  dz: "Algérie",
  cm: "Cameroun",
  be: "Belgique",
  ch: "Suisse",
  ca: "Canada",
  us: "États-Unis",
  gb: "Royaume-Uni",
  de: "Allemagne",
  es: "Espagne",
  it: "Italie",
};

export const LOCATION_OPTIONS: readonly LocationOption[] = Object.entries(COUNTRY_LOCATION_CODES)
  .map(([iso, code]) => ({ iso, code, label: COUNTRY_LABELS[iso] ?? iso.toUpperCase() }))
  .sort((a, b) => (a.iso === "fr" ? -1 : b.iso === "fr" ? 1 : a.label.localeCompare(b.label, "fr")));

export interface LanguageOption {
  code: string;
  label: string;
}

export const LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { code: "fr", label: "Français" },
  { code: "en", label: "Anglais" },
  { code: "es", label: "Espagnol" },
  { code: "de", label: "Allemand" },
  { code: "it", label: "Italien" },
  { code: "ar", label: "Arabe" },
];

/** Libellé d'un lieu ; le code lui-même s'il est inconnu. */
export function locationLabel(code: number): string {
  return LOCATION_OPTIONS.find((o) => o.code === code)?.label ?? String(code);
}

/** Libellé d'une langue ; le code lui-même s'il est inconnu. */
export function languageLabel(code: string): string {
  return LANGUAGE_OPTIONS.find((o) => o.code === code)?.label ?? code;
}
