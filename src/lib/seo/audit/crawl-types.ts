/**
 * Contrat interne du robot d'exploration. Les implémentations RESPECTENT ces
 * interfaces, elles ne les modifient pas (elles peuvent ajouter des types dans leurs propres fichiers). Aucune dépendance serveur.
 *
 * Vue d'ensemble : runCrawl (crawl.ts) pilote GuardedFetcher (fetch-guard.ts), RobotsAccess + sitemaps (crawl-facts.ts, robots.ts,
 * sitemap.ts), l'extracteur HTML (crawl-html.ts), PageRenderer (render.ts) et AuditStore (persist.ts). Le job (job-run.ts) l'appelle.
 */
import type { SiteScope } from "@/lib/seo/types";
import type { AiBotId, AuditSiteFactsExtended } from "./site-facts";
import type { AuditLinkData, AuditPageData, RedirectHop } from "./types";
import type { AuditBotValue, AuditSettingsDto } from "./types-settings";

// ───────────── Site, portée, URL ─────────────

/** Le site audité tel que le lit le robot (colonnes de `Site`). `domain` est sans protocole ni « www. ». */
export type CrawlSite = { id: string; domain: string; scope: SiteScope; scopeValue: string };

/**
 * Portée du site pour le robot (crawl-url.ts). `inDomain` : même domaine, avec ou sans « www. » (garde SSRF, redirections).
 * `inScope` : dans la portée suivie (domaine entier, sous-domaine, sous-dossier, URL) ; c'est ce qui rend un lien « interne ».
 */
export interface ScopeMatcher {
  inDomain(url: string): boolean;
  inScope(url: string): boolean;
  /** URL de départ de l'exploration : accueil, dossier ou page selon la portée (https par défaut). */
  startUrl: string;
  /** Racine du site (« https://domaine/ ») pour robots.txt et les sitemaps par défaut. */
  originUrl: string;
}

/** Normalise une URL : absolue (par rapport à `base`), http(s) seulement, fragment retiré, paramètres à supprimer retirés. Null si inutilisable. */
export type UrlNormalizer = (raw: string, base?: string) => string | null;

// ───────────── Récupération sûre (fetch-guard.ts) ─────────────

export type FetchGuardCode =
  | "BAD_URL" // adresse illisible ou protocole autre que http(s)
  | "OUT_OF_SCOPE" // domaine différent de celui du site
  | "BAD_PORT" // port non autorisé (seuls 80 et 443 par défaut)
  | "PRIVATE_ADDRESS" // résolution DNS vers une adresse privée, de bouclage ou link-local
  | "DNS"
  | "CONNECT"
  | "TLS"
  | "TIMEOUT"
  | "TOO_MANY_REDIRECTS"
  | "ABORTED";

export interface FetchRequest {
  url: string;
  method?: "GET" | "HEAD";
  /** Octets de corps lus au plus (après décompression). Défaut : 5 Mio. */
  maxBytes?: number;
  /** Délai total par requête, en ms. Défaut : 15 000. */
  timeoutMs?: number;
  accept?: string;
}

export interface FetchResponse {
  /** URL réellement demandée. */
  url: string;
  status: number;
  /** En-têtes en minuscules (les valeurs multiples sont jointes par « , »). `set-cookie` n'est pas conservé. */
  headers: Record<string, string>;
  /** Corps décompressé (gzip, deflate, br), tronqué à maxBytes ; vide pour HEAD. */
  body: Buffer;
  /** Octets de corps lus (décompressés). */
  bodyBytes: number;
  /** Valeur de Content-Length si présente. */
  contentLength: number | null;
  /** Vrai si le corps a été coupé à maxBytes. */
  truncated: boolean;
  /** Durée totale de la requête (envoi → fin du corps), en ms. */
  elapsedMs: number;
  /** Délai avant les en-têtes, en ms. */
  ttfbMs: number;
}

