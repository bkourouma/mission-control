/**
 * Règles PURES de l'inspection automatique (aucun accès à la base ni au réseau) : bornes, choix des pages à revérifier,
 * date de la prochaine vérification. Utilisables côté navigateur (écran Opérations). La mise en file est dans `schedule.ts`.
 */
import { addressKey, sameCanonical, sitePath, type PageIndexationStatus, type SiteIndexationStatus } from "./status";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Une page est revérifiée quand sa dernière inspection réussie a plus de 7 jours. */
export const INSPECTION_REFRESH_DAYS = 7;
/** Mises en file au plus par site et par passage. */
export const MAX_INSPECTIONS_PER_PASS = 5;
/** Inspections au plus par site sur 7 jours glissants (automatiques et manuelles confondues). */
export const MAX_INSPECTIONS_PER_WEEK = 21;
/** Après un échec définitif, pas de nouvelle tentative pour la même page avant 24 heures. */
export const FAILURE_RETRY_HOURS = 24;
/** Marque des inspections mises en file par ce passage (lisible dans les données brutes). */
export const AUTO_INSPECTION_ORIGIN = "AUTO_WEEKLY";
/** Marque des inspections de l'adresse de référence d'un alias (« www », redirection…), mises en file en priorité. */
export const AUTO_REFERENCE_ORIGIN = "AUTO_REFERENCE";
const AUTO_ORIGINS: ReadonlySet<string> = new Set([AUTO_INSPECTION_ORIGIN, AUTO_REFERENCE_ORIGIN]);
/**
 * Propriété refusée ou panne durable : si les 3 dernières inspections automatiques d'un site ont toutes échoué et que la plus
 * récente date de moins de 24 heures, rien n'est planifié pour ce site (une seule nouvelle tentative par jour ensuite).
 */
export const AUTO_FAILURE_PAUSE_COUNT = 3;

/** Une inspection existante, réduite à ce qui sert à la planification. */
export interface InspectionJobRef {
  /** Adresse inspectée (payload.url) ; null si illisible. */
  url: string | null;
  status: string;
  createdAt: Date;
  finishedAt: Date | null;
  /** Origine (payload.origin) : AUTO_WEEKLY, AUTO_REFERENCE, ou absente pour une inspection manuelle. */
  origin?: string | null;
}

/** Une inspection à mettre en file. */
export interface PlannedInspection {
  url: string;
  origin: typeof AUTO_INSPECTION_ORIGIN | typeof AUTO_REFERENCE_ORIGIN;
}

/** Adresse de base des inspections d'un site, ou null si la propriété Search Console n'est pas utilisable. */
export function inspectionBaseUrl(site: { domain: string; gscProperty: string | null }): string | null {
  const property = site.gscProperty?.trim();
  if (!property) return null;
  const host = site.domain.trim().toLowerCase().replace(/^www\./, "");
  if (!host) return null;
  if (property.startsWith("sc-domain:")) return `https://${site.domain.trim().toLowerCase()}/`;
  try {
    const url = new URL(property);
    // Propriété « préfixe d'URL » : on inspecte sous son origine, seulement si elle est en HTTPS et du même site.
    if (url.protocol !== "https:" || url.hostname.toLowerCase().replace(/^www\./, "") !== host) return null;
    return `${url.origin}/`;
  } catch {
    return null;
  }
}

/** Vrai si les inspections automatiques du site sont en pause après des échecs répétés (voir AUTO_FAILURE_PAUSE_COUNT). */
export function autoInspectionsPaused(jobs: readonly InspectionJobRef[], now: Date): boolean {
  const autos = jobs
    .filter((j) => j.origin && AUTO_ORIGINS.has(j.origin))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, AUTO_FAILURE_PAUSE_COUNT);
  if (autos.length < AUTO_FAILURE_PAUSE_COUNT || autos.some((j) => j.status !== "FAILED")) return false;
  const last = Math.max(...autos.map((j) => (j.finishedAt ?? j.createdAt).getTime()));
  return last >= now.getTime() - FAILURE_RETRY_HOURS * HOUR_MS;
}

/** Vrai si la page attend l'inspection de son adresse de référence (alias pas encore résolu). */
export function awaitingReference(page: Pick<PageIndexationStatus, "aliasOf" | "url">): page is Pick<PageIndexationStatus, "url"> & { aliasOf: string } {
  return page.aliasOf !== null && !sameCanonical(page.url, page.aliasOf);
}

