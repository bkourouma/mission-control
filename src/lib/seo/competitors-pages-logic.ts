/**
 * Veille gratuite des pages des concurrents : logique PURE (testée dans competitors-pages-logic.test.ts), sans réseau ni base.
 *
 * Principe : on lit le plan du site (sitemap) public d'un concurrent une fois par semaine et on compare avec les pages déjà
 * connues. La PREMIÈRE lecture d'un concurrent sert d'état de référence : tout est enregistré, rien n'est une « nouveauté ».
 * Une page est « nouvelle » si elle est apparue après cette lecture de référence ET dans les 30 derniers jours.
 */

// ───────────── Constantes documentées ─────────────

/** Fenêtre des « nouvelles pages », en jours. */
export const NEW_PAGES_WINDOW_DAYS = 30;
/** Nouvelles pages renvoyées au plus par concurrent (les plus récentes d'abord). */
export const MAX_NEW_PAGES_PER_COMPETITOR = 200;
/** Un concurrent est recontrôlé par le worker quand son dernier contrôle a plus de 7 jours. */
export const RECHECK_AFTER_DAYS = 7;
/**
 * Anti-abus du bouton « Vérifier maintenant » : pas de nouveau contrôle d'un même concurrent avant 10 minutes (on lit le site
 * d'un tiers : on reste poli).
 */
export const MANUAL_CHECK_COOLDOWN_MINUTES = 10;

/** Bornes STRICTES de lecture d'un concurrent (voir competitors-pages.ts). */
export const SITEMAP_LIMITS = {
  /** Fichiers sitemap (index et enfants, candidats essayés compris) lus au plus par contrôle. */
  maxSitemapFiles: 10,
  /** Profondeur maximale : le sitemap de départ est à 0, un index peut renvoyer vers des fichiers à 1, puis 2. */
  maxDepth: 2,
  /** Adresses retenues au plus par contrôle (le reste est ignoré, le contrôle est marqué « tronqué »). */
  maxUrls: 5000,
  /** Octets lus au plus par fichier, avant ET après décompression gzip. */
  maxFileBytes: 5 * 1024 * 1024,
  /** Délai par requête, en ms. */
  requestTimeoutMs: 10_000,
  /** Pause minimale entre deux requêtes vers le même concurrent, en ms. */
  pauseBetweenRequestsMs: 1000,
  /** Pause entre deux concurrents lors du contrôle hebdomadaire, en ms (cadence lente). */
  pauseBetweenCompetitorsMs: 5000,
} as const;

// ───────────── Types partagés (serveur et écran) ─────────────

/** Valeurs fermées de `SiteCompetitor.sitemapStatus` (contrat de données). */
export type SitemapStatus = "ok" | "not_found" | "error";
export const SITEMAP_STATUSES: readonly SitemapStatus[] = ["ok", "not_found", "error"];

export function isSitemapStatus(value: unknown): value is SitemapStatus {
  return typeof value === "string" && (SITEMAP_STATUSES as readonly string[]).includes(value);
}

export interface CompetitorNewPage {
  url: string;
  title: string;
  /** ISO 8601. */
  firstSeenAt: string;
}

export interface CompetitorPagesCard {
  competitorId: string;
  domain: string;
  name: string | null;
  /** null = jamais contrôlé (ou valeur inconnue en base). */
  status: SitemapStatus | null;
  /** Phrase lisible du statut (voir `statusMessage`). */
  statusMessage: string;
  /** ISO 8601 ; null = jamais contrôlé. */
  checkedAt: string | null;
  /** Pages connues au total (null si aucune lecture réussie). */
  totalPages: number | null;
  /** Date de la lecture de référence (première lecture réussie), ISO ; null si aucune. */
  baselineAt: string | null;
  /** Vrai tant que seule la lecture de référence existe : aucune nouveauté possible pour l'instant. */
  referenceOnly: boolean;
  /** Nouvelles pages de la fenêtre, de la plus récente à la plus ancienne (bornées). */
  newPages: CompetitorNewPage[];
  /** Nombre réel de nouvelles pages dans la fenêtre (peut dépasser `newPages.length`). */
  newPagesCount: number;
}

export interface CompetitorPagesReport {
  siteId: string;
  siteArchived: boolean;
  days: number;
  competitors: CompetitorPagesCard[];
}

