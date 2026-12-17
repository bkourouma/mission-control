/**
 * Accès aux données de l'assistant de rédaction pour les écrans.
 *
 * Les écrans ne font aucun appel réseau eux-mêmes : ils reçoivent un objet `WritingApi` (et, pour l'éditeur, une fonction
 * `computeScores`). Deux implémentations : `writing-demo.ts` (données de démonstration typées, sans réseau) et
 * `writing-api.ts` (routes d'API du site). `api-source.ts` choisit l'une des deux.
 * Les échecs sont des `ApiError` de `@/lib/api-client` (402 : plafond de dépense IA atteint, 503 : IA non configurée,
 * 404, 409, 400 avec un message français).
 */
import type { OriginalityOverview, OriginalityQuoteView, RewriteQuoteRequest, RewriteRequest, RunOriginalityRequest } from "@/lib/seo/originality/schemas";
import type { OriginalityRun, RewriteQuoteView, RewriteResult } from "@/lib/seo/originality/types";
import type { BriefQuoteView } from "@/lib/seo/writing/brief-quote";
import type { IncomingLinkSuggestion, OutgoingLinkSuggestion } from "@/lib/seo/writing/internal-links";
import type { ContentAnalysis } from "@/lib/seo/writing/scoring";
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
  ToneLevel,
  TitleProposalsRequest,
  UpdateDocumentRequest,
  WritingDocumentDto,
  WritingDocumentSummary,
  WritingVersionDto,
  WritingVersionSummary,
} from "@/lib/seo/writing/types";
import type { GenerationQuote } from "./generation-logic";

/** Contexte de site d'un écran de rédaction. */
export interface WritingScreenContext {
  siteId: string;
  /** Domaine du site, sans protocole (sert au contrôle des liens internes). */
  siteDomain: string;
}

export type ExportFormat = "docx" | "html" | "md" | "pdf";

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
  /** Total du devis confirmé (`quoteBrief`) : 409 `cost_changed`, avec le devis à jour, si l'estimation le dépasse au lancement. */
  maxCostUsd?: number;
}

export interface ArticleRequest {
  /** Coût confirmé du PREMIER appel (`firstAttemptMaxCostUsd` de `quoteArticle`) : 409 `cost_changed` s'il est dépassé au lancement. */
  maxCostUsd?: number;
}

/** Options d'un flux de commande sur la sélection. */
export interface SelectionStreamOptions {
  onDone?: (finalHtml: string | null) => void;
}

/** Corps facultatif de la demande de liens internes : le texte courant de l'éditeur (sinon, le texte enregistré). */
export interface InternalLinksRequest {
  html?: string;
  title?: string;
}

/** Réponse de la route des liens internes (aucune écriture côté serveur). */
export interface InternalLinksResponse {
  /** `no_audit` : le site n'a pas d'audit terminé, il n'y a donc aucune page connue. */
  status: "no_audit" | "ok";
  auditFinishedAt: string | null;
  pageCount: number;
  truncated: boolean;
  outgoing: OutgoingLinkSuggestion[];
  incoming: IncomingLinkSuggestion[];
  /** Adresses des pages connues du dernier audit (contrôle SEO « liens internes »). */
  knownUrls: string[];
  /** Pages déjà citées dans le texte. */
  alreadyLinkedUrls: string[];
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
  /** Devis du brief (relevé de Google en cache ou non, IA au plus, plafond), sans effet de bord ni dépense. */
  quoteBrief(documentId: string, signal?: AbortSignal): Promise<BriefQuoteView>;
  /** Lit le top 10 et construit le brief (un appel IA) ; le brief est enregistré dans le document. */
  buildBrief(documentId: string, request?: BriefRequest, signal?: AbortSignal): Promise<ContentBrief>;