export interface FollowResult {
  /** Dernière réponse obtenue (la finale, ou la dernière redirection si on s'est arrêté). */
  response: FetchResponse;
  /** Seulement les sauts de redirection, dans l'ordre : { url demandée, code 3xx }. Vide s'il n'y a pas de redirection. */
  chain: RedirectHop[];
  /** URL finale (cible de la dernière redirection suivie, ou l'URL demandée). */
  finalUrl: string;
  /** Une adresse déjà visitée revient dans la chaîne : on s'arrête. */
  loop: boolean;
  /** Plus de `maxHops` redirections : on s'arrête. */
  tooManyRedirects: boolean;
  /** La redirection mène hors du domaine : elle n'est PAS suivie ; contient l'adresse cible. */
  leftDomain: string | null;
}

export interface GuardedFetcher {
  /** Une requête, sans suivre les redirections. Lève FetchGuardError. */
  fetchOnce(req: FetchRequest): Promise<FetchResponse>;
  /** Suit les redirections à la main (chaque saut revérifié : domaine, port, DNS). Ne lève que pour l'URL de départ ou une erreur réseau. */
  fetchFollow(req: FetchRequest, opts?: { maxHops?: number }): Promise<FollowResult>;
  /** Vérifie une URL sans la lire (domaine + port + DNS non privé). Lève FetchGuardError. Sert à l'interception de requêtes du rendu JavaScript. */
  assertAllowed(url: string): Promise<void>;
}

// ───────────── Magasin des résultats (persist.ts) ─────────────

/** Une page et ses liens, tels que produits par le robot. `links` : au plus 1 000 internes et 100 externes, dédoublonnés par URL cible, `fromUrl` = `page.url`. */
export interface PageBatchItem {
  page: AuditPageData;
  links: AuditLinkData[];
}

export interface FinalizeLinksResult {
  storedLinks: number;
  internalLinks: number;
  brokenInternalLinks: number;
  orphanPages: number;
}

/** Écriture des résultats par lots, au fil de l'exploration. Implémentation Prisma : persist.ts ; en mémoire pour les tests du robot. */
export interface AuditStore {
  /** Écrit un lot (idempotent par [auditId, url]) : pages d'abord, puis leurs liens. */
  savePages(items: PageBatchItem[]): Promise<void>;
  /**
   * Fin d'exploration, par requêtes d'ensemble (jamais tout en mémoire) : AuditLink.toPageId et toStatus (code de la page cible),
   * AuditPage.inlinks (sources distinctes), AuditPage.brokenLinksOut (liens internes vers une cible en 4xx/5xx ou sans réponse).
   */
  finalizeLinks(): Promise<FinalizeLinksResult>;
}

// ───────────── Rendu JavaScript (render.ts) ─────────────

export interface RenderedPage {
  experience?: import("./render-experience").PageExperience | null;
  /** DOM sérialisé après exécution du JavaScript. */
  html: string;
  /** Code de la navigation principale si connu. */
  status: number | null;
  finalUrl: string;
  elapsedMs: number;
  /** Requêtes refusées par la garde (hors domaine, adresse privée). */
  blockedRequests: number;
}

export interface PageRenderer {
  render(url: string, opts?: { timeoutMs?: number; inspectExperience?: boolean; conversionSelectors?: string[] }): Promise<RenderedPage>;
  /** Ferme le navigateur ; sans effet s'il l'est déjà. */
  close(): Promise<void>;
}

// ───────────── Robots.txt, sitemaps, faits du site (robots.ts, sitemap.ts, crawl-facts.ts) ─────────────

/** Robots d'IA suivis (clé = jeton en minuscules, valeur = jeton tel que publié). */
export const AI_BOTS = { gptbot: "GPTBot", claudebot: "ClaudeBot", perplexitybot: "PerplexityBot", "google-extended": "Google-Extended", ccbot: "CCBot" } as const satisfies Record<AiBotId, string>;