/** Résultat d'un contrôle de sitemap. */
export interface SitemapCheckResult {
  competitorId: string;
  domain: string;
  status: SitemapStatus;
  /** Motif court en français quand le statut est `error` ou `not_found` ; sans secret ni adresse interne. */
  reason: string | null;
  /** Adresses lues (après filtrage et dédoublonnage). */
  urlsRead: number;
  /** Pages nouvelles enregistrées par ce contrôle (0 pour la lecture de référence). */
  newPages: number;
  /** Vrai si ce contrôle a fixé l'état de référence. */
  baseline: boolean;
  /** Vrai si une borne a coupé la lecture (5 000 adresses, 10 fichiers, 5 Mo, profondeur). */
  truncated: boolean;
  checkedAt: string;
}

/** Bilan du contrôle hebdomadaire. */
export interface WeeklyPagesSummary {
  checked: number;
  ok: number;
  notFound: number;
  errors: number;
  newPages: number;
}

// ───────────── Refus d'un contrôle manuel ─────────────

export type PagesRefusalCode = "not_found" | "site_archived" | "too_soon" | "already_running";

/** Refus métier d'un contrôle à la demande ; la route le traduit en réponse HTTP. */
export class PagesCheckRefusal extends Error {
  constructor(
    public readonly code: PagesRefusalCode,
    message: string,
    /** Secondes à attendre avant un nouvel essai (`too_soon`). */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "PagesCheckRefusal";
  }
}

/** Millisecondes restantes avant de pouvoir recontrôler (0 = autorisé). Dernier contrôle inconnu ou dans le futur = autorisé. */
export function cooldownRemainingMs(checkedAt: Date | null, now: Date, cooldownMinutes = MANUAL_CHECK_COOLDOWN_MINUTES): number {
  if (!checkedAt) return 0;
  const elapsed = now.getTime() - checkedAt.getTime();
  if (elapsed < 0) return 0;
  return Math.max(0, cooldownMinutes * 60_000 - elapsed);
}

/** Le contrôle hebdomadaire doit-il lire ce concurrent ? Jamais contrôlé, ou dernier contrôle de plus de 7 jours. */
export function isDueForWeeklyCheck(checkedAt: Date | null, now: Date): boolean {
  if (!checkedAt) return true;
  return now.getTime() - checkedAt.getTime() > RECHECK_AFTER_DAYS * 86_400_000;
}

// ───────────── Normalisation d'URL ─────────────

const MAX_URL_LENGTH = 2000;

/** Hôte comparable : minuscules, sans point final ni « www. ». */
function bareHost(host: string): string {
  return host.toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
}

/**
 * Adresse de page normalisée : absolue (par rapport à `base`), http(s) seulement, sans fragment, sans identifiants, hôte en
 * minuscules. Seules les adresses de l'hôte du concurrent (`domain`), avec ou sans « www. », sont gardées : une adresse d'un
 * autre site, ou d'un autre sous-domaine, donne null. Les paramètres sont conservés (ils font partie de l'adresse).
 */
export function normalizeCompetitorUrl(raw: string, domain: string, base?: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  if (bareHost(u.hostname) !== bareHost(domain)) return null;
  u.hash = "";
  const out = u.href.replace(/\?$/, "");
  return out.length > MAX_URL_LENGTH ? null : out;
}

// ───────────── Différence de sitemap ─────────────

export interface SitemapDiff {
  /** Pages absentes de `known` (à créer). */
  added: string[];
  /** Pages déjà connues et toujours présentes (leur `lastSeenAt` est mis à jour). */
  stillPresent: string[];
  /** Pages réellement nouvelles : vide pour la lecture de référence. */
  newPages: string[];
}

/**
 * Compare la lecture courante aux pages connues. `isBaseline` = aucune page connue pour ce domaine : on enregistre tout
 * (`added`), mais rien n'est une nouveauté (`newPages` vide). Les doublons de `current` sont ignorés ; l'ordre est conservé.
 */
export function diffSitemap(input: { known: ReadonlySet<string>; current: readonly string[]; isBaseline: boolean }): SitemapDiff {
  const seen = new Set<string>();
  const added: string[] = [];
  const stillPresent: string[] = [];
  for (const url of input.current) {
    if (seen.has(url)) continue;
    seen.add(url);
    if (input.known.has(url)) stillPresent.push(url);
    else added.push(url);
  }
  return { added, stillPresent, newPages: input.isBaseline ? [] : added };
}

// ───────────── Nouvelles pages (fenêtre de 30 jours) ─────────────

/** Borne basse de la fenêtre : `now` moins `days` jours. */
export function windowStart(now: Date, days = NEW_PAGES_WINDOW_DAYS): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

/**
 * Une page est « nouvelle » si sa première apparition est dans les `days` derniers jours ET strictement postérieure à la
 * lecture de référence du domaine (`baselineAt` = plus petit `firstSeenAt` du domaine ; toutes les pages de la lecture de
 * référence partagent le même horodatage). Sans référence connue, rien n'est nouveau.
 */
