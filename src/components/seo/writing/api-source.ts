/**
 * Choix de la source de données de l'assistant de rédaction : démonstration ou routes d'API réelles.
 * Passer `USE_DEMO_DATA` à `false` suffit à brancher les écrans sur le serveur.
 */
import type { ComputeScores, WritingApi } from "./api-types";
import { computeDemoScores } from "./demo-scores";
import { createDemoWritingApi } from "./writing-demo";
import { createRemoteWritingApi } from "./writing-api";

const USE_DEMO_DATA = true;

export function createWritingApi(siteId: string): WritingApi {
  return USE_DEMO_DATA ? createDemoWritingApi() : createRemoteWritingApi(siteId);
}

/**
 * Calcul des notes utilisé par l'éditeur. En démonstration : calcul simplifié ; le branchement réel le remplace
 * par le calcul local définitif des notes.
 */
export const defaultComputeScores: ComputeScores = computeDemoScores;
