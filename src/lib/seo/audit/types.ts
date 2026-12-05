/**
 * Types et contrats partagés de l'audit technique.
 * Fichier de référence ; le schéma l'étend (sans renommer ce qui suit).
 */
import type { SchemaDoc } from "./structured-types";

/** Les huit rapports thématiques (modèle : Semrush). Les identifiants sont stockés en base : ne jamais les renommer. */
export const AUDIT_REPORT_IDS = ["exploration", "robots", "https", "international", "performance", "maillage", "contenu", "balisage"] as const;
export type AuditReportId = (typeof AUDIT_REPORT_IDS)[number];

/** Les trois niveaux d'un problème. Stockés tels quels en base. */
export const AUDIT_SEVERITIES = ["ERROR", "WARNING", "NOTICE"] as const;
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

/** Libellés français des trois niveaux. */
export const AUDIT_SEVERITY_LABELS: Record<AuditSeverity, string> = {
  ERROR: "Erreur",
  WARNING: "Avertissement",
  NOTICE: "Remarque",
};

/** Libellés français des huit rapports thématiques. */
export const AUDIT_REPORT_LABELS: Record<AuditReportId, string> = {
  exploration: "Exploration",
  robots: "Robots.txt",
  https: "HTTPS",
  international: "International",
  performance: "Performance",
  maillage: "Maillage interne",
  contenu: "Contenu et balises",
  balisage: "Balisage",
};

/** États d'une exécution (miroir de l'enum Prisma AuditStatus, sans dépendance serveur). */
export const AUDIT_STATUSES = ["QUEUED", "RUNNING", "SUCCESS", "FAILED", "CANCELED"] as const;
export type AuditStatusValue = (typeof AUDIT_STATUSES)[number];

/** Origine d'une exécution (miroir de AuditTrigger). */
export const AUDIT_TRIGGERS = ["SCHEDULED", "MANUAL"] as const;
export type AuditTriggerValue = (typeof AUDIT_TRIGGERS)[number];

/** Une étape d'une chaîne de redirections. */
export type RedirectHop = { url: string; status: number };

/** Une déclaration hreflang trouvée dans une page. */
export type HreflangEntry = { lang: string; url: string };

/**
 * Une page telle que la produit le robot : correspond 1-1 aux colonnes d'AuditPage (hors id, auditId),
 * avec les listes déjà décodées (le stockage les écrit en JSON texte).
 */
export type AuditPageData = {
  url: string; // normalisée
  finalUrl: string | null;
  statusCode: number | null;
  redirectChain: RedirectHop[];
  depth: number | null;
  responseMs: number | null;
  htmlBytes: number | null;
  cssBytes: number | null;
  jsBytes: number | null;
  imageBytes: number | null;
  contentType: string | null;
  title: string | null;
  titleLength: number | null;
  metaDescription: string | null;
  metaDescriptionLength: number | null;
  h1: string | null;
  h1Count: number;
  canonical: string | null;
  robotsMeta: string | null;
  xRobotsTag: string | null;
  indexable: boolean;
  blockedByRobots: boolean;
  hreflang: HreflangEntry[];
  lang: string | null;
  internalLinksOut: number;
  externalLinksOut: number;
  brokenLinksOut: number;
  inlinks: number;
  imagesCount: number;
  imagesWithoutAlt: number;
  schemaTypes: string[];
  mixedContentCount: number;
  schemaInvalidCount: number; // blocs JSON-LD illisibles
  /** Éléments de données structurées (JSON-LD, microdata, RDFa), bornés. Absent ou null : pas d'extraction (audit antérieur, page non HTML). */
  schemaItems?: SchemaDoc | null;
  inSitemap: boolean;
  linkRank: number | null;
  wordCount: number | null;
  contentHash: string | null;
  rendered: boolean;
  fetchError: string | null;
  crawledAt?: Date;
  // Chantier « seo-rivaliser » (lot 1). Facultatifs : absent ou null = page explorée avant ces mesures, ou page non HTML.
  /** Empreinte de quasi-doublon du texte principal : 64 bits en hexadécimal minuscule, 16 caractères (zéros à gauche conservés). */
  simhash?: string | null;
  /** En-têtes de sécurité présents dans la réponse (stockés en JSON compact dans AuditPage.securityHeaders). */
  securityHeaders?: SecurityHeadersFacts | null;
  /** Images dans un format ancien (ni WebP, ni AVIF, ni SVG). */
  imagesLegacyFormat?: number | null;
  /** Images sans attributs width et height. */
  imagesWithoutSize?: number | null;
};

