/**
 * Modèles et tarifs de l'API Anthropic directe (`https://api.anthropic.com/v1/messages`), pour le chat avec le superviseur SEO.
 *
 * Fichier PUR (aucune lecture d'environnement, aucun réseau). Deux tables explicites :
 * - `MODELES_ANTHROPIC` : identifiant du chat (`SEO_CHAT_MODEL`, format OpenRouter `anthropic/claude-sonnet-5.5`, ou identifiant natif
 *   `claude-sonnet-5-5`) -> identifiant de l'API Anthropic + tarifs. Un modèle absent de la table est REFUSÉ avec une erreur claire :
 *   on n'envoie jamais un identifiant deviné à l'API (un identifiant invalide est un 404 facturé en temps perdu, pas en argent) ;
 * - les tarifs sont ceux de la documentation Anthropic (https://platform.claude.com/docs/en/about-claude/pricing), relevés le
 *   2026-12-14. Pour ajouter un modèle : une ligne ici, avec ses quatre tarifs.
 *
 * Facturation d'une réponse (champs `usage` de l'API) : `input_tokens` n'inclut PAS les jetons lus dans le cache
 * (`cache_read_input_tokens`) ni écrits dans le cache (`cache_creation_input_tokens`) ; les trois s'additionnent pour donner la taille de
 * l'invite. Écriture de cache (durée de 5 minutes, la seule utilisée ici) : 1,25 x le prix d'entrée. Lecture de cache : 0,05 x (Sonnet 5.5
 * et Opus 5.5) ou 0,1 x (les autres) le prix d'entrée. Claude Haiku 5.5 a un palier : au-delà de 100 000 jetons d'invite (cache compris),
 * toute la requête est facturée au tarif haut.
 */
import { roundUsd } from "@/lib/dataforseo/config";
import { AiError } from "./errors";
import { estimateInputTokens } from "./pricing";

/** Tarifs en dollars par million de jetons. */
export interface TarifsAnthropic {
  entree: number;
  sortie: number;
  /** Jetons d'invite relus dans le cache. */
  lectureCache: number;
  /** Jetons d'invite écrits dans le cache (durée de 5 minutes). */
  ecritureCache: number;
}

export interface ModeleAnthropic {
  /** Identifiant envoyé à l'API Anthropic (champ `model`). */
  id: string;
  tarifs: TarifsAnthropic;
  /** Palier « long contexte » : au-delà de `seuilJetons` jetons d'invite, ces tarifs remplacent les tarifs de base. */
  palierLong?: { seuilJetons: number; tarifs: TarifsAnthropic };
}

const SONNET_5_5: ModeleAnthropic = { id: "claude-sonnet-5-5", tarifs: { entree: 2, sortie: 10, lectureCache: 0.1, ecritureCache: 2.5 } };
const SONNET_5: ModeleAnthropic = { id: "claude-sonnet-5", tarifs: { entree: 2, sortie: 10, lectureCache: 0.2, ecritureCache: 2.5 } };
const OPUS_5_5: ModeleAnthropic = { id: "claude-opus-5-5", tarifs: { entree: 4, sortie: 20, lectureCache: 0.2, ecritureCache: 5 } };
const HAIKU_5_5: ModeleAnthropic = {
  id: "claude-haiku-5-5",
  tarifs: { entree: 0.1, sortie: 0.5, lectureCache: 0.01, ecritureCache: 0.125 },
  palierLong: { seuilJetons: 100_000, tarifs: { entree: 0.5, sortie: 2.5, lectureCache: 0.05, ecritureCache: 0.625 } },
};

