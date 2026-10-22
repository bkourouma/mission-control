/**
 * Source de données de l'assistant de rédaction : routes d'API du site et calcul local des notes.
 * Les données de démonstration (`writing-demo.ts`) ne servent qu'aux tests des écrans.
 */
import type { ComputeScores, WritingApi } from "./api-types";
import { computeLiveScores } from "./live-scores";
import { createRemoteWritingApi } from "./writing-api";

export function createWritingApi(siteId: string): WritingApi {
  return createRemoteWritingApi(siteId);
}

/** Calcul des notes utilisé par l'éditeur : calcul local, sans réseau, à chaque modification du texte. */
export const defaultComputeScores: ComputeScores = computeLiveScores;