export function isNewPage(firstSeenAt: Date, baselineAt: Date | null, now: Date, days = NEW_PAGES_WINDOW_DAYS): boolean {
  if (!baselineAt) return false;
  return firstSeenAt.getTime() > baselineAt.getTime() && firstSeenAt.getTime() >= windowStart(now, days).getTime();
}

/** Lecture de référence : plus petit `firstSeenAt` des pages d'un domaine ; null s'il n'y en a aucune. */
export function baselineOf(firstSeenDates: readonly Date[]): Date | null {
  let min: number | null = null;
  for (const d of firstSeenDates) {
    const t = d.getTime();
    if (Number.isFinite(t) && (min === null || t < min)) min = t;
  }
  return min === null ? null : new Date(min);
}

/** Vrai tant que le dernier contrôle EST la lecture de référence (aucun contrôle depuis). */
export function isReferenceOnly(baselineAt: Date | null, checkedAt: Date | null): boolean {
  if (!baselineAt) return false;
  return !checkedAt || checkedAt.getTime() <= baselineAt.getTime();
}

// ───────────── Titre déduit du chemin ─────────────

/**
 * Titre lisible déduit de l'adresse : dernier segment non vide du chemin, décodé, extension retirée, tirets et soulignés en
 * espaces, première lettre en majuscule. La racine donne « Page d'accueil ». Adresse illisible : l'adresse telle quelle.
 */
export function titleFromUrl(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const segments = u.pathname.split("/").filter((s) => s !== "");
  const last = segments[segments.length - 1];
  if (!last) return "Page d'accueil";
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // Pourcentage mal formé : on garde le segment brut.
  }
  const text = decoded
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "Page d'accueil";
  return text.charAt(0).toLocaleUpperCase("fr-FR") + text.slice(1);
}

/** Titre affiché : celui lu s'il existe, sinon celui déduit de l'adresse. */
export function displayTitle(url: string, title: string | null | undefined): string {
  const t = typeof title === "string" ? title.trim() : "";
  return t || titleFromUrl(url);
}

// ───────────── Libellés de statut ─────────────

export const NEVER_CHECKED_MESSAGE = "Pas encore vérifié";
export const NOT_FOUND_MESSAGE = "Aucun sitemap trouvé : ni dans robots.txt, ni à /sitemap.xml. La veille ne peut pas fonctionner pour ce concurrent.";

/**
 * Phrase lisible du statut d'un concurrent. `reason` (motif de l'échec) n'est connu qu'au moment d'un contrôle : il n'est pas
 * stocké (le contrat ne garde que le statut), donc l'écran de liste affiche la phrase sans motif.
 *
 * Choix métier : un sitemap interdit par le robots.txt du concurrent est rangé sous `error` (et non `not_found`) : il existe, on
 * a choisi de ne pas le lire, et le contrôle sera retenté la semaine suivante au cas où la règle change.
 */
export function statusMessage(status: SitemapStatus | null, reason?: string | null): string {
  if (status === null) return NEVER_CHECKED_MESSAGE;
  if (status === "ok") return "Plan du site (sitemap) lu normalement.";
  if (status === "not_found") return NOT_FOUND_MESSAGE;
  const motif = reason && reason.trim() ? ` (${reason.trim().replace(/[.\s]+$/, "")})` : "";
  return `Le sitemap n'a pas pu être lu${motif} : nouvel essai au prochain contrôle.`;
}

/** Texte de la lecture de référence, avec la date déjà formatée. */
export function referenceMessage(formattedDate: string): string {
  return `État de référence enregistré le ${formattedDate} : les nouvelles pages apparaîtront aux prochains contrôles.`;
}

/** Résumé d'un contrôle, annoncé après « Vérifier maintenant ». */
export function checkResultMessage(result: Pick<SitemapCheckResult, "domain" | "status" | "reason" | "urlsRead" | "newPages" | "baseline">): string {
  const who = result.domain;
  if (result.status === "ok") {
    const pages = `${result.urlsRead} page${result.urlsRead > 1 ? "s" : ""} lue${result.urlsRead > 1 ? "s" : ""}`;
    if (result.baseline) return `${who} : état de référence enregistré (${pages}). Les nouvelles pages apparaîtront aux prochains contrôles.`;
    if (result.newPages === 0) return `${who} : aucune nouvelle page depuis le dernier contrôle (${pages}).`;
    return `${who} : ${result.newPages} nouvelle${result.newPages > 1 ? "s" : ""} page${result.newPages > 1 ? "s" : ""} détectée${result.newPages > 1 ? "s" : ""} (${pages}).`;
  }
  return `${who} : ${statusMessage(result.status, result.reason)}`;
}
