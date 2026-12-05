/**
 * Libellés et mise en forme des justifications d'idées du plan d'actions, pour les écrans.
 * TypeScript pur : aucun import serveur, utilisable côté client comme côté serveur.
 *
 * Convention des clés (générateurs d'audit, de contenu et de recherche) : snake_case en français, sans accent ni anglais.
 * Une même notion garde le même nom partout (`impressions`, `clics`, `position_moyenne`, `mots_cles`, `exemples`…).
 * Un suffixe `_pct` signale un pourcentage DÉJÀ exprimé de 0 à 100 (jamais un ratio de 0 à 1) : `ctr_pct` = 12,5 veut dire 12,5 %.
 *
 * Unités (`RationaleUnit`) :
 *  - none        : nombre ou valeur sans unité (statut HTTP, booléen) ; aucun suffixe.
 *  - percent     : pourcentage de 0 à 100, affiché « 12,5 % ».
 *  - clicks      : clics, avec pluriel (« 1 clic », « 2 clics »).
 *  - impressions : impressions, avec pluriel.
 *  - sessions    : sessions, avec pluriel.
 *  - pages       : pages, avec pluriel.
 *  - keywords    : mots-clés, avec pluriel (« 1 mot-clé », « 2 mots-clés »).
 *  - position    : rang dans les résultats de recherche (décimales possibles), sans suffixe.
 *  - score       : note sur 100, affichée « 41 / 100 ».
 *  - days        : jours, avec pluriel.
 *  - count       : quantité entière ou décimale sans unité (occurrences, volume, profondeur…).
 *  - severity    : gravité d'audit (ERROR, WARNING, NOTICE) affichée en français ; une valeur déjà traduite reste telle quelle.
 *  - text        : texte renvoyé tel quel (l'échappement est fait par l'écran).
 * En français, le singulier s'applique aux valeurs de valeur absolue strictement inférieure à 2 (« 0 page », « 1,5 page »).
 */
import type { IdeaRationale } from "@/lib/seo/actions/types";

export type RationaleUnit = "none" | "percent" | "clicks" | "impressions" | "sessions" | "pages" | "keywords" | "position" | "score" | "days" | "count" | "severity" | "text";

/** Libellés français des gravités d'audit (clés techniques en anglais dans la base). */
export const SEVERITY_LABELS: Record<string, string> = { ERROR: "Erreur", WARNING: "Avertissement", NOTICE: "Information" };

/** Libellé français d'une gravité ; une valeur inconnue (ou déjà traduite) est renvoyée telle quelle. */
export function severityLabel(severity: string): string {
  return SEVERITY_LABELS[severity] ?? severity;
}

export interface RationaleLabel {
  label: string;
  unit: RationaleUnit;
}

/** Nombre de lignes `page_<n>` prévues explicitement (les générateurs en écrivent 3 au plus). */
const LISTED_PAGE_KEYS = 5;

