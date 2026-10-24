/** Modèles de la « Visibilité IA » : lecture de la configuration, libellés et coût estimé d'une réponse. Fonctions pures. */
import { DEFAULT_VISIBILITY_MODELS, MAX_VISIBILITY_MODELS } from "./types";

const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:~-]*$/;
const MODEL_ID_MAX_LENGTH = 80;
const INVALID_DISPLAY_MAX = 40;

function truncate(id: string): string {
  return id.length > INVALID_DISPLAY_MAX ? `${id.slice(0, INVALID_DISPLAY_MAX)}…` : id;
}

/**
 * Lit la liste de modèles (variable `SEO_AI_VISIBILITY_MODELS`, séparée par des virgules).
 * Vide, absente ou sans identifiant valide : modèles par défaut. Les identifiants rejetés sont renvoyés tronqués.
 */
export function parseVisibilityModels(raw: string | undefined | null): { models: string[]; invalid: string[] } {
  const models: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const part of (raw ?? "").split(",")) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (id.length <= MODEL_ID_MAX_LENGTH && MODEL_ID_PATTERN.test(id) && models.length < MAX_VISIBILITY_MODELS) {
      models.push(id);
    } else {
      invalid.push(truncate(id));
    }
  }
  return { models: models.length > 0 ? models : [...DEFAULT_VISIBILITY_MODELS], invalid };
}

export function getVisibilityModels(env: Record<string, string | undefined> = process.env): string[] {
  return parseVisibilityModels(env.SEO_AI_VISIBILITY_MODELS).models;
}

const KNOWN_LABELS: Record<string, string> = {
  "perplexity/sonar": "Perplexity Sonar",
  "openai/gpt-4o-mini-search-preview": "GPT-4o mini Search",
  "google/gemini-2.5-flash:online": "Gemini 2.5 Flash (web)",
};

/** Libellé court : nom après la « / », sans suffixe (`:nitro`…), avec « (web) » si `:online`. */
export function modelLabel(model: string): string {
  if (Object.prototype.hasOwnProperty.call(KNOWN_LABELS, model)) return KNOWN_LABELS[model]!;
  const afterSlash = model.includes("/") ? model.slice(model.indexOf("/") + 1) : model;
  const [name = "", ...suffixes] = afterSlash.split(":");
  const base = name || afterSlash;
  return suffixes.includes("online") ? `${base} (web)` : base;
}

/** Estimation haute (dollars par réponse) pour tout modèle hors des trois modèles par défaut. */
export const UNKNOWN_MODEL_COST_USD = 0.5;

const KNOWN_COSTS_USD: Record<string, number> = {
  "perplexity/sonar": 0.015,
  "openai/gpt-4o-mini-search-preview": 0.04,
  "google/gemini-2.5-flash:online": 0.03,
};

/** Vrai si le coût du modèle est répertorié (uniquement les trois modèles par défaut, identifiants exacts). */
export function isKnownCostModel(model: string): boolean {
  return Object.prototype.hasOwnProperty.call(KNOWN_COSTS_USD, model);
}

/**
 * Coût PRUDENT (par excès, en dollars) d'UNE réponse avec recherche web, frais de recherche compris.
 * Seuls les trois modèles par défaut ont une estimation propre (tarifs publics, à confirmer au premier appel réel).
 * Hypothèse : tout autre modèle (même finissant par `:online`, qui peut cacher un modèle cher) est estimé à 0,50 $
 * pour ne jamais sous-estimer ; le coût réel (`usage.cost` d'OpenRouter) est ce qui est compté au compteur.
 */
export function estimateCallCostUsd(model: string): number {
  return isKnownCostModel(model) ? KNOWN_COSTS_USD[model]! : UNKNOWN_MODEL_COST_USD;
}
