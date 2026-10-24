/**
 * Interfaces (ports) du service d'originalité : tout ce qui touche au réseau, à la base ou au moteur passe par ici,
 * pour que la logique soit testable avec des données simulées. Aucun import de Prisma, de DataForSEO ni du moteur.
 */
import type { OriginalityReport, OriginalitySourceKind } from "./types";

/** Source telle que le moteur (`computeOriginality`) la reçoit : métadonnées de `OriginalitySource` + texte brut (sans `wordCount`). */
export interface EngineSource {
  id: string;
  kind: OriginalitySourceKind;
  label: string;
  url: string | null;
  documentId: string | null;
  position: number | null;
  text: string;
}

export interface EngineInput {
  /** Texte brut du document (`htmlToText`). */
  text: string;
  sources: EngineSource[];
}

/** Moteur pur du lot 1 : déterministe, sans E/S. */
export type ComputeOriginality = (input: EngineInput) => OriginalityReport;

/** Ligne de relevé stockée (le rapport est du JSON sérialisé). */
export interface StoredRun {
  id: string;
  documentId: string;
  contentHash: string;
  score: number;
  level: string;
  costUsd: number;
  fromCache: boolean;
  report: string;
  createdAt: Date;
}

export type NewStoredRun = Omit<StoredRun, "id" | "createdAt"> & { createdAt?: Date };

export interface OriginalityStore {
  /** Relevés du document, du plus récent au plus ancien (`limit` au plus). */
  listRuns(documentId: string, limit: number): Promise<StoredRun[]>;
  createRun(data: NewStoredRun): Promise<StoredRun>;
  /** Ajoute le relevé ET purge les plus anciens (au-delà de `keep`) de façon atomique : tout ou rien. */
  createRunAndPrune(data: NewStoredRun, keep: number): Promise<StoredRun>;
  /** Ne garde que les `keep` relevés les plus récents du document ; renvoie le nombre de relevés supprimés. */
  pruneRuns(documentId: string, keep: number): Promise<number>;
}

/** Texte du même site, tel que lu en base (contenu HTML de l'éditeur). */
export interface SiteTextRow {
  id: string;
  title: string;
  keyword: string;
  content: string;
  updatedAt: Date;
}

export interface SiteTextLoader {
  /**
   * Textes récents du site hors `excludeDocId`, hors documents en cours de génération et hors contenu vide,
   * du plus récemment modifié au plus ancien. `limit` : nombre de lignes lues au plus.
   */
  (siteId: string, excludeDocId: string, limit: number): Promise<SiteTextRow[]>;
}
