/**
 * Types du module « Trafic organique », partagés entre le serveur et le navigateur :
 * AUCUN import de Prisma ni de Node ici. Dates « jour » = textes AAAA-MM-JJ (voir types.ts).
 */
import type { MetricRow } from "@/lib/analytics";
import type { IsoDate, MetricDelta, ResolvedPeriod, SeoSyncKind, SeoSyncStatus, TrendSeries } from "@/lib/seo/types";

/** Nombre maximal de lignes renvoyées dans le tableau « Analyse du trafic organique » (les totaux, eux, portent sur tout). */
export const TRAFFIC_MAX_ROWS = 5000;
/** Nombre de requêtes principales listées par page d'arrivée. */
export const TRAFFIC_TOP_QUERIES = 3;

/** Une requête de recherche qui amène des clics sur une page. */
export interface QueryShare {
  query: string;
  clicks: number;
}

/** Valeurs de la période de comparaison pour une page d'arrivée (null = comparaison non demandée). */
export interface LandingPagePrevious {
  /** null : la période courante est incomplète pour Search Console, une variation par ligne serait trompeuse. */
  clicks: number | null;
  impressions: number | null;
  /** null si GA4 n'est pas disponible ou si sa période courante est incomplète. */
  sessions: number | null;
  conversions: number | null;
}

/** Une ligne du tableau croisé : une page d'arrivée, Search Console (GSC) + GA4. */
export interface LandingPageRow {
  /** Clé normalisée de la page (chemin sans protocole, sans www, sans paramètres, en minuscules, sans barre finale) : « /tarifs ». */
  key: string;
  /** Chemin à afficher : la variante de casse la plus fréquente, par exemple « /Tarifs ». */
  path: string;
  /** URL complète vue dans Search Console (pour le lien « ouvrir la page ») ; null si la page n'est connue que de GA4. */
  url: string | null;
  /** Nombre de requêtes distinctes qui ont affiché cette page (Search Console ; les requêtes anonymisées n'y figurent pas). */
  queryCount: number;
  /** Les requêtes principales, par clics décroissants (au plus TRAFFIC_TOP_QUERIES). */
  topQueries: QueryShare[];
  clicks: number;
  impressions: number;
  /** Fraction 0..1 (clics / impressions) ; 0 sans impression. */
  ctr: number;
  /** Position moyenne pondérée par les impressions ; null sans impression. */
  position: number | null;
  /** Sessions organiques (GA4, tous moteurs de recherche) ; null si GA4 n'est pas disponible pour ce site. */
  sessions: number | null;
  /** Conversions (événements clés GA4) ; null si GA4 n'est pas disponible. */
  conversions: number | null;
  /** conversions / sessions (fraction) ; null si GA4 absent ou sans session. */
  conversionRate: number | null;
  previous: LandingPagePrevious | null;
  inGsc: boolean;
  inGa4: boolean;
}

/** État de la collecte GA4 d'un site, pour le bandeau d'état. */
export type Ga4State =
  /** Le site n'a pas d'identifiant de propriété GA4. */
  | "NOT_CONFIGURED"
  /** GSC_CREDENTIALS n'est pas renseigné sur le serveur : aucune collecte possible. */
  | "NO_CREDENTIALS"
  /** Propriété renseignée, mais aucune collecte n'a encore eu lieu. */
  | "PENDING"
  /** Première collecte (reprise de l'historique) en cours ou à reprendre. */
  | "BACKFILLING"
  /** Données à jour. */
  | "OK"
  /** Dernière collecte en échec, nouvelle tentative prévue. */
  | "RETRYING"
  /** Dernière collecte en échec après 3 tentatives. */
  | "FAILED";

export interface Ga4RunInfo {
  kind: SeoSyncKind;
  status: SeoSyncStatus;
  attempts: number;
  rowCount: number;
  rangeFrom: IsoDate | null;
  rangeTo: IsoDate | null;
  /** Date ISO complète (instant). */
  startedAt: string;
  finishedAt: string | null;
  /** Message en français, jamais de clé ni de réponse brute. */
  error: string | null;
}

