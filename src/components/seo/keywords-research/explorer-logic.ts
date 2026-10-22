/**
 * Logique pure de l'écran Explorer : mots-clés récents, lien vers les idées, lecture de `?mot=`, barre de difficulté
 * et textes d'aide des indicateurs. Aucun accès au navigateur n'est fait sans garde.
 */
import { DASH } from "@/components/seo/ui/format";
import {
  DIFFICULTY_LEVELS,
  MAX_KEYWORD_LENGTH,
  difficultyLevel,
  normalizeKeyword,
  type DifficultyLevelId,
  type DifficultyTone,
} from "@/lib/seo/keywords-research/types";
import { formatUsd } from "./keyword-format";

// ── Mots-clés récents ────────────────────────────────────────

export const RECENT_STORAGE_KEY = "mc.seo.keywords.explorer.recent";
export const RECENT_LIMIT = 8;

/** Lecture sûre d'un JSON venu du stockage : tout ce qui n'est pas une liste de textes non vides est ignoré. */
export function parseRecents(raw: string | null | undefined): string[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: string[] = [];
  for (const item of data) {
    if (typeof item !== "string") continue;
    const keyword = normalizeKeyword(item);
    if (!keyword || keyword.length > MAX_KEYWORD_LENGTH || out.includes(keyword)) continue;
    out.push(keyword);
    if (out.length >= RECENT_LIMIT) break;
  }
  return out;
}

/** Ajoute un mot-clé en tête : sans doublon (il remonte), limité à `RECENT_LIMIT`. Mot-clé vide : liste inchangée. */
export function addRecent(list: readonly string[], keyword: string): string[] {
  const normalized = normalizeKeyword(keyword);
  if (!normalized || normalized.length > MAX_KEYWORD_LENGTH) return [...list];
  return [normalized, ...list.filter((k) => k !== normalized)].slice(0, RECENT_LIMIT);
}

/** Lit les récents ; stockage absent, bloqué ou corrompu : liste vide. */
export function loadRecents(storage: Pick<Storage, "getItem"> | null | undefined): string[] {
  try {
    return parseRecents(storage?.getItem(RECENT_STORAGE_KEY));
  } catch {
    return [];
  }
}

/** Écrit les récents ; échec silencieux (mode privé, stockage plein). */
export function saveRecents(storage: Pick<Storage, "setItem"> | null | undefined, list: readonly string[]): void {
  try {
    storage?.setItem(RECENT_STORAGE_KEY, JSON.stringify(list.slice(0, RECENT_LIMIT)));
  } catch {
    /* sans stockage, l'écran fonctionne quand même */
  }
}

/** Stockage local du navigateur, ou null s'il est indisponible (accès refusé, rendu serveur). */
export function browserStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

// ── Exemples de l'état vide ──────────────────────────────────

export const EXAMPLE_KEYWORDS: readonly string[] = ["chaussures de running", "assurance auto", "recette tarte aux pommes"];

// ── Liens et paramètres d'adresse ────────────────────────────

/** Lien vers l'écran des idées, mot-clé encodé. */
export function ideasHref(siteId: string, keyword: string): string {
  return `/seo/${encodeURIComponent(siteId)}/mots-cles/idees?mot=${encodeURIComponent(keyword)}`;
}

/** Mot-clé initial lu dans `?mot=` : premier paramètre, normalisé, borné ; undefined s'il est vide. */
export function initialQueryFromParam(value: string | string[] | undefined): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first !== "string") return undefined;
  const keyword = normalizeKeyword(first);
  if (!keyword) return undefined;
  return keyword.slice(0, MAX_KEYWORD_LENGTH);
}

/** Libellé du bouton d'actualisation : « Actualiser (≈ 0,0120 $) ». */
export function refreshLabel(usd: number): string {
  return `Actualiser (≈ ${formatUsd(usd)})`;
}

// ── Barre de difficulté ──────────────────────────────────────

export interface DifficultySegment {
  id: DifficultyLevelId;
  label: string;
  tone: DifficultyTone;
  /** Largeur de la tranche, en pourcentage de la barre (0 à 100). */
  widthPercent: number;
  /** Part remplie de la tranche (0 à 100) selon la valeur. */
  fillPercent: number;
}

export interface DifficultyBar {
  segments: DifficultySegment[];
  /** Position de la valeur sur la barre (0 à 100) ; nulle si la difficulté est inconnue. */
  markerPercent: number | null;
}

/** Barre de 0 à 100 coupée en 6 niveaux. Difficulté inconnue : aucune tranche remplie, aucun repère. */
export function difficultyBar(value: number | null): DifficultyBar {
  const known = difficultyLevel(value) !== null && typeof value === "number";
  const v = known ? Math.min(100, Math.max(0, value)) : null;
  const segments = DIFFICULTY_LEVELS.map((level) => {
    const start = level.min;
    const end = level.max + 1; // la tranche couvre [min ; max + 1[
    const width = end - start;
    const fill = v === null ? 0 : Math.min(1, Math.max(0, (v - start) / width));
    return { id: level.id, label: level.label, tone: level.tone, widthPercent: (width / 101) * 100, fillPercent: Math.round(fill * 100) };
  });
  return { segments, markerPercent: v === null ? null : Math.min(100, (v / 100) * 100) };
}

// ── Aides courtes des indicateurs ────────────────────────────

export const INDICATOR_HELP = {
  volume: "Nombre moyen de recherches par mois sur Google pour ce mot-clé, dans le pays choisi. Plus il est élevé, plus il y a d'audience potentielle.",
  globalVolume: "Total des recherches du mot-clé dans tous les pays, pour la même langue.",
  difficulty: "Note de 0 à 100 de la difficulté à se placer parmi les premiers résultats (KD). Plus elle est basse, plus c'est accessible.",
  intent: "Ce que cherche l'internaute : s'informer, comparer, acheter ou trouver un site précis.",
  cpc: "Prix moyen d'un clic payé par les annonceurs sur Google Ads. Un CPC élevé indique un mot-clé qui a de la valeur commerciale.",
  competition: "Intensité de la concurrence des annonceurs sur ce mot-clé, de 0 (faible) à 1 (forte).",
  trend: "Évolution du volume de recherche mois par mois sur les 12 derniers mois.",
  features: "Les blocs affichés par Google en plus des liens classiques (extraits, images, questions…). Ils peuvent faire perdre des clics.",
  traffic: "Visites mensuelles estimées pour la page classée première sur ce mot-clé.",
  parent: "Sujet plus large auquel ce mot-clé se rattache : une page sur ce sujet peut capter aussi le mot-clé.",
} as const;

export type IndicatorHelpKey = keyof typeof INDICATOR_HELP;

/** Valeur d'un texte facultatif : « — » s'il est absent ou vide. */
export function textOrDash(value: string | null | undefined): string {
  const text = value?.trim();
  return text ? text : DASH;
}
