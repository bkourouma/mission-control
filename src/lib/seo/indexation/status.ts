/**
 * État d'indexation d'un site dans Google, résumé à partir des inspections Search Console DÉJÀ enregistrées
 * (`SeoCollectionJob` de type URL_INSPECTION, statut DONE, résultat « GOOGLE_INDEXED_SNAPSHOT »).
 *
 * Fonctions PURES : aucun accès à la base ni au réseau, aucune inspection déclenchée (quota Google). La lecture en base
 * est dans `read.ts` ; les libellés français dans `labels.ts`.
 *
 * États d'une page :
 *  - « indexed »  : la dernière inspection (récente) dit que la page est dans l'index de Google ;
 *  - « excluded » : la dernière inspection (récente) dit que la page n'est pas dans l'index (exclue ou en erreur) ;
 *  - « unknown »  : jamais inspectée, ou verdict non communiqué par Google ;
 *  - « stale »    : la dernière inspection date de plus de `INDEXATION_STALE_DAYS` jours ; `lastKnown` garde son verdict.
 *
 * Alias : quand l'adresse inspectée n'est qu'une variante de la page (« www », « / » final, redirection, autre page avec
 * balise canonique correcte), son résultat « exclue » ne vaut pas pour la page : voir `aliasTargetOf` et `aliasOf`.
 */

const DAY_MS = 86_400_000;

/**
 * Au-delà de ce nombre de jours, une inspection est « périmée ». HYPOTHÈSE MÉTIER (prudente) : 14 jours, soit deux fois
 * la fraîcheur de 7 jours de l'écran Opérations ; un constat d'exclusion périmé reste affiché (en avertissement), jamais effacé.
 */
export const INDEXATION_STALE_DAYS = 14;

/** Version enregistrée par `inspectIndexedUrl` (src/lib/seo/operations/collectes-indexation.ts). */
export const INSPECTION_SNAPSHOT_VERSION = "GOOGLE_INDEXED_SNAPSHOT";

export type PageIndexationState = "indexed" | "excluded" | "unknown" | "stale";
/** Classement d'un verdict, indépendamment de son âge. */
export type VerdictClass = "indexed" | "excluded" | "unknown";

/** Une inspection lisible (une ligne `SeoCollectionJob` décodée). Dates en ISO. */
export interface InspectionSnapshot {
  /** Adresse inspectée, telle qu'enregistrée. */
  url: string;
  /** Chemin comparable (« / » pour l'accueil, sans « / » final sinon). */
  path: string;
  /** Fin de l'inspection (à défaut, date d'observation du résultat). */
  inspectedAt: string;
  /** Verdict brut de Google : PASS, PARTIAL, NEUTRAL, FAIL, VERDICT_UNSPECIFIED (ou null). */
  verdict: string | null;
  /** Raison donnée par Google (« Explorée, actuellement non indexée »), dans la langue demandée (fr-FR). */
  coverageState: string | null;
  robotsTxtState: string | null;
  indexingState: string | null;
  pageFetchState: string | null;
  /** Dernier passage du robot de Google sur la page (ISO), d'après Google. */
  lastCrawlTime: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
}

/** État d'indexation d'une page importante. */
export interface PageIndexationStatus {
  /** Adresse de la page (https://<domaine><chemin>). */
  url: string;
  path: string;
  isHome: boolean;
  state: PageIndexationState;
  /** Verdict de la dernière inspection, quel que soit son âge (null : jamais inspectée ; « unknown » : alias en attente). */
  lastKnown: VerdictClass | null;
  /** Fin de la dernière inspection (ISO) ; null si jamais inspectée. */
  inspectedAt: string | null;
  /** Âge de la dernière inspection en jours entiers ; null si jamais inspectée. */
  ageDays: number | null;
  verdict: string | null;
  /** Raison donnée par Google ; null si absente. */
  reason: string | null;
  /** Dernier passage du robot de Google (ISO) ; null si inconnu. */
  lastCrawlAt: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  /** Vrai si Google a choisi une autre adresse de référence que la vôtre ; null si l'une des deux manque. */
  canonicalMismatch: boolean | null;
  robotsTxtState: string | null;
  indexingState: string | null;
  pageFetchState: string | null;
  /**
   * Adresse « de référence » quand l'adresse inspectée n'est qu'un alias de la page (variante avec ou sans « www », avec ou
   * sans « / » final, redirection, « Autre page avec balise canonique correcte ») : c'est le verdict de CETTE adresse qui
   * compte pour la page. Null si l'inspection porte directement sur la bonne adresse.
   *  - adresse de référence déjà inspectée : l'état de la page est celui de sa dernière inspection (`url` = cette adresse) ;
   *  - pas encore inspectée : état « unknown » (jamais « excluded ») ; l'inspection automatique l'inspecte en priorité.
   */
  aliasOf: string | null;
  /** Dernière inspection (ISO) de l'adresse de référence `aliasOf`, quel qu'en soit le résultat ; null si jamais inspectée. */
  referenceInspectedAt: string | null;
}

