/**
 * Accès aux données des écrans de rapports et du réglage « Structure ».
 *
 * Mêmes principes que `alerts/api-types.ts`. `reports-demo.ts` fournit la démonstration (un petit magasin en mémoire),
 * `api-source.ts` choisit l'implémentation.
 */
import type { BrandingUpdate, ReportCreate, ReportPeriod, ReportUpdate, SeoBrandingDto, SeoReportDto, SeoReportRunDto } from "@/lib/seo/reports/types";

export interface ReportsScreenContext {
  siteId: string;
}

/** Compte e-mail pouvant envoyer un rapport (choix de l'expéditeur). Jamais de secret. */
export interface SenderAccount {
  id: string;
  label: string;
  email: string;
}

/** Aperçu d'un rapport : document HTML complet (A4, thème clair, CSS en ligne, sans ressource externe) affiché dans un cadre isolé. */
export interface ReportPreview {
  html: string;
}

export interface ReportsCrudApi {
  /** Rapports du site, du plus récent au plus ancien (`nextDueAt` calculé par le serveur). */
  listReports(): Promise<SeoReportDto[]>;
  getReport(reportId: string): Promise<SeoReportDto>;
  /** Création à partir d'un modèle (`template`) ou vide (`custom`) ; 20 rapports au plus par site. */
  createReport(input: ReportCreate): Promise<SeoReportDto>;
  updateReport(reportId: string, update: ReportUpdate): Promise<SeoReportDto>;
  deleteReport(reportId: string): Promise<void>;
  /** Comptes e-mail activés. */
  listSenderAccounts(): Promise<SenderAccount[]>;
}

export interface ReportsPreviewApi {
  /** Aperçu du rapport ENREGISTRÉ sur la période demandée (par défaut celle que produirait le rythme du rapport). */
  getPreview(reportId: string, period?: ReportPeriod): Promise<ReportPreview>;
}

export interface ReportsRunsApi {
  /** Rapports produits, du plus récent au plus ancien. */
  listRuns(reportId: string): Promise<SeoReportRunDto[]>;
  /** Production à la demande (résumé, PDF) : crée un rapport produit en brouillon ou prêt. */
  produceRun(reportId: string): Promise<SeoReportRunDto>;
  /** Modifie le résumé ; refusé si le rapport est déjà envoyé. */
  updateRunSummary(reportId: string, runId: string, summary: string): Promise<SeoReportRunDto>;
  /** Envoi manuel par e-mail (et notification) ; passe le rapport à « SENT ». */
  sendRun(reportId: string, runId: string): Promise<SeoReportRunDto>;
  /** Adresse de téléchargement du PDF (jamais le chemin du fichier sur le serveur). */
  pdfHref(reportId: string, runId: string): string;
}

export interface ReportsApi extends ReportsCrudApi, ReportsPreviewApi, ReportsRunsApi {
  /** `true` pour les données de démonstration : les écrans affichent un bandeau. */
  readonly demo: boolean;
}

/** Logo et couleurs de la structure (réglage global, sans site). */
export interface BrandingState {
  branding: SeoBrandingDto;
  /** Adresse affichable du logo (route d'image ou data URL), nulle sans logo. */
  logoSrc: string | null;
}

export interface BrandingApi {
  readonly demo: boolean;
  getBranding(): Promise<BrandingState>;
  /** `logo` absent = inchangé, nul = retiré (voir `brandingUpdateSchema`). */
  saveBranding(update: BrandingUpdate): Promise<BrandingState>;
}