/** Jeton de produit de notre robot dans robots.txt (« User-agent: MissionControlAudit »). */
export const AUDIT_BOT_TOKEN = "MissionControlAudit";

/** Ce que le robot demande à robots.txt. */
export interface RobotsAccess {
  /** L'URL peut-elle être explorée par notre robot (groupe dédié, sinon « * ») ? Vrai si robots.txt est absent ou illisible. */
  isAllowed(url: string): boolean;
  /** Crawl-delay demandé à notre robot (secondes), s'il existe. */
  crawlDelay: number | null;
}

/** Faits du site (`SiteAudit.siteFacts`) : définis dans site-facts.ts (fichier autonome, partagé avec les contrôles) ; `parseSiteFacts` les relit sans jamais lever. */
export type { AiBotId, AuditSiteFactsExtended } from "./site-facts";


// ───────────── Robot (crawl.ts) ─────────────

export interface CrawlProgress {
  pagesDiscovered: number;
  pagesCrawled: number;
}

/** Plafonds techniques du robot (valeurs par défaut dans crawl.ts, surchargeables pour les tests). */
export interface CrawlLimits {
  maxInternalLinksPerPage: number; // liens internes enregistrés par page : 1 000
  maxExternalLinksPerPage: number; // liens externes enregistrés par page : 100
  batchSize: number; // pages par lot d'écriture, 50
  htmlMaxBytes: number; // 5 Mio
  requestTimeoutMs: number; // 15 000
  maxRedirectHops: number; // 10
  maxSitemapUrls: number; // 50 000
  maxResourceProbes: number; // HEAD de poids de ressources, par audit : 3 000
  maxResourcesPerPage: number; // 60
  maxExternalProbes: number; // cibles de liens externes distinctes sondées (HEAD) par audit : 200
  timeBudgetMs: number; // durée maximale de l'exploration (facts + pages), 3 h : au-delà, arrêt propre (succès partiel)
}

export interface CrawlContext {
  auditId: string;
  site: CrawlSite;
  /** Réglages de l'audit (`hasCredentials` seulement : les identifiants sont déjà dans `fetcher`). */
  settings: AuditSettingsDto;
  store: AuditStore;
  fetcher: GuardedFetcher;
  /** Non nul seulement si `settings.renderJs`. Fermé par l'appelant. */
  renderer: PageRenderer | null;
  /** Sonde des liens EXTERNES (HEAD, hôtes publics, jamais d'identifiants ; `createGuardedFetcher({ allowAnyHost: true })`). Null : liens externes non sondés (toStatus vide). */
  externalFetcher?: GuardedFetcher | null;
  /** Récupérateur SANS identifiants (même domaine) pour la vérification HTTP vers HTTPS de l'accueil : le mot de passe ne doit jamais partir en clair. Défaut : `fetcher` (qui n'envoie de toute façon les identifiants que sur https). */
  plainFetcher?: GuardedFetcher | null;
  bot: AuditBotValue;
  /** Appelée au plus toutes les secondes et à chaque lot écrit. */
  onProgress?: (p: CrawlProgress) => void | Promise<void>;
  /** Interrogée entre deux pages. */
  shouldCancel?: () => boolean | Promise<boolean>;
  /** Injectables pour les tests (temporisation, horloge). */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  limits?: Partial<CrawlLimits>;
}

export interface CrawlResult {
  outcome: "completed" | "canceled";
  pagesDiscovered: number;
  pagesCrawled: number;
  limitReached: boolean;
  /** Cibles de liens externes sondées (HEAD) : leur code est dans AuditLink.toStatus. */
  externalProbes: number;
  /** Pages dont le HTML a été coupé à la taille maximale (5 Mio) : nombre total et 20 adresses au plus. Écrit par le job dans siteFacts.crawl.truncatedPages (champ du JSON non exposé par parseSiteFacts, qui est figé). */
  truncatedPages: { count: number; urls: string[] };
  facts: AuditSiteFactsExtended;
  links: FinalizeLinksResult;
}