/** Résumé d'un site, consommé par la vue d'ensemble, la page Projets, les alertes et le plan d'actions (lot 6). */
export interface SiteIndexationStatus {
  siteId: string;
  domain: string;
  /** Instant du calcul (ISO). */
  evaluatedAt: string;
  staleAfterDays: number;
  /**
   * Synthèse : « excluded » dès qu'une page importante est exclue (inspection récente), sinon l'état de l'accueil.
   */
  state: PageIndexationState;
  /** Page d'accueil (toujours présente). */
  home: PageIndexationStatus;
  /** Pages importantes : l'accueil d'abord, puis les pages cibles des mots-clés suivis. */
  pages: PageIndexationStatus[];
  /** Pages importantes exclues d'après une inspection récente (accueil compris). */
  excluded: PageIndexationStatus[];
}

const PASS_VERDICTS = new Set(["PASS", "PARTIAL"]);
const EXCLUDED_VERDICTS = new Set(["NEUTRAL", "FAIL"]);
/** Libellés français affichés par l'écran Opérations : un résultat recopié depuis l'écran reste reconnu. */
const FRENCH_VERDICTS: Record<string, VerdictClass> = {
  "indexée": "indexed",
  "exclue de l'index": "excluded",
  "erreur d'indexation": "excluded",
};

/** Classe un verdict de Google (code brut, ou libellé français de l'écran Opérations). */
export function classifyVerdict(verdict: string | null | undefined): VerdictClass {
  if (!verdict) return "unknown";
  const code = verdict.trim().toUpperCase();
  if (PASS_VERDICTS.has(code)) return "indexed";
  if (EXCLUDED_VERDICTS.has(code)) return "excluded";
  const french = FRENCH_VERDICTS[verdict.trim().toLowerCase().replace(/[’`]/g, "'")];
  return french ?? "unknown";
}

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

/** Chemin comparable : « / » pour l'accueil, sans « / » final ailleurs. */
export function comparablePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

/** Chemin d'une adresse du site (http ou https, avec ou sans « www. ») ; null si illisible ou hors site. */
export function sitePath(domain: string, raw: string): string | null {
  const host = normalizeHost(domain);
  if (!host) return null;
  try {
    const url = new URL(raw, `https://${host}/`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (normalizeHost(url.hostname) !== host) return null;
    return comparablePath(url.pathname);
  } catch {
    return null;
  }
}

function text(value: unknown, max = 2000): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function iso(value: unknown): string | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const at = new Date(value);
  return Number.isFinite(at.getTime()) ? at.toISOString() : null;
}

/**
 * Décode une ligne d'inspection enregistrée. Null si le résultat est illisible, d'une autre version, d'un autre site, ou
 * daté dans le futur (horloge incohérente).
 */
export function parseInspection(
  row: { result: string | null; finishedAt: Date | string | null },
  domain: string,
  now: Date,
): InspectionSnapshot | null {
  let data: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(row.result ?? "null");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    data = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  if (data.version !== INSPECTION_SNAPSHOT_VERSION || typeof data.url !== "string") return null;
  const path = sitePath(domain, data.url);
  const inspectedAt = iso(row.finishedAt) ?? iso(data.observedAt);
  if (!path || !inspectedAt || Date.parse(inspectedAt) > now.getTime() + 60_000) return null;
  return {
    url: data.url.slice(0, 2000),
    path,
    inspectedAt,
    verdict: text(data.verdict, 100),
    coverageState: text(data.coverageState, 300),
    robotsTxtState: text(data.robotsTxtState, 100),
    indexingState: text(data.indexingState, 100),
    pageFetchState: text(data.pageFetchState, 100),
    lastCrawlTime: iso(data.lastCrawlTime),
    googleCanonical: text(data.googleCanonical),
    userCanonical: text(data.userCanonical),
  };
}

/** Clé d'une adresse : protocole, hôte (sans casse), chemin sans « / » final, paramètres ; le fragment est ignoré. */
export function addressKey(raw: string): string {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    return `${u.protocol}//${u.host.toLowerCase()}${comparablePath(u.pathname)}${u.search}`;
  } catch {
    return raw.trim().replace(/\/+$/, "");
  }
}

/** Compare deux adresses de référence sans tenir compte de la casse de l'hôte ni d'un « / » final. */
export function sameCanonical(a: string, b: string): boolean {
  return addressKey(a) === addressKey(b);
}

