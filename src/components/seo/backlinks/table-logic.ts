/**
 * Logique pure des tableaux et panneaux Backlinks (adresses d'API, libellés, messages d'erreur, devis de comparaison).
 * Testée dans table-logic.test.ts. Les textes d'ancre et les adresses sont des DONNÉES non fiables : jamais du HTML.
 */
import { messageNature } from "@/components/seo/writing/message-nature";
import { OUTAGE_TEXT, QUOTA_TEXT, REFUSED_TEXT, SESSION_TEXT, isDeveloperText, logHidden } from "./hidden-message";
import { authorityFromRank } from "@/lib/seo/backlinks/authority";
import type { BacklinksExportType } from "@/lib/seo/backlinks/export";
import {
  BACKLINKS_ERROR_CODES,
  PAGE_SIZE_DEFAULT,
  SUBSCRIPTION_MISSING_MESSAGE,
  type AnchorCategory,
  type BacklinksDiffCounts,
  type DiffDirection,
  type DiffGenre,
  type SortOrder,
  type SurveyQuote,
} from "@/lib/seo/backlinks/types";

export const DASH = "—";

// ─────────────────────────────────────────────────────────────
// Adresses d'API
// ─────────────────────────────────────────────────────────────

export type DomainSort = "rang" | "liens" | "premiere-vue" | "domaine" | "spam";
export type LinkSort = "rang" | "source" | "premiere-vue" | "spam";
export type DofollowFilter = "tous" | "oui" | "non";

const base = (siteId: string) => `/api/seo/${encodeURIComponent(siteId)}/backlinks`;

function qs(params: Record<string, string | number | null | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === "") continue;
    sp.set(k, String(v));
  }
  const text = sp.toString();
  return text ? `?${text}` : "";
}

export interface PagedParams {
  siteId: string;
  snapshotId: string;
  q: string;
  order: SortOrder;
  page: number;
  pageSize?: number;
}

/** `watch: true` ajoute `surveiller=oui` : seulement les lignes dont le score de spam est « à surveiller ». */
export function domainsUrl(p: PagedParams & { sort: DomainSort; watch?: boolean }): string {
  return `${base(p.siteId)}/domaines${qs({ releve: p.snapshotId, q: p.q.trim(), tri: p.sort, ordre: p.order, surveiller: p.watch ? "oui" : null, page: p.page, taille: p.pageSize ?? PAGE_SIZE_DEFAULT })}`;
}

export function linksUrl(p: PagedParams & { sort: LinkSort; dofollow: DofollowFilter; watch?: boolean }): string {
  return `${base(p.siteId)}/liens${qs({ releve: p.snapshotId, q: p.q.trim(), dofollow: p.dofollow, tri: p.sort, ordre: p.order, surveiller: p.watch ? "oui" : null, page: p.page, taille: p.pageSize ?? PAGE_SIZE_DEFAULT })}`;
}

export function diffUrl(p: { siteId: string; genre: DiffGenre; direction: DiffDirection; page: number; pageSize?: number }): string {
  return `${base(p.siteId)}/ecarts${qs({ genre: p.genre, sens: p.direction, page: p.page, taille: p.pageSize ?? PAGE_SIZE_DEFAULT })}`;
}

export const comparisonUrl = (siteId: string): string => `${base(siteId)}/concurrents`;

export const exportUrl = (siteId: string, type: BacklinksExportType): string => `${base(siteId)}/export?type=${encodeURIComponent(type)}`;

export const EXPORT_DEFAULT_LABEL = "Exporter en CSV";

// ─────────────────────────────────────────────────────────────
// Pagination et tri
// ─────────────────────────────────────────────────────────────

