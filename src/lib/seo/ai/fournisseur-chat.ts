/**
 * Choix du fournisseur d'IA du CHAT avec le superviseur SEO (les autres fonctions IA du dashboard restent sur OpenRouter).
 *
 * Règle, lue à chaque appel dans l'environnement du serveur :
 * 1. `CHAT_FOURNISSEUR=anthropic` ou `openrouter` force le fournisseur (une autre valeur est ignorée) ;
 * 2. sinon, `ANTHROPIC_API_KEY` non vide -> API Anthropic directe ; sinon OpenRouter (`OPENROUTER_API_KEY`), comme avant.
 *
 * Aucune clé n'est lue ici hors de ce test de présence : chaque port lit la sienne à l'appel et ne l'envoie qu'à son fournisseur.
 */
import { creerPortIaAnthropic } from "./anthropic-client";
import type { AiClientDeps } from "./client";
import { creerPortIaOpenRouter } from "./outils-client";
import type { PortIa } from "@/lib/seo/chat/moteur-types";

export type FournisseurChat = "anthropic" | "openrouter";

export const CHAT_FOURNISSEUR_ENV = "CHAT_FOURNISSEUR";

type EnvLike = Record<string, string | undefined>;

/** Fournisseur retenu pour le chat d'après l'environnement. */
export function fournisseurChat(env: EnvLike = process.env): FournisseurChat {
  const force = env[CHAT_FOURNISSEUR_ENV]?.trim().toLowerCase();
  if (force === "anthropic" || force === "openrouter") return force;
  return (env.ANTHROPIC_API_KEY ?? "").trim() !== "" ? "anthropic" : "openrouter";
}

/** Port IA du chat : Anthropic direct ou OpenRouter selon `fournisseurChat`. */
export function creerPortIaChat(deps: AiClientDeps = {}): PortIa {
  return fournisseurChat(deps.env ?? process.env) === "anthropic" ? creerPortIaAnthropic(deps) : creerPortIaOpenRouter(deps);
}