export interface Ga4Status {
  state: Ga4State;
  propertyId: string | null;
  /** Fin de la dernière collecte réussie (instant ISO) ; null s'il n'y en a jamais eu. */
  lastSuccessAt: string | null;
  lastRun: Ga4RunInfo | null;
  /** Première et dernière date présentes dans Ga4DailyPage (null si vide). */
  coveredFrom: IsoDate | null;
  coveredTo: IsoDate | null;
  /** Les anciennes données GA4 sont en cours de suppression (changement de propriété) : aucune collecte ne démarre avant la fin. */
  purging?: boolean;
}

/** Les indicateurs du haut de page ; chacun est null quand sa source n'est pas disponible. */
export interface TrafficKpis {
  /** Sessions organiques (GA4, tous moteurs de recherche). */
  sessions: MetricDelta | null;
  /** Conversions (événements clés GA4). */
  conversions: MetricDelta | null;
  /** conversions / sessions (fraction 0..1). */
  conversionRate: MetricDelta | null;
  /** Clics Search Console, pour mémoire à côté des sessions. */
  clicks: MetricDelta | null;
}

/** Courbes journalières de la période (une valeur par jour, jours sans donnée à 0) ; null si la source est absente. */
export interface TrafficTrends {
  sessions: TrendSeries | null;
  conversions: TrendSeries | null;
  clicks: TrendSeries | null;
}

/** Ce que la page lit en base (rapide, sans appel réseau) : GA4 + Search Console. */
export interface TrafficReport {
  siteId: string;
  domain: string;
  period: ResolvedPeriod;
  ga4: Ga4Status;
  /** Le site a-t-il une propriété Search Console renseignée ? */
  hasGscProperty: boolean;
  /** Y a-t-il des données Search Console dans la période ? */
  hasGscData: boolean;
  /**
   * Sessions GA4 dont la page d'arrivée est « (not set) » : comptées dans les KPI et les courbes mais sans ligne dans le tableau.
   * 0 si GA4 n'est pas disponible.
   */
  ga4NotSetSessions: number;
  /**
   * Vrai quand la portée du site (sous-dossier ou page) filtre Search Console et GA4 : les clics ne contiennent alors PAS les
   * requêtes anonymisées par Google (aucune page ne leur est rattachée), et les sessions « (not set) » sont exclues.
   * Faux pour un domaine ou un sous-domaine (aucun filtre).
   */
  scopeRestricted: boolean;
  kpis: TrafficKpis;
  trends: TrafficTrends;
  rows: LandingPageRow[];
  /**
   * Dernier jour importé de chaque source (null : aucune donnée). Quand il est antérieur à la fin de la période, la courbe de la
   * source s'arrête à ce jour (aucun zéro après) et ses indicateurs n'ont plus de variation. Facultatif : absent = inconnu.
   */
  lastDays?: { clicks: IsoDate | null; ga4: IsoDate | null };
  /** Nombre total de pages d'arrivée avant plafonnement à TRAFFIC_MAX_ROWS. */
  totalPages: number;
  truncated: boolean;
}

// ── Umami ───────────────────────────────────────────────────

export interface UmamiOk {
  state: "OK";
  /** Visiteurs uniques / visites / pages vues de la période, avec la période précédente. */
  visitors: MetricDelta;
  visits: MetricDelta;
  pageviews: MetricDelta;
  /** Visites par jour (une valeur par jour de la période) et, si demandée, la période précédente alignée par rang. */
  visitsSeries: TrendSeries;
  /** Origines des visites (« Direct » = libellé vide), pays (code ISO) et appareils (libellés Umami bruts), du plus au moins fréquent. */
  sources: MetricRow[];
  countries: MetricRow[];
  devices: MetricRow[];
  fetchedAt: string;
  /** Vrai si les sources ont pu être lues avec succès ; faux si la métrique n'a pas pu être obtenue (erreur API). */
  sourcesAvailable?: boolean;
}

/** Section Umami : toujours une réponse, jamais d'exception (Umami peut être absent, non lié ou en panne). */
export type UmamiSectionDto =
  /** Le site n'est pas relié à un site Umami (Site.umamiWebsiteId vide). */
  | { state: "NOT_LINKED" }
  /** UMAMI_URL / UMAMI_USERNAME / UMAMI_PASSWORD absents du serveur. */
  | { state: "NOT_CONFIGURED" }
  /** Umami injoignable, a refusé la connexion ou ne connaît pas ce site ; message en français. */
  | { state: "UNAVAILABLE"; message: string }
  | UmamiOk;
