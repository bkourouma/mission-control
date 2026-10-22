/**
 * Accès aux données de l'assistant de rédaction pour les écrans.
 *
 * Les écrans ne font aucun appel réseau eux-mêmes : ils reçoivent un objet `WritingApi` (et, pour l'éditeur, une fonction
 * `computeScores`). Deux implémentations : `writing-demo.ts` (données de démonstration typées, sans réseau) et
 * `writing-api.ts` (routes d'API du site). `api-source.ts` choisit l'une des deux.
 * Les échecs sont des `ApiError` de `@/lib/api-client` (402 : plafond de dépense IA atteint, 503 : IA non configurée,
 * 404, 409, 400 avec un message français).
 */
import type {
  ContentBrief,
  ContentScores,
  CreateDocumentRequest,
  PageSuggestion,
  PageOptimizationRequest,
  SaveVersionRequest,
  SelectionCommandRequest,
  SiteWritingProfile,
  TitleDescriptionProposals,
  TitleProposalsRequest,
  UpdateDocumentRequest,
  WritingDocumentDto,
  WritingDocumentSummary,
  WritingVersionDto,
  WritingVersionSummary,
} from "@/lib/seo/writing/types";

/** Contexte de site d'un écran de rédaction. */
export interface WritingScreenContext {
  siteId: string;
  /** Domaine du site, sans protocole (sert au contrôle des liens internes). */
  siteDomain: string;
}

export type ExportFormat = "docx" | "html";

export interface WritingExportFile {
  blob: Blob;
  fileName: string;
}

export interface PageOptimizationResult {
  /** Document « page optimisée » créé, qui contient le texte de la page. */
  document: WritingDocumentDto;
  suggestions: PageSuggestion[];
}

export interface BriefRequest {
  /** Mot-clé du brief ; le mot-clé du document par défaut. */
  keyword?: string;
}

export interface WritingApi {
  /** `true` pour les données de démonstration : les écrans affichent un bandeau. */
  readonly demo: boolean;

  // Fiche du site
  getProfile(): Promise<SiteWritingProfile>;
  saveProfile(profile: SiteWritingProfile): Promise<SiteWritingProfile>;

  // Documents
  listDocuments(): Promise<WritingDocumentSummary[]>;
  createDocument(request: CreateDocumentRequest): Promise<WritingDocumentDto>;
  getDocument(documentId: string): Promise<WritingDocumentDto>;
  updateDocument(documentId: string, request: UpdateDocumentRequest): Promise<WritingDocumentDto>;
  deleteDocument(documentId: string): Promise<void>;

  // Versions
  listVersions(documentId: string): Promise<WritingVersionSummary[]>;
  saveVersion(documentId: string, request: SaveVersionRequest): Promise<WritingVersionDto>;
  getVersion(documentId: string, versionId: string): Promise<WritingVersionDto>;
  /** Remet le contenu d'une version dans le document ; renvoie le document à jour. */
  restoreVersion(documentId: string, versionId: string): Promise<WritingDocumentDto>;

  // Brief
  /** Lit le top 10 et construit le brief (un appel IA) ; le brief est enregistré dans le document. */
  buildBrief(documentId: string, request?: BriefRequest, signal?: AbortSignal): Promise<ContentBrief>;

  // Textes produits par l'IA, en flux : chaque valeur est un fragment de texte (HTML simple pour l'article).
  // Le flux se termine normalement à la fin du texte ; `signal` l'annule (l'itération s'arrête sans erreur).
  generateArticle(documentId: string, signal?: AbortSignal): AsyncIterable<string>;
  runSelectionCommand(documentId: string, request: SelectionCommandRequest, signal?: AbortSignal): AsyncIterable<string>;

  // Titres, descriptions, optimisation d'une page
  proposeTitles(documentId: string, request: TitleProposalsRequest, signal?: AbortSignal): Promise<TitleDescriptionProposals>;
  optimizePage(request: PageOptimizationRequest, signal?: AbortSignal): Promise<PageOptimizationResult>;

  // Export
  exportDocument(documentId: string, format: ExportFormat): Promise<WritingExportFile>;
}

/** Données dont les notes en direct ont besoin. */
export interface ScoreInput {
  /** HTML de l'éditeur. */
  html: string;
  /** Titre du document. */
  title: string;
  /** Mot-clé cible. */
  keyword: string;
  brief: ContentBrief;
  /** Domaine du site, pour reconnaître les liens internes. */
  siteDomain: string;
}

/** Calcul des notes (fonction pure, sans réseau) : injecté dans l'éditeur. */
export type ComputeScores = (input: ScoreInput) => ContentScores;

/** Passage sélectionné dans l'éditeur, avec le texte qui l'entoure (borné) : envoyé aux commandes IA. */
export interface EditorSelection {
  text: string;
  context: string;
}