/**
 * En-têtes de sécurité d'une page (vrai = protection présente). Clés stockées en base (JSON de AuditPage.securityHeaders) :
 * ne jamais les renommer. `xFrameOptions` vaut vrai si X-Frame-Options est présent OU si la CSP contient « frame-ancestors ».
 */
export type SecurityHeadersFacts = {
  hsts: boolean;
  csp: boolean;
  xContentTypeOptions: boolean;
  xFrameOptions: boolean;
  referrerPolicy: boolean;
};

/** Un lien trouvé par le robot. Les pages sont désignées par leur URL normalisée (les identifiants sont attribués à l'écriture). */
export type AuditLinkData = {
  fromUrl: string;
  toUrl: string;
  toPageUrl: string | null; // null si externe ou non explorée
  isInternal: boolean;
  nofollow: boolean;
  anchor: string | null; // court
  toStatus: number | null; // rempli en fin d'exploration
};

/** Un problème détecté. */
export type AuditIssueData = {
  checkId: string; // identifiant du catalogue ou « custom:<id> »
  pageUrl: string | null; // null : problème de site
  severity: AuditSeverity; // niveau effectif au moment de l'audit
  detail: Record<string, unknown> | null;
};

/** Résumé d'une exécution : compteurs, score, statut. */
export type AuditRunSummary = {
  id: string;
  status: AuditStatusValue;
  trigger: AuditTriggerValue;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
  pagesDiscovered: number;
  pagesCrawled: number;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
  healthScore: number | null; // 0-100 ; null si aucune page explorée
  error: string | null;
  detailsPurged: boolean;
};

/** Ce que savent lire les contrôles sur le site lui-même (hors pages). */
export type AuditSiteFacts = {
  scopeDomain: string; // domaine de portée (sans protocole ni « www. »)
  robotsTxt: {
    present: boolean;
    valid: boolean;
    text: string | null;
  };
  sitemaps: { url: string; found: boolean; urlCount: number | null }[];
  httpRedirectsToHttps: boolean | null; // null : non vérifié
  certificate: { valid: boolean; validUntil: Date | null } | null; // null : non vérifié
};

/** Tranches du score de santé. */
export const HEALTH_BANDS = ["faible", "moyen", "bon", "excellent"] as const;
export type HealthBand = (typeof HEALTH_BANDS)[number];

export const HEALTH_BAND_LABELS: Record<HealthBand, string> = {
  faible: "Faible",
  moyen: "Moyen",
  bon: "Bon",
  excellent: "Excellent",
};

/** Tranche d'un score : faible 0-30, moyen 31-70, bon 71-90, excellent 91-100 (le score est d'abord arrondi à l'entier). */
export function healthBand(score: number): HealthBand {
  const s = Number.isFinite(score) ? Math.round(Math.min(100, Math.max(0, score))) : 0;
  if (s <= 30) return "faible";
  if (s <= 70) return "moyen";
  if (s <= 90) return "bon";
  return "excellent";
}

/**
 * Score de santé (calcul publié d'Ahrefs) : pages internes sans problème de niveau Erreur ÷ pages internes explorées × 100.
 * Arrondi à une décimale, sans jamais afficher 100 tant qu'une page a une erreur (plafonné à 99,9).
 * Renvoie null si aucune page n'a été explorée (le plus prudent : pas de score plutôt qu'un 100 trompeur).
 */
export function computeHealthScore(pagesWithoutError: number, pagesCrawled: number): number | null {
  if (!Number.isFinite(pagesCrawled) || pagesCrawled <= 0) return null;
  const sans = Math.min(Math.max(Number.isFinite(pagesWithoutError) ? pagesWithoutError : 0, 0), pagesCrawled);
  const score = Math.round((sans / pagesCrawled) * 1000) / 10;
  return sans < pagesCrawled ? Math.min(score, 99.9) : score;
}
