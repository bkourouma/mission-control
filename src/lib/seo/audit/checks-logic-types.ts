/**
 * Contrat interne du moteur de contrôles.
 *
 * Chaque contrôle du catalogue (checks-catalog.ts) est une fonction PURE : elle reçoit une page (ou les faits du site)
 * et un environnement déjà préparé par le chargeur (checks-logic-data.ts : requêtes SQL groupées, par lots), et renvoie
 * `null` (aucun problème) ou un objet de détail (problème ; `{}` si rien à préciser). Aucune fonction de contrôle ne touche
 * à la base de données.
 */
import type { AuditSiteFactsExtended } from "./site-facts";
import type { AuditPageData, AuditSeverity, HreflangEntry, RedirectHop } from "./types";

/** Détail court d'un problème (stocké en JSON dans AuditIssue.detail). */
export type CheckDetail = Record<string, unknown>;

/** Seuils du contrôle (AuditCheckDef.params). */
export type CheckParams = Record<string, number>;

/** Une page de l'audit telle que la voient les contrôles : AuditPageData + l'identifiant de la ligne. */
export type PageRow = AuditPageData & { id: number };

/**
 * Faits sur les liens SORTANTS d'une page, calculés en SQL groupé sur AuditLink (0 si aucun).
 * « Cible » = AuditLink.toStatus (code HTTP de la cible, rempli en fin d'exploration) ou la page cible (toPageId).
 */
export type PageLinkFacts = {
  internalToRedirect: number; // liens internes dont la cible répond 300-399
  internalToNoindex: number; // liens internes vers une page explorée en noindex (robotsMeta / xRobotsTag)
  internalToHttp: number; // liens internes dont l'adresse cible commence par http://
  internalBroken: number; // liens internes dont la cible répond 400 ou plus
  externalBroken: number; // liens externes dont la cible répond 400 ou plus
  anchorEmpty: number; // liens internes sans texte d'ancre
  anchorGeneric: number; // liens internes à ancre générique (« cliquez ici »…)
  internalNofollow: number; // liens internes en rel="nofollow"
};

export const EMPTY_LINK_FACTS: PageLinkFacts = {
  internalToRedirect: 0,
  internalToNoindex: 0,
  internalToHttp: 0,
  internalBroken: 0,
  externalBroken: 0,
  anchorEmpty: 0,
  anchorGeneric: 0,
  internalNofollow: 0,
};

/** Autre page de l'audit retrouvée par son adresse (cibles de canonical, hreflang, redirection). */
export type TargetPage = {
  url: string;
  finalUrl: string | null;
  statusCode: number | null;
  redirectChain: RedirectHop[];
  canonical: string | null;
  robotsMeta: string | null;
  xRobotsTag: string | null;
  indexable: boolean;
  hreflang: HreflangEntry[];
  contentType: string | null;
  blockedByRobots: boolean; // non explorée à cause de robots.txt : statusCode et fetchError nuls, ce n'est PAS une erreur
  fetchError: string | null; // la récupération a échoué (délai, connexion refusée, DNS, certificat)
};

/** Nombre de pages INDEXABLES (celle-ci comprise) qui partagent la même valeur non vide ; 0 si la page n'est pas concernée. > 1 = doublon. */
export type DuplicateCounts = {
  title: number;
  description: number;
  h1: number;
  content: number; // même contentHash
};

/** Mesures PageSpeed de la page (mobile d'abord, ordinateur en repli) ; null pour chaque valeur absente. */
export type PageSpeedFacts = {
  labScore: number | null; // 0-100 (Lighthouse, mobile)
  cruxLcpMs: number | null;
  cruxInpMs: number | null;
  cruxCls: number | null;
};

/** Ce que les contrôles de page savent du site. */
export type SiteEnv = {
  isHttps: boolean; // le site est servi en https (accueil, sinon majorité des pages)
  hasSitemap: boolean; // au moins un sitemap lu (AuditSiteFacts.sitemaps, found)
  hasRobotsTxt: boolean;
  /** Liens plafonnés par le robot (1 000 liens internes enregistrés par page au plus) : une page a `internalLinksOut` supérieur au nombre de ses liens internes enregistrés. Les contrôles qui comptent les liens entrants (page-one-inlink, linkrank-very-low) restent muets. */
  linksTruncated: boolean;
  /** La source « site » (suivre les liens) était active pour cet audit (settingsSnapshot.sourceSite). Faux : aucune page n'a été atteinte par un lien, donc `page-orphan` reste muet. */
  followLinks: boolean;
};