export const RATIONALE_LABELS: Record<string, RationaleLabel> = {
  // ── Communes à plusieurs générateurs ──
  impressions: { label: "Impressions", unit: "impressions" },
  clics: { label: "Clics", unit: "clicks" },
  position_moyenne: { label: "Position moyenne", unit: "position" },
  position_actuelle: { label: "Position actuelle", unit: "position" },
  position_visee: { label: "Position visée", unit: "position" },
  ctr_pct: { label: "Taux de clic (CTR)", unit: "percent" },
  ctr_attendu_pct: { label: "Taux de clic attendu", unit: "percent" },
  ratio_pct: { label: "Part du taux de clic attendu", unit: "percent" },
  gain_clics_estime: { label: "Gain de clics estimé", unit: "clicks" },
  clics_manquants: { label: "Clics manquants", unit: "clicks" },
  periode_jours: { label: "Période analysée", unit: "days" },
  pages: { label: "Pages concernées", unit: "pages" },
  mots_cles: { label: "Mots-clés concernés", unit: "keywords" },
  exemples: { label: "Exemples", unit: "text" },
  mot_cle: { label: "Mot-clé", unit: "text" },
  volume_mensuel: { label: "Volume mensuel", unit: "count" },
  recherches_mensuelles: { label: "Recherches mensuelles", unit: "count" },
  volume_cumule: { label: "Volume mensuel cumulé", unit: "count" },
  element: { label: "Élément de la page de résultats", unit: "text" },

  // ── Audit ──
  controle: { label: "Contrôle", unit: "text" },
  gravite: { label: "Gravité", unit: "severity" },
  occurrences: { label: "Occurrences", unit: "count" },
  pages_explorees: { label: "Pages explorées", unit: "pages" },
  part_pages_pct: { label: "Part des pages explorées", unit: "percent" },
  impressions_concernees: { label: "Impressions concernées", unit: "impressions" },
  clics_concernes: { label: "Clics concernés", unit: "clicks" },
  pages_orphelines: { label: "Pages orphelines", unit: "pages" },
  liens_entrants: { label: "Liens entrants", unit: "count" },
  profondeur: { label: "Profondeur", unit: "count" },
  dans_sitemap: { label: "Dans le sitemap", unit: "none" },
  statut_http: { label: "Statut HTTP", unit: "none" },
  pages_sources: { label: "Pages sources", unit: "pages" },
  pages_exemples: { label: "Exemples de pages concernées", unit: "text" },

  // ── Mots-clés suivis : page existante, requête de marque ──
  page_existante: { label: "Page existante", unit: "text" },
  page_proche: { label: "Page proche", unit: "text" },
  requete_de_marque: { label: "Requête de marque", unit: "text" },

  // ── Indexation dans Google ──
  raison_google: { label: "Raison donnée par Google", unit: "text" },
  dernier_passage_robot: { label: "Dernier passage du robot de Google", unit: "text" },
  inspection_du: { label: "Inspection du", unit: "text" },
  verification_1: { label: "À vérifier (1)", unit: "text" },
  verification_2: { label: "À vérifier (2)", unit: "text" },
  verification_3: { label: "À vérifier (3)", unit: "text" },

  // ── Expérience utilisateur (GA4) ──
  sessions: { label: "Sessions", unit: "sessions" },
  conversions: { label: "Conversions", unit: "count" },
  taux_conversion_page_pct: { label: "Taux de conversion de la page", unit: "percent" },
  taux_conversion_site_pct: { label: "Taux de conversion du site", unit: "percent" },
  part_sessions_site_pct: { label: "Part des sessions du site", unit: "percent" },

  // ── Rédaction ──
  note_contenu: { label: "Note de contenu", unit: "score" },
  seuil_note: { label: "Seuil de la note", unit: "score" },
  nombre_mots: { label: "Nombre de mots", unit: "count" },
  contenu_tronque: { label: "Contenu tronqué", unit: "none" },
  sujets_manquants: { label: "Sujets manquants", unit: "count" },
  sujets: { label: "Sujets à couvrir", unit: "text" },
  couverture_pct: { label: "Couverture des sujets", unit: "percent" },
  page_cible: { label: "Page cible", unit: "text" },

  // ── Pages listées (cannibalisation) : page_1, page_2… ──
  ...Object.fromEntries(
    Array.from({ length: LISTED_PAGE_KEYS }, (_, i): [string, RationaleLabel] => [`page_${i + 1}`, { label: `Page ${i + 1}`, unit: "text" }]),
  ),
};

const NBSP = " ";
const PAGE_KEY = /^page_(\d+)$/;

/** Libellé d'une clé inconnue : « cle_inconnue » devient « Cle inconnue ». */
function deriveLabel(key: string): string {
  const words = key.replace(/_+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

function labelFor(key: string): RationaleLabel {
  const known = RATIONALE_LABELS[key];
  if (known) return known;
  const page = PAGE_KEY.exec(key);
  if (page) return { label: `Page ${page[1]}`, unit: "text" };
  return { label: deriveLabel(key), unit: "none" };
}

/** Nombre à la française : espace insécable entre les milliers, virgule décimale, deux décimales au plus sans zéro inutile. */
function formatNumber(n: number): string {
  const [int, dec] = (Math.round(n * 100) / 100).toFixed(2).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return dec === "00" ? grouped : `${grouped},${dec.replace(/0$/, "")}`;
}

const PLURALS: Partial<Record<RationaleUnit, [string, string]>> = {
  clicks: ["clic", "clics"],
  impressions: ["impression", "impressions"],
  sessions: ["session", "sessions"],
  pages: ["page", "pages"],
  keywords: ["mot-clé", "mots-clés"],
  days: ["jour", "jours"],
};

function formatValue(value: IdeaRationale[string] | undefined, unit: RationaleUnit): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Oui" : "Non";
  if (typeof value === "string") return unit === "severity" ? severityLabel(value) : value;
  if (!Number.isFinite(value)) return "—";
  const text = formatNumber(value);
  if (unit === "percent") return `${text}${NBSP}%`;
  if (unit === "score") return `${text}${NBSP}/${NBSP}100`;
  const words = PLURALS[unit];
  if (words) return `${text}${NBSP}${Math.abs(value) < 2 ? words[0] : words[1]}`;
  return text;
}

/**
 * Lignes à afficher pour une justification, dans l'ordre de ses clés. Les valeurs textuelles sont renvoyées telles quelles :
 * l'échappement est du ressort de l'écran.
 */
export function describeRationale(rationale: IdeaRationale): { key: string; label: string; value: string }[] {
  return Object.entries(rationale).map(([key, value]) => {
    const { label, unit } = labelFor(key);
    return { key, label, value: formatValue(value, unit) };
  });
}
