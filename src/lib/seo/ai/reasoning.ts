/**
 * Paramètre `reasoning` envoyé à OpenRouter, selon ce que chaque modèle accepte.
 *
 * Les jetons de raisonnement comptent dans `max_tokens` et sont facturés (même avec `exclude: true`) : un modèle qui raisonne
 * à son niveau par défaut peut épuiser la limite avant d'écrire (`finish_reason: "length"`). Il faut donc piloter le raisonnement,
 * mais uniquement avec des valeurs que le modèle accepte :
 * - jamais un effort absent de sa liste (`supported_efforts`) : il est ramené au niveau accepté le plus proche, vers le bas ;
 * - jamais « none » ni `enabled: false` à un modèle dont le raisonnement est obligatoire (`mandatory`) : son effort le plus bas ;
 * - jamais de budget en jetons (`reasoning.max_tokens`) : aucun modèle de la table ne déclare `supports_max_tokens`, et un modèle
 *   qui ne le déclare pas ne sait pas borner son raisonnement en jetons (le budget serait ignoré ou converti).
 *
 * Source des capacités : la table statique `MODEL_REASONING` ci-dessous, lue dans le code. AUCUN appel réseau au moment d'une
 * génération : une panne de la liste publique des modèles ne doit jamais bloquer une rédaction.
 *
 * Mettre la table à jour : lire la liste publique des modèles (`GET https://openrouter.ai/api/v1/models`, sans clé), puis, pour
 * chaque modèle utilisé par l'application (modèle par défaut `DEFAULT_AI_MODEL`, `SEO_AI_MODEL` du serveur, modèles de la
 * visibilité IA), recopier son objet `reasoning` : `mandatory` (absent = faux), `supported_efforts` (tableau recopié tel quel ;
 * `null` = toutes les valeurs acceptées ; champ absent = `[]`, pas de choix d'effort). Un modèle sans objet `reasoning` (modèle sans
 * raisonnement) peut rester hors de la table. Les suffixes de variante (`:online`, `:nitro`…) sont ignorés à la recherche.
 *
 * Modèle absent de la table : comportement historique, accepté jusqu'ici par OpenRouter pour ces modèles (l'effort demandé,
 * « medium » à défaut), et l'effort « low » quand le raisonnement devrait être coupé ou réduit au minimum (on ne sait pas si le
 * modèle accepte de le couper).
 */
import type { AiEffort } from "./types";

/** Niveaux d'effort d'OpenRouter, du plus bas au plus haut. */
export const REASONING_EFFORT_LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffortLevel = (typeof REASONING_EFFORT_LEVELS)[number];

/** Capacités de raisonnement d'un modèle, recopiées de la liste publique d'OpenRouter (objet `reasoning`). */
export interface ModelReasoningCapabilities {
  /** Raisonnement obligatoire : ni « none » ni `enabled: false`. */
  mandatory: boolean;
  /** Efforts acceptés ; `null` = toutes les valeurs ; `[]` = le modèle n'offre pas de choix d'effort. */
  supportedEfforts: readonly ReasoningEffortLevel[] | null;
}

/**
 * Table des capacités, par identifiant OpenRouter (sans suffixe de variante). Relevée le 5 décembre 2026 sur la liste publique.
 * Pour ajouter un modèle, ajouter une ligne (voir l'en-tête du fichier).
 */
export const MODEL_REASONING: Readonly<Record<string, ModelReasoningCapabilities>> = {
  // default_effort « high », pas de supports_max_tokens.
  "deepseek/deepseek-v4.1-flash-1017": { mandatory: false, supportedEfforts: ["max", "high", "low", "none"] },
  "deepseek/deepseek-v4.1-flash": { mandatory: false, supportedEfforts: ["max", "high", "low", "none"] },
  "deepseek/deepseek-v4-flash-0731": { mandatory: false, supportedEfforts: ["max", "high", "low", "none"] },
  "deepseek/deepseek-v4-pro-0813": { mandatory: false, supportedEfforts: ["max", "high", "low", "none"] },
  // Aucun niveau actif sous « high » : un effort « low » ou « medium » donne « none », « lowest » donne « high ».
  "deepseek/deepseek-v4-pro": { mandatory: false, supportedEfforts: ["xhigh", "high", "none"] },
  "deepseek/deepseek-v4-flash": { mandatory: false, supportedEfforts: ["xhigh", "high", "none"] },
  // default_effort « minimal », pas de supports_max_tokens.
  "google/gemini-3.5-flash-lite": { mandatory: true, supportedEfforts: ["high", "medium", "low", "minimal"] },
  "google/gemini-3.5-flash": { mandatory: true, supportedEfforts: ["high", "medium", "low", "minimal"] },
  // Modèles du chat avec le superviseur SEO, relevés le 12 décembre 2026. Sonnet : raisonnement obligatoire, default_effort « high ».
  "anthropic/claude-sonnet-5.5": { mandatory: true, supportedEfforts: ["max", "xhigh", "high", "medium", "low"] },
  // Haiku : raisonnement facultatif, default_effort « medium ».
  "anthropic/claude-haiku-5.5": { mandatory: false, supportedEfforts: ["max", "xhigh", "high", "medium", "low", "none"] },
  // Hors table : perplexity/sonar (sans objet `reasoning`), openai/gpt-4o-mini-search-preview (absent de la liste).
};

