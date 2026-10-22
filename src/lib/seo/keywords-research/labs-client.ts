/**
 * Client des appels Labs de la recherche de mots-clés : compose les appels de la fiche et des dix premiers résultats
 * (`labs-core.ts`) et la recherche d'idées (`labs-ideas.ts`) au-dessus d'un `LabsRunner` (`labs-runner.ts`).
 *
 * Même transport, même compteur et même plafond que le client DataForSEO existant : le plafond est vérifié AVANT chaque
 * envoi par le runner. Les formes de réponse sont supposées d'après la documentation DataForSEO, à confirmer au premier
 * appel réel (voir l'en-tête de chaque module d'analyse).
 */
import type { KeywordLabsClient, LabsRunner } from "./engine-types";
import { createCoreLabsClient } from "./labs-core";
import { fetchIdeas } from "./labs-ideas";

export function createKeywordLabsClient(runner: LabsRunner, options: { now?: () => Date } = {}): KeywordLabsClient {
  return { ...createCoreLabsClient(runner, options), ideas: (request) => fetchIdeas(runner, request) };
}