/** Page « jumelle » (quasi-doublon) d'une page, calculée par near-duplicates.ts. */
export type NearDuplicateFact = {
  twinUrl: string; // jumelle la plus proche (distance de Hamming minimale, puis adresse croissante)
  distance: number; // distance de Hamming entre les deux empreintes simhash (0 à 3)
  similarPages: number; // nombre de pages proches (jumelle comprise, doublons exacts exclus)
};

/** Adresse connue de Search Console mais absente de l'audit. */
export type GscUnseenUrl = { url: string; impressions: number; clicks: number };

/** Résultat du rapprochement Search Console / audit (checks-logic-gsc.ts). */
export type GscUnseen = {
  count: number; // nombre total d'adresses concernées (la liste est tronquée à 50)
  windowStart: string | null;
  windowEnd: string | null;
  urls: GscUnseenUrl[]; // triées par impressions décroissantes
};

export type PageCheckEnv = {
  site: SiteEnv;
  links: PageLinkFacts;
  targets: ReadonlyMap<string, TargetPage>; // clé = adresse telle que stockée dans AuditPage.url
  duplicates: DuplicateCounts;
  speed: PageSpeedFacts | null; // null : aucune mesure pour cette page (pas de problème)
  /** Quasi-doublon de la page ; absent ou null = pas de jumelle (ou contrôle désactivé : le chargeur ne le calcule pas). Facultatif pour ne pas casser les fixtures. */
  nearDuplicate?: NearDuplicateFact | null;
};

/** Agrégats des pages, pour les contrôles de site (calculés en SQL par le chargeur). */
export type SitePageStats = {
  pagesCrawled: number;
  distinctLangs: string[]; // codes de langue primaires (minuscules, sans pays) trouvés dans `lang` et dans les hreflang
  pagesWithHreflang: number;
  pagesWithOrganizationSchema: number; // schemaTypes contient Organization ou WebSite
};

export type SiteCheckEnv = {
  site: SiteEnv;
  stats: SitePageStats;
  now: Date; // date de l'évaluation (échéance du certificat)
  /** Adresses connues de Search Console et absentes de l'audit ; absent ou null = pas de données (ou contrôle désactivé). Facultatif. */
  gscUnseen?: GscUnseen | null;
  /** En-têtes de sécurité agrégés sur les pages explorées, par en-tête ; absent ou null = non mesuré (audit antérieur, colonnes nulles). Facultatif. */
  security?: SecurityAggregate | null;
};

/** Clés des en-têtes de sécurité contrôlés (mêmes noms que SecurityHeadersFacts). */
export type SecurityHeaderKey = "hsts" | "csp" | "xContentTypeOptions" | "xFrameOptions" | "referrerPolicy";

/** Résultat agrégé d'un en-tête : pages mesurées (HTML 2xx, en-têtes lus ; HSTS : pages HTTPS), dont pages où il manque, et 10 adresses au plus (ordre d'id). */
export type SecurityHeaderStat = { pages: number; measuredPages: number; sampleUrls: string[] };

export type SecurityAggregate = Record<SecurityHeaderKey, SecurityHeaderStat>;

export type PageCheckFn = (page: PageRow, env: PageCheckEnv, params: CheckParams) => CheckDetail | null;
export type SiteCheckFn = (facts: AuditSiteFactsExtended, env: SiteCheckEnv, params: CheckParams) => CheckDetail | null;

export type PageCheckRegistry = Record<string, PageCheckFn>;
export type SiteCheckRegistry = Record<string, SiteCheckFn>;

/** Un contrôle du catalogue tel qu'il s'applique à UN site : surcharge `SiteCheckOverride` appliquée. */
export type EffectiveCheck = {
  id: string;
  scope: "page" | "site";
  enabled: boolean;
  severity: AuditSeverity; // niveau effectif (surcharge, sinon niveau par défaut du catalogue)
  params: CheckParams;
  informational: boolean;
};

/** Un problème prêt à être écrit (pageId nul = problème de site). */
export type IssueDraft = {
  checkId: string; // identifiant du catalogue ou « custom:<id> »
  pageId: number | null;
  severity: AuditSeverity;
  detail: CheckDetail | null;
};

/** Compte les exceptions de contrôle neutralisées (voir checks-logic-errors.ts). */
export type CheckErrorCounter = {
  record(checkId: string): void;
  summary(): { checkId: string; count: number }[];
  warnIfAny(auditId: string): void;
};