/** Consignes « noindex » (balise ou en-tête HTTP) : la page demande elle-même à ne pas être indexée. */
export const NOINDEX_STATES: ReadonlySet<string> = new Set(["BLOCKED_BY_META_TAG", "BLOCKED_BY_HTTP_HEADER"]);
/** Erreurs de lecture de la page par Google. */
export const FETCH_ERROR_STATES: ReadonlySet<string> = new Set(["NOT_FOUND", "SOFT_404", "SERVER_ERROR", "REDIRECT_ERROR", "ACCESS_DENIED", "ACCESS_FORBIDDEN", "BLOCKED_4XX"]);
const codeOf = (value: string | null | undefined) => (value ?? "").trim().toUpperCase();

/** Vrai si l'inspection montre un blocage propre à la page (noindex, robots.txt, erreur de lecture) : jamais un simple alias. */
export function hasBlockingSignal(s: Pick<InspectionSnapshot, "indexingState" | "robotsTxtState" | "pageFetchState">): boolean {
  const indexing = codeOf(s.indexingState);
  const fetch = codeOf(s.pageFetchState);
  return NOINDEX_STATES.has(indexing) || indexing === "BLOCKED_BY_ROBOTS_TXT" || codeOf(s.robotsTxtState) === "DISALLOWED" || fetch === "BLOCKED_ROBOTS_TXT" || FETCH_ERROR_STATES.has(fetch);
}

/**
 * Raisons de Google qui disent que l'adresse inspectée n'est qu'un alias d'une autre (français, langue demandée, et anglais).
 * « Erreur de redirection » n'en fait pas partie : c'est une erreur de lecture.
 */
const ALIAS_REASONS = [/^page avec redirection\b/, /^page with redirect\b/, /^autre page avec balise canonique (correcte|appropriée)\b/, /^alternate page with proper canonical\b/];