  // Textes produits par l'IA, en flux : chaque valeur est un fragment de texte (HTML simple pour l'article).
  // Le flux se termine normalement à la fin du texte ; `signal` l'annule (l'itération s'arrête sans erreur).
  /** Devis de la génération de l'article (premier appel et relance éventuelle, plafond), sans appel à l'IA. */
  quoteArticle(documentId: string, signal?: AbortSignal): Promise<GenerationQuote>;
  /** `request.maxCostUsd` : coût confirmé du premier appel ; un 409 `cost_changed` est levé avant le premier fragment. */
  generateArticle(documentId: string, signal?: AbortSignal, request?: ArticleRequest): AsyncIterable<string>;
  /**
   * `options.onDone` est appelé une fois à la fin normale du flux avec le HTML final nettoyé par le serveur (nul s'il n'en
   * envoie pas) : c'est lui, et non les fragments bruts, qui est inséré dans l'éditeur à l'acceptation.
   */
  runSelectionCommand(documentId: string, request: SelectionCommandRequest, signal?: AbortSignal, options?: SelectionStreamOptions): AsyncIterable<string>;

  // Titres, descriptions, optimisation d'une page
  proposeTitles(documentId: string, request: TitleProposalsRequest, signal?: AbortSignal): Promise<TitleDescriptionProposals>;
  optimizePage(request: PageOptimizationRequest, signal?: AbortSignal): Promise<PageOptimizationResult>;

  // Liens internes (calcul sans IA, aucune écriture) : propositions de liens à ajouter et pages qui devraient pointer vers l'article
  getInternalLinks(documentId: string, request: InternalLinksRequest, signal?: AbortSignal): Promise<InternalLinksResponse>;

  // Export
  exportDocument(documentId: string, format: ExportFormat): Promise<WritingExportFile>;

  // Originalité (analyse à la demande, aucun appel IA ; voir src/lib/seo/originality/)
  /** Dernier relevé du texte (`latest`, nul s'il n'y en a pas) et historique des 10 derniers. */
  getOriginality(documentId: string): Promise<OriginalityOverview>;
  /** Devis de l'analyse (pages à lire, SERP en cache ou non, coût estimé), sans effet de bord. `withParaphrase` : devis incluant le jugement des reformulations par IA (`aiCostUsd`). */
  quoteOriginality(documentId: string, opts?: { withParaphrase?: boolean }): Promise<OriginalityQuoteView>;
  /** Lance l'analyse ; `maxCostUsd` est le coût confirmé (409 `cost_changed` si le devis a augmenté) ; `withParaphrase` cherche aussi les reformulations (IA). */
  runOriginality(documentId: string, opts: RunOriginalityRequest, signal?: AbortSignal): Promise<OriginalityRun>;
  /** Devis de la réécriture anti-reprise des passages `passageIndexes` du relevé `runId` (IA, payante), sans effet de bord ni dépense. */
  quoteRewrite(documentId: string, input: RewriteQuoteRequest, signal?: AbortSignal): Promise<RewriteQuoteView>;
  /** Propose une réécriture de chaque passage (jusqu'à 10) ; rien n'est appliqué ni stocké. `maxCostUsd` : coût confirmé (409 `cost_changed`) ; 409 `run_stale` si le texte a changé depuis le relevé. */
  runRewrite(documentId: string, input: RewriteRequest, signal?: AbortSignal): Promise<RewriteResult>;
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
  /** Ton visé ; absent : celui du brief. */
  targetTone?: ToneLevel;
  /**
   * Adresses des pages connues du dernier audit du site (réponse « ok » du panneau Liens internes) : avec elles, le
   * contrôle « liens internes » ne compte que les liens vers ces pages. Absent : comportement habituel.
   */
  knownInternalUrls?: readonly string[];
  /** Liste `knownInternalUrls` tronquée (réponse `truncated: true`) : un lien vers une page absente n'est pas compté « inconnu ». */
  knownInternalUrlsTruncated?: boolean;
}

/** Calcul des notes (fonction pure, sans réseau) : injecté dans l'éditeur. */
export type ComputeScores = (input: ScoreInput) => ContentScores;

/**
 * Calcul des notes avec le détail dont l'éditeur a besoin (positions des phrases pour le surlignage, nombre de mots,
 * phrases éloignées du ton). Les objets renvoyés sont partagés avec le cache du calcul : ne jamais les modifier.
 */
export type ComputeAnalysis = (input: ScoreInput) => ContentAnalysis;

/** Passage sélectionné dans l'éditeur, avec le texte qui l'entoure (borné) : envoyé aux commandes IA. */
export interface EditorSelection {
  text: string;
  context: string;
}