/** Identifiant du chat (OpenRouter ou natif) -> modèle Anthropic. */
export const MODELES_ANTHROPIC: Readonly<Record<string, ModeleAnthropic>> = {
  "anthropic/claude-sonnet-5.5": SONNET_5_5,
  "claude-sonnet-5-5": SONNET_5_5,
  "anthropic/claude-sonnet-5": SONNET_5,
  "claude-sonnet-5": SONNET_5,
  "anthropic/claude-opus-5.5": OPUS_5_5,
  "claude-opus-5-5": OPUS_5_5,
  "anthropic/claude-haiku-5.5": HAIKU_5_5,
  "claude-haiku-5-5": HAIKU_5_5,
};

/** Identifiants Anthropic acceptés (messages d'erreur). */
export const IDENTIFIANTS_ANTHROPIC: readonly string[] = [...new Set(Object.values(MODELES_ANTHROPIC).map((m) => m.id))];

/**
 * Modèle Anthropic équivalent à l'identifiant du chat. Lève `AiError("bad_request")` (aucun appel réseau n'a eu lieu) si le modèle n'a pas
 * d'équivalent connu : le message dit quoi corriger (`SEO_CHAT_MODEL`) sans reprendre autre chose que cet identifiant.
 */
export function resoudreModeleAnthropic(modele: string): ModeleAnthropic {
  const cle = modele.trim();
  const trouve = Object.prototype.hasOwnProperty.call(MODELES_ANTHROPIC, cle) ? MODELES_ANTHROPIC[cle] : undefined;
  if (trouve) return trouve;
  const affiche = cle.length > 80 ? `${cle.slice(0, 80)}…` : cle;
  throw new AiError(
    "bad_request",
    `Le modèle du chat « ${affiche} » (variable SEO_CHAT_MODEL) n'a pas d'équivalent connu chez Anthropic. Modèles acceptés : ${IDENTIFIANTS_ANTHROPIC.join(", ")} (ou leur forme OpenRouter « anthropic/claude-sonnet-5.5 »). Corrigez SEO_CHAT_MODEL, ou ajoutez le modèle et son tarif dans src/lib/seo/ai/anthropic-modeles.ts.`,
  );
}

/** Jetons d'un appel, tels que l'API Anthropic les rapporte (`input` hors cache). */
export interface JetonsAnthropic {
  input: number;
  cacheLu: number;
  cacheEcrit: number;
  output: number;
}

/** Taille de l'invite : jetons hors cache + lus + écrits. */
export const jetonsInvite = (j: JetonsAnthropic): number => j.input + j.cacheLu + j.cacheEcrit;

function tarifsPour(modele: ModeleAnthropic, jetons: JetonsAnthropic): TarifsAnthropic {
  const palier = modele.palierLong;
  return palier && jetonsInvite(jetons) > palier.seuilJetons ? palier.tarifs : modele.tarifs;
}

/** Coût calculé d'un appel (6 décimales), cache lu et écrit compris. */
export function coutAnthropicUsd(modele: ModeleAnthropic, jetons: JetonsAnthropic): number {
  const t = tarifsPour(modele, jetons);
  const positif = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0);
  const usd =
    (positif(jetons.input) * t.entree + positif(jetons.cacheLu) * t.lectureCache + positif(jetons.cacheEcrit) * t.ecritureCache + positif(jetons.output) * t.sortie) / 1e6;
  return roundUsd(usd);
}

/**
 * Coût maximal estimé d'un appel avant envoi (contrôle du plafond) : toute l'invite au prix le plus cher des trois (entrée, écriture de
 * cache), sortie au plafond de jetons ; palier long du modèle si l'estimation le dépasse.
 */
export function estimerCoutMaxAnthropicUsd(modele: ModeleAnthropic, entree: { caracteres: number; maxJetonsSortie: number }): number {
  const jetons = estimateInputTokens(entree.caracteres);
  const t = tarifsPour(modele, { input: jetons, cacheLu: 0, cacheEcrit: 0, output: 0 });
  const prixInvite = Math.max(t.entree, t.ecritureCache);
  return roundUsd((jetons * prixInvite + Math.max(0, entree.maxJetonsSortie) * t.sortie) / 1e6);
}