function isAliasReason(reason: string | null): boolean {
  if (!reason) return false;
  const flat = reason.trim().toLowerCase().replace(/[’`]/g, "'");
  return ALIAS_REASONS.some((re) => re.test(flat));
}

/** Même adresse avec ou sans « www. » (même chemin, HTTPS). Null si illisible. */
function otherHostForm(raw: string): string | null {
  try {
    const u = new URL(raw);
    u.protocol = "https:";
    u.hash = "";
    u.hostname = u.hostname.toLowerCase().startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Adresse de référence d'une inspection « alias », ou null si l'inspection vaut pour la page elle-même. Une inspection exclue
 * est un alias, sans blocage propre à la page (noindex, robots.txt, erreur de lecture), quand :
 *  - Google a retenu une autre adresse de référence SUR LE MÊME SITE et pour la même page (« www », « / » final, http) ;
 *  - ou Google donne une raison d'alias (redirection, « Autre page avec balise canonique correcte ») et a retenu une autre
 *    adresse du même site (même une autre page : la page renvoie volontairement vers elle) ;
 *  - ou Google donne une raison d'alias sans adresse retenue : on essaie l'autre forme de l'hôte (avec ou sans « www »).
 * Une adresse retenue sur un AUTRE site, ou une autre page du site sans raison d'alias, reste une vraie exclusion
 * (cause « adresse de référence différente »).
 */
export function aliasTargetOf(s: InspectionSnapshot, domain: string): string | null {
  if (classifyVerdict(s.verdict) !== "excluded" || hasBlockingSignal(s)) return null;
  const reasonAlias = isAliasReason(s.coverageState);
  const google = s.googleCanonical;
  if (google && !sameCanonical(google, s.url)) {
    const path = sitePath(domain, google);
    if (path === null) return null; // autre site : vraie exclusion
    return path === s.path || reasonAlias ? google : null;
  }
  return reasonAlias ? otherHostForm(s.url) : null;
}

function emptyStatus(domain: string, path: string, isHome: boolean): PageIndexationStatus {
  return {
    url: `https://${normalizeHost(domain)}${path}`,
    path,
    isHome,
    state: "unknown",
    lastKnown: null,
    inspectedAt: null,
    ageDays: null,
    verdict: null,
    reason: null,
    lastCrawlAt: null,
    googleCanonical: null,
    userCanonical: null,
    canonicalMismatch: null,
    robotsTxtState: null,
    indexingState: null,
    pageFetchState: null,
    aliasOf: null,
    referenceInspectedAt: null,
  };
}

/** État d'une page à partir de sa dernière inspection (ou de son absence). */
export function pageStatusFromSnapshot(
  domain: string,
  path: string,
  isHome: boolean,
  snapshot: InspectionSnapshot | null,
  now: Date,
  staleAfterDays = INDEXATION_STALE_DAYS,
): PageIndexationStatus {
  const base = emptyStatus(domain, path, isHome);
  if (!snapshot) return base;
  const ageMs = Math.max(0, now.getTime() - Date.parse(snapshot.inspectedAt));
  const lastKnown = classifyVerdict(snapshot.verdict);
  const stale = ageMs > staleAfterDays * DAY_MS;
  return {
    ...base,
    url: snapshot.url,
    state: stale ? "stale" : lastKnown,
    lastKnown,
    inspectedAt: snapshot.inspectedAt,
    ageDays: Math.floor(ageMs / DAY_MS),
    verdict: snapshot.verdict,
    reason: snapshot.coverageState,
    lastCrawlAt: snapshot.lastCrawlTime,
    googleCanonical: snapshot.googleCanonical,
    userCanonical: snapshot.userCanonical,
    canonicalMismatch: snapshot.googleCanonical && snapshot.userCanonical ? !sameCanonical(snapshot.googleCanonical, snapshot.userCanonical) : null,
    robotsTxtState: snapshot.robotsTxtState,
    indexingState: snapshot.indexingState,
    pageFetchState: snapshot.pageFetchState,
  };
}

export interface SummarizeIndexationInput {
  siteId: string;
  domain: string;
  /** Inspections enregistrées, dans n'importe quel ordre (les illisibles et celles d'un autre site sont ignorées). */
  inspections: readonly { result: string | null; finishedAt: Date | string | null }[];
  /** Pages importantes (adresses absolues ou relatives) ; l'accueil est toujours ajouté en tête. */
  importantUrls?: readonly (string | null | undefined)[];
  now: Date;
  staleAfterDays?: number;
}

/** Résume l'état d'indexation d'un site (fonction pure). */
export function summarizeIndexation(input: SummarizeIndexationInput): SiteIndexationStatus {
  const staleAfterDays = input.staleAfterDays ?? INDEXATION_STALE_DAYS;
  // Dernière inspection lisible de chaque chemin (les variantes « www » et « / » final partagent le même chemin : la plus
  // récente gagne) et de chaque adresse exacte (pour retrouver l'inspection d'une adresse de référence).
  const latest = new Map<string, InspectionSnapshot>();
  const latestByAddress = new Map<string, InspectionSnapshot>();
  const newer = (a: InspectionSnapshot, b: InspectionSnapshot | undefined) => !b || Date.parse(a.inspectedAt) > Date.parse(b.inspectedAt);
  for (const row of input.inspections) {
    const snapshot = parseInspection(row, input.domain, input.now);
    if (!snapshot) continue;
    if (newer(snapshot, latest.get(snapshot.path))) latest.set(snapshot.path, snapshot);
    const key = addressKey(snapshot.url);
    if (newer(snapshot, latestByAddress.get(key))) latestByAddress.set(key, snapshot);
  }
  const paths = ["/"];
  for (const raw of input.importantUrls ?? []) {
    const path = raw ? sitePath(input.domain, raw) : null;
    if (path && !paths.includes(path)) paths.push(path);
  }
  const pageStatus = (path: string): PageIndexationStatus => {
    const isHome = path === "/";
    const last = latest.get(path) ?? null;
    const target = last ? aliasTargetOf(last, input.domain) : null;
    if (!last || !target) return pageStatusFromSnapshot(input.domain, path, isHome, last, input.now, staleAfterDays);
    // Adresse inspectée = alias : seul le verdict de l'adresse de référence compte. Une seule bascule : si la référence est
    // elle-même un alias (deux adresses qui se renvoient l'une à l'autre), la page reste « inconnue ».
    const ref = latestByAddress.get(addressKey(target)) ?? null;
    if (ref && !aliasTargetOf(ref, input.domain)) {
      return { ...pageStatusFromSnapshot(input.domain, path, isHome, ref, input.now, staleAfterDays), aliasOf: target, referenceInspectedAt: ref.inspectedAt };
    }
    return {
      ...pageStatusFromSnapshot(input.domain, path, isHome, last, input.now, staleAfterDays),
      state: "unknown",
      lastKnown: "unknown",
      aliasOf: target,
      referenceInspectedAt: ref?.inspectedAt ?? null,
    };
  };
  const pages = paths.map(pageStatus);
  const home = pages[0];
  const excluded = pages.filter((p) => p.state === "excluded");
  return {
    siteId: input.siteId,
    domain: input.domain,
    evaluatedAt: input.now.toISOString(),
    staleAfterDays,
    state: excluded.length > 0 ? "excluded" : home.state,
    home,
    pages,
    excluded,
  };
}

/** Vrai si la page d'accueil est exclue d'après sa dernière inspection, récente ou périmée. */
export function homeKnownExcluded(status: Pick<SiteIndexationStatus, "home">): boolean {
  return status.home.lastKnown === "excluded" && (status.home.state === "excluded" || status.home.state === "stale");
}