/**
 * Inspections à mettre en file pour un site, dans l'ordre, en respectant les bornes. Fonction PURE.
 *  1. D'abord les adresses de référence des alias pas encore résolus (une seule bascule par page : pas de nouvelle bascule
 *     si cette adresse a été inspectée il y a 7 jours ou moins, ce qui arrête deux adresses qui se renvoient l'une à l'autre) ;
 *  2. puis les pages dont la dernière inspection a plus de 7 jours, l'accueil d'abord.
 * `jobs` : inspections du site créées sur les 7 derniers jours, en attente ou en cours, ou échouées depuis moins de 24 h.
 */
export function planInspections(o: {
  status: Pick<SiteIndexationStatus, "domain" | "pages">;
  baseUrl: string;
  jobs: readonly InspectionJobRef[];
  /** Statuts « en attente ou en cours » de la file (COLLECTION_ACTIVE de src/lib/seo/operations/queue.ts). */
  activeStatuses: readonly string[];
  now: Date;
}): PlannedInspection[] {
  const now = o.now.getTime();
  if (autoInspectionsPaused(o.jobs, o.now)) return [];
  const weekCount = o.jobs.filter((j) => j.createdAt.getTime() >= now - INSPECTION_REFRESH_DAYS * DAY_MS).length;
  const budget = Math.min(MAX_INSPECTIONS_PER_PASS, MAX_INSPECTIONS_PER_WEEK - weekCount);
  if (budget <= 0) return [];
  const pathOf = (url: string | null) => (url ? sitePath(o.status.domain, url) : null);
  const blocked = new Set<string>();
  for (const job of o.jobs) {
    const path = pathOf(job.url);
    if (!path) continue;
    const active = o.activeStatuses.includes(job.status);
    const failedRecently = job.status === "FAILED" && (job.finishedAt ?? job.createdAt).getTime() >= now - FAILURE_RETRY_HOURS * HOUR_MS;
    if (active || failedRecently) blocked.add(path);
  }
  const out: PlannedInspection[] = [];
  const planned = new Set<string>();
  const push = (url: string, origin: PlannedInspection["origin"], paths: readonly string[]) => {
    const key = addressKey(url);
    if (out.length >= budget || planned.has(key)) return false;
    out.push({ url, origin });
    planned.add(key);
    for (const p of paths) blocked.add(p); // une seule inspection par page et par passage
    return true;
  };

  // 1. Adresses de référence des alias.
  for (const page of o.status.pages) {
    if (!awaitingReference(page) || blocked.has(page.path)) continue;
    const refAge = page.referenceInspectedAt ? now - Date.parse(page.referenceInspectedAt) : Infinity;
    if (refAge <= INSPECTION_REFRESH_DAYS * DAY_MS) continue; // déjà basculé récemment : pas de troisième inspection
    const target = page.aliasOf;
    const targetPath = pathOf(target);
    if (!targetPath || blocked.has(targetPath) || !target.trim().toLowerCase().startsWith("https://")) continue;
    push(target, AUTO_REFERENCE_ORIGIN, [page.path, targetPath]);
  }

  // 2. Pages à revérifier.
  for (const page of o.status.pages) {
    if (out.length >= budget) break;
    const due = page.inspectedAt === null || now - Date.parse(page.inspectedAt) > INSPECTION_REFRESH_DAYS * DAY_MS;
    if (!due || blocked.has(page.path)) continue;
    // Page déjà inspectée : même adresse qu'avant (acceptée par la propriété) ; sinon, sous l'adresse de base du site.
    let url: string;
    try {
      url = page.inspectedAt ? page.url : new URL(page.path, o.baseUrl).href;
    } catch {
      continue;
    }
    push(url, AUTO_INSPECTION_ORIGIN, [page.path]);
  }
  return out;
}

/** Date prévue de la prochaine vérification d'une page (ISO) : 7 jours après sa dernière inspection, ou dès que possible. */
export function nextInspectionAt(inspectedAt: string | null, now: Date): string {
  if (!inspectedAt) return now.toISOString();
  const next = Date.parse(inspectedAt) + INSPECTION_REFRESH_DAYS * DAY_MS;
  return new Date(Math.max(next, now.getTime())).toISOString();
}