/**
 * Raisonnement demandé par un appel :
 * - un effort (`low`, `medium`, `high`) : ramené au niveau accepté le plus proche, vers le bas ; s'il n'y en a aucun au même
 *   rang ou en dessous, « none » si le modèle l'accepte sans raisonnement obligatoire, sinon son plus bas niveau actif ;
 * - `"off"` : coupé si le modèle le permet, sinon son effort le plus bas ;
 * - `"lowest"` : actif, à l'effort le plus bas que le modèle accepte.
 */
export type ReasoningRequest = AiEffort | "off" | "lowest";

/** Paramètre résolu pour un modèle donné. */
export interface ResolvedReasoning {
  /** Valeur du champ `reasoning` de la requête. */
  param: Record<string, unknown>;
  /** Faux quand le raisonnement est coupé. */
  active: boolean;
  /** Effort envoyé (`none` si coupé), ou nul quand aucun effort n'est envoyé. */
  effort: ReasoningEffortLevel | null;
}

const rank = (level: ReasoningEffortLevel): number => REASONING_EFFORT_LEVELS.indexOf(level);

/** Retire un suffixe de variante (`google/gemini-3.5-flash-lite:online` → `google/gemini-3.5-flash-lite`). */
function baseModelId(model: string): string {
  const trimmed = model.trim();
  const colon = trimmed.indexOf(":");
  return colon > 0 ? trimmed.slice(0, colon) : trimmed;
}

/** Capacités connues du modèle (identifiant exact, puis sans suffixe de variante), ou nul pour un modèle absent de la table. */
export function getReasoningCapabilities(model: string): ModelReasoningCapabilities | null {
  const has = (id: string) => Object.prototype.hasOwnProperty.call(MODEL_REASONING, id);
  const exact = model.trim();
  if (has(exact)) return MODEL_REASONING[exact]!;
  const base = baseModelId(exact);
  return has(base) ? MODEL_REASONING[base]! : null;
}

const withEffort = (effort: ReasoningEffortLevel): ResolvedReasoning => ({ param: { effort, exclude: true }, active: effort !== "none", effort });

/** Résout le paramètre `reasoning` d'un appel pour ce modèle (fonction pure, sans réseau). */
export function resolveReasoning(model: string, request: ReasoningRequest | undefined): ResolvedReasoning {
  const caps = getReasoningCapabilities(model);
  const wanted: ReasoningRequest = request ?? "medium";

  if (!caps) {
    // Modèle inconnu : comportement historique ; « low » (le plus bas niveau envoyé jusqu'ici) quand il faudrait couper ou réduire.
    return withEffort(wanted === "off" || wanted === "lowest" ? "low" : wanted);
  }

  const listed = caps.supportedEfforts === null ? [...REASONING_EFFORT_LEVELS] : [...caps.supportedEfforts];
  const activeLevels = listed.filter((l) => l !== "none" && rank(l) >= 0).sort((a, b) => rank(a) - rank(b));
  const lowestActive: ResolvedReasoning =
    activeLevels.length > 0
      ? withEffort(activeLevels[0]!)
      : // Pas de choix d'effort : le modèle raisonne à sa façon ; on ne lui envoie aucun effort.
        { param: { exclude: true }, active: true, effort: null };

  if (wanted === "off") {
    if (caps.mandatory) return lowestActive;
    if (listed.includes("none")) return withEffort("none");
    return { param: { enabled: false, exclude: true }, active: false, effort: "none" };
  }
  if (wanted === "lowest") return lowestActive;

  if (activeLevels.length === 0) return lowestActive;
  // Niveau accepté le plus proche, vers le bas. S'il n'y en a aucun au même rang ou en dessous : « none » quand le modèle
  // l'accepte et que son raisonnement n'est pas obligatoire (monter le raisonnement sur une petite limite recréerait la
  // troncature), sinon le plus bas niveau actif accepté.
  const below = activeLevels.filter((l) => rank(l) <= rank(wanted));
  if (below.length > 0) return withEffort(below[below.length - 1]!);
  if (!caps.mandatory && listed.includes("none")) return withEffort("none");
  return lowestActive;
}

/** Vrai si deux réglages enverraient exactement le même paramètre. */
export function sameReasoning(a: ResolvedReasoning, b: ResolvedReasoning): boolean {
  return JSON.stringify(a.param) === JSON.stringify(b.param);
}
