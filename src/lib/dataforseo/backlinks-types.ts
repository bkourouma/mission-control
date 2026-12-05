/**
 * Types des endpoints Backlinks de DataForSEO (lot 3) : contrat entre l'analyse des réponses (`backlinks-parse.ts`),
 * le client (`client.ts`, membre `backlinks`) et le module `src/lib/seo/backlinks/`.
 *
 * Module PUR (types seulement). Tout est sérialisable en JSON (dates en texte ISO 8601) pour passer par le cache
 * `SeoLabsCache`. Un chiffre inconnu vaut `null` (jamais 0). Le `rank` DataForSEO va de 0 à 1000.
 *
 * Les formes de réponse sont d'après la documentation DataForSEO (API Backlinks) : à confirmer au premier appel réel.
 */

/** Statut des liens demandés : actifs, perdus ou les deux. */
export type BacklinksStatus = "live" | "lost" | "all";

/** Résumé d'un domaine (`/backlinks/summary/live`). */
export interface BacklinksSummary {
  /** Domaine demandé, normalisé. */
  target: string;
  /** Rang DataForSEO du domaine, 0 à 1000 (null = inconnu). */
  rank: number | null;
  backlinks: number | null;
  /** Domaines référents (sous-domaines compris). */
  referringDomains: number | null;
  /** Domaines référents principaux (sans sous-domaines). */
  referringMainDomains: number | null;
  referringPages: number | null;
  referringIps: number | null;
  /** Liens portant l'attribut nofollow (`referring_links_attributes.nofollow`). null si la réponse ne le donne pas. */
  nofollowBacklinks: number | null;
  /** backlinks - nofollowBacklinks (jamais négatif) ; null si l'un des deux est inconnu. */
  dofollowBacklinks: number | null;
  brokenBacklinks: number | null;
  /** Score de spam des liens entrants (0-100), null si inconnu. */
  spamScore: number | null;
  /** Première apparition du domaine dans l'index (ISO), null si inconnue. */
  firstSeen: string | null;
  /** Pays des liens entrants : code ISO → nombre de liens (10 premiers au plus, tri décroissant). */
  countries: Record<string, number>;
  /** Extensions (tld) des domaines référents : « com » → nombre (10 premiers au plus). */
  tlds: Record<string, number>;
  /** Types de liens : « anchor », « image », « redirect », … → nombre. */
  linkTypes: Record<string, number>;
}

/** Un lien entrant (`/backlinks/backlinks/live`). */
export interface BacklinkItem {
  urlFrom: string;
  urlTo: string;
  /** Domaine de la page source, minuscules, sans « www. ». */
  domainFrom: string;
  /** Texte d'ancre ; null s'il est vide (lien-image, par exemple). */
  anchor: string | null;
  /** true = le lien transmet l'autorité (pas de nofollow / sponsored / ugc). */
  dofollow: boolean;
  /** Type de lien DataForSEO : « anchor », « image », « meta », « canonical », « alternate », « redirect »… */
  itemType: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  /** Lien apparu / perdu depuis le dernier passage de DataForSEO. */
  isNew: boolean;
  isLost: boolean;
  /** Rang du domaine source (0-1000) et de la page source (0-1000). */
  domainFromRank: number | null;
  pageFromRank: number | null;
  /** Pays du domaine source (ISO), null si inconnu. */
  domainFromCountry: string | null;
  spamScore: number | null;
  /**
   * Le fournisseur dit que la page cible est cassée (`is_broken`). null = champ absent (relevé antérieur, ou réponse sans
   * ce champ : forme à confirmer au premier appel réel). Facultatif : les relevés déjà en cache ne l'ont pas.
   */
  isBroken?: boolean | null;
  /** Code HTTP de la page cible vu par le fournisseur (`url_to_status_code`), null si absent. Facultatif. */
  urlToStatusCode?: number | null;
}

/** Un domaine référent (`/backlinks/referring_domains/live`). */
export interface ReferringDomainItem {
  domain: string;
  /** Rang DataForSEO du domaine (0-1000), null si inconnu. */
  rank: number | null;
  backlinks: number | null;
  referringPages: number | null;
  firstSeen: string | null;
  /** Date de perte (ISO) si le domaine ne renvoie plus de lien, sinon null. */
  lostDate: string | null;
  /** Pays (ISO) : champ `country` s'il existe, sinon le pays le plus fréquent de ses liens, sinon null. */
  country: string | null;
  spamScore: number | null;
}

/** Un texte d'ancre (`/backlinks/anchors/live`). */
export interface AnchorItem {
  /** Texte d'ancre ; chaîne vide pour les liens sans texte. */
  anchor: string;
  backlinks: number | null;
  referringDomains: number | null;
  firstSeen: string | null;
  rank: number | null;
  spamScore: number | null;
}

/** Un point de l'historique du domaine (`/backlinks/history/live`). */
export interface HistoryPoint {
  /** AAAA-MM-JJ. */
  date: string;
  rank: number | null;
  backlinks: number | null;
  referringDomains: number | null;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
}

export interface BacklinksList<T> {
  /** Total côté DataForSEO (peut dépasser le nombre d'éléments reçus). */
  total: number;
  items: T[];
}

/** Résultat d'un appel facturé : les données et la dépense RÉELLE (ou l'estimation si la réponse ne donne pas de coût). */
export interface BacklinksBilled<T> {
  data: T;
  costUsd: number;
}

export interface BacklinksListParams {
  target: string;
  /** 1 à 1000 (limite DataForSEO). */
  limit: number;
  offset?: number;
  status?: BacklinksStatus;
  /** Tri DataForSEO, p. ex. `["rank,desc"]`. */
  orderBy?: string[];
}

/** Interface du membre `backlinks` du client DataForSEO (et de son faux dans les tests). */
export interface BacklinksClient {
  /** Lève `DataForSeoApiError` de code `subscription` si l'API Backlinks n'est pas souscrite. */
  summary(p: { target: string }): Promise<BacklinksBilled<BacklinksSummary>>;
  referringDomains(p: BacklinksListParams): Promise<BacklinksBilled<BacklinksList<ReferringDomainItem>>>;
  backlinks(p: BacklinksListParams & { mode?: "as_is" | "one_per_domain" | "one_per_anchor" }): Promise<BacklinksBilled<BacklinksList<BacklinkItem>>>;
  anchors(p: BacklinksListParams): Promise<BacklinksBilled<BacklinksList<AnchorItem>>>;
  /** Historique mensuel du domaine (rang, liens, domaines référents). `dateFrom` / `dateTo` : AAAA-MM-JJ. */
  history(p: { target: string; dateFrom?: string; dateTo?: string }): Promise<BacklinksBilled<HistoryPoint[]>>;
}