export function pageCount(total: number, pageSize: number): number {
  if (!Number.isFinite(total) || total <= 0 || pageSize <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

/** « 26–50 sur 130 » ; vide s'il n'y a rien. */
export function rangeLabel(total: number, page: number, pageSize: number, shown: number): string {
  if (total <= 0 || shown <= 0) return "";
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, start + shown - 1);
  const nf = new Intl.NumberFormat("fr-FR");
  return `${nf.format(start)}–${nf.format(end)} sur ${nf.format(total)}`;
}

/** Tri au clic sur une colonne : même colonne = inverse le sens ; autre colonne = texte croissant, chiffres décroissant. */
export function nextSort<S extends string>(current: { sort: S; order: SortOrder }, clicked: S, textual: readonly S[]): { sort: S; order: SortOrder } {
  if (current.sort === clicked) return { sort: clicked, order: current.order === "asc" ? "desc" : "asc" };
  return { sort: clicked, order: textual.includes(clicked) ? "asc" : "desc" };
}

// ─────────────────────────────────────────────────────────────
// Mise en forme
// ─────────────────────────────────────────────────────────────

/** Rang brut 0-1000 → « 42 » (autorité 0-100) ; inconnu → « — ». */
export function formatAuthority(rank: number | null | undefined): string {
  const a = authorityFromRank(rank);
  return a === null ? DASH : String(a);
}

const DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

/** Date ISO → « 12 oct. 2026 » ; illisible ou absente → « — ». */
export function formatIsoDay(iso: string | null | undefined): string {
  if (!iso) return DASH;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? DASH : DAY.format(d);
}

/**
 * Adresse lisible et courte pour l'affichage : sans protocole ni « www. » ni barre finale, coupée à `max` caractères.
 * Texte seulement : le lien lui-même utilise l'adresse complète (via safeHttpUrl).
 */
export function truncateUrl(url: string | null | undefined, max = 60): string {
  if (!url) return DASH;
  const clean = url
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");
  if (!clean) return DASH;
  return clean.length > max ? `${clean.slice(0, Math.max(1, max - 1))}…` : clean;
}

/** Texte d'ancre à afficher (« (aucune) » si vide ou absent), tronqué à `max` caractères. */
export function anchorText(anchor: string | null | undefined, max = 90): string {
  const t = (anchor ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "(aucune)";
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

let regionNames: Intl.DisplayNames | null | undefined;
/** « CI » → « Côte d'Ivoire » ; code inconnu → le code lui-même ; vide → « — ». */
export function countryName(code: string | null | undefined): string {
  const c = (code ?? "").trim().toUpperCase();
  if (!c) return DASH;
  if (regionNames === undefined) {
    try {
      regionNames = new Intl.DisplayNames(["fr-FR"], { type: "region" });
    } catch {
      regionNames = null;
    }
  }
  try {
    return regionNames?.of(c) ?? c;
  } catch {
    return c;
  }
}

const LINK_TYPE_LABELS: Record<string, string> = {
  anchor: "Lien texte",
  image: "Image",
  meta: "Balise meta",
  canonical: "Balise canonique",
  alternate: "Version alternative",
  redirect: "Redirection",
};
export function linkTypeLabel(type: string): string {
  return LINK_TYPE_LABELS[type.toLowerCase()] ?? type;
}

export const ANCHOR_CATEGORY_HELP: Record<AnchorCategory, string> = {
  brand: "Le texte du lien contient le nom de votre marque ou de votre domaine sans extension.",
  naked: "Le texte du lien est une adresse web (par exemple exemple.com).",
  generic: "Un texte vague comme « cliquez ici » ou « en savoir plus ».",
  keyword: "Le texte du lien reprend un de vos mots-clés suivis.",
  other: "Tout texte qui ne correspond à aucune des autres catégories.",
};

/** Largeur d'une barre en % (0-100), bornée ; valeur inconnue → 0. */
export function barWidth(percent: number | null | undefined): number {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, percent));
}

export function formatPercentValue(percent: number | null | undefined): string {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return DASH;
  return `${new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 }).format(percent)} %`;
}

/** Écart signé avec le site : « +12 », « −5 », « 0 » ; inconnu → « — ». */
export function formatGap(gap: number | null | undefined): string {
  if (typeof gap !== "number" || !Number.isFinite(gap)) return DASH;
  const rounded = Math.round(gap);
  if (rounded === 0) return "0";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}`;
}

// ─────────────────────────────────────────────────────────────
// Écarts (nouveaux / perdus)
// ─────────────────────────────────────────────────────────────

export const DIFF_TABS: ReadonlyArray<{
  genre: DiffGenre;
  direction: DiffDirection;
  label: string;
  field: "newLinks" | "lostLinks" | "newDomains" | "lostDomains";
}> = [
  { genre: "liens", direction: "nouveaux", label: "Nouveaux liens", field: "newLinks" },
  { genre: "liens", direction: "perdus", label: "Liens perdus", field: "lostLinks" },
  { genre: "domaines", direction: "nouveaux", label: "Nouveaux domaines", field: "newDomains" },
  { genre: "domaines", direction: "perdus", label: "Domaines perdus", field: "lostDomains" },
];

export function diffCount(diff: BacklinksDiffCounts, tab: (typeof DIFF_TABS)[number]): number {
  return diff[tab.field];
}

export const DIFF_APPROXIMATE_WARNING = "Comparaison approximative : seuls les liens les mieux classés sont conservés dans chaque relevé.";
export const DIFF_NEEDS_TWO_MESSAGE = "Il faut au moins deux relevés pour voir les nouveaux liens et les liens perdus.";

// ─────────────────────────────────────────────────────────────
// Erreurs d'API
// ─────────────────────────────────────────────────────────────

export class BacklinksApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "BacklinksApiError";
  }
}

/** Message affiché pour une erreur d'API (le message du serveur, rédigé en français, l'emporte sauf cas connus). */
export function apiErrorMessage(error: unknown): string {
  if (error instanceof BacklinksApiError) {
    if (error.code === BACKLINKS_ERROR_CODES.subscriptionMissing) return SUBSCRIPTION_MISSING_MESSAGE;
    if (error.code === BACKLINKS_ERROR_CODES.costChanged) {
      return "Le prix a changé depuis le devis que vous avez vu. Relisez le devis mis à jour, puis relancez la comparaison.";
    }
    const nature = messageNature(error.message);
    if (error.code === "not_configured" || (error.code !== "auth" && nature === "config")) {
      logHidden("backlinks", error.message);
      return "Le service de mesure DataForSEO n'est pas connecté. Demandez à la personne qui administre l'application.";
    }
    // Identifiants refusés par DataForSEO : le serveur répond 502 avec le code « auth ». Réessayer ne servirait à rien.
    if (error.code === "auth" || nature === "refused") {
      logHidden("backlinks", error.message);
      return REFUSED_TEXT;
    }
    if (error.message && !isDeveloperText(error.message)) return error.message;
    logHidden("backlinks", error.message);
    if (error.status === 402) return "Le plafond mensuel de dépenses est atteint : aucune nouvelle comparaison payante n'est possible ce mois-ci.";
    if (error.status === 503) return OUTAGE_TEXT;
    if (error.status === 401 || error.status === 403) return SESSION_TEXT;
    if (error.status === 429) return QUOTA_TEXT;
    if (error.status === 409) return "Cette action n'est pas possible dans l'état actuel du site.";
    return "Une erreur est survenue côté serveur. Réessayez dans un instant.";
  }
  return "Impossible de joindre le serveur. Vérifiez votre connexion, puis réessayez.";
}

/** Appel JSON qui conserve le code d'erreur applicatif. */
export async function fetchJson<T>(url: string, init: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const res = await fetch(url, {
    method: init.method ?? "GET",
    cache: "no-store",
    signal: init.signal,
    headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (!res.ok) {
    let message = `Erreur ${res.status}`;
    let code: string | undefined;
    try {
      const data = (await res.json()) as { error?: string; code?: string };
      if (typeof data.error === "string" && data.error) message = data.error;
      if (typeof data.code === "string") code = data.code;
    } catch {
      /* réponse non JSON */
    }
    throw new BacklinksApiError(res.status, message, code);
  }
  return (await res.json()) as T;
}

// ─────────────────────────────────────────────────────────────
// Devis de la comparaison
// ─────────────────────────────────────────────────────────────

/** Coût plein (actualisation, cache ignoré) : somme des estimations de toutes les lignes. */
export function refreshCostUsd(quote: SurveyQuote): number {
  return Math.round(quote.lines.reduce((sum, l) => sum + (Number.isFinite(l.estimateUsd) ? l.estimateUsd : 0), 0) * 10000) / 10000;
}

export interface LaunchOffer {
  /** null = rien à proposer. */
  kind: "compare" | "refresh" | null;
  /** Montant à confirmer, en dollars (valeur de maxCostUsd). */
  costUsd: number;
  actualiser: boolean;
  /** false = bouton grisé (plafond dépassé). */
  enabled: boolean;
}

export function launchOffer(status: "ready" | "needs_call" | "cap_reached" | "not_configured", quote: SurveyQuote): LaunchOffer {
  if (status === "needs_call") return { kind: "compare", costUsd: quote.payableUsd, actualiser: false, enabled: !quote.exceedsCap };
  if (status === "ready") {
    const cost = refreshCostUsd(quote);
    return { kind: "refresh", costUsd: cost, actualiser: true, enabled: cost <= quote.remainingUsd };
  }
  return { kind: null, costUsd: 0, actualiser: false, enabled: false };
}

/**
 * La colonne, le tri et le filtre « score de spam » ne sont montrés que si le relevé a au moins un score.
 * Réponse pas encore reçue ou ancienne (champ absent) : on les montre, jamais de masquage sans preuve.
 */
export function spamAvailableOf(data: { spamAvailable?: boolean } | null | undefined): boolean {
  return data?.spamAvailable !== false;
}

/**
 * Dernière valeur connue de « score de spam disponible » : pendant un rechargement (`data` nul) on garde la précédente.
 * Au tout premier chargement on ne sait pas encore : la valeur initiale à fournir est `false` (colonne et filtre masqués).
 * Une réponse reçue sans le champ garde le comportement de `spamAvailableOf` (disponible).
 */
export function nextSpamAvailable(previous: boolean, data: { spamAvailable?: boolean } | null | undefined): boolean {
  return data ? spamAvailableOf(data) : previous;
}
