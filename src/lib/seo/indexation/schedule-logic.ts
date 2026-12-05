/**
 * Règles PURES de l'inspection automatique (aucun accès à la base ni au réseau) : bornes, choix des pages à revérifier,
 * date de la prochaine vérification. Utilisables côté navigateur (écran Opérations). La mise en file est dans `schedule.ts`.
 */
import { sitePath, type SiteIndexationStatus } from "./status";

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

/** Une inspection existante, réduite à ce qui sert à la planification. */
export interface InspectionJobRef {
  /** Adresse inspectée (payload.url) ; null si illisible. */
  url: string | null;
  status: string;
  createdAt: Date;
  finishedAt: Date | null;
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

/**
 * Adresses à mettre en file pour un site, dans l'ordre (accueil d'abord), en respectant les bornes. Fonction PURE.
 * `jobs` : inspections du site créées sur les 7 derniers jours, en attente ou en cours, ou échouées depuis moins de 24 h.
 */
export function planInspections(o: {
  status: Pick<SiteIndexationStatus, "domain" | "pages">;
  baseUrl: string;
  jobs: readonly InspectionJobRef[];
  /** Statuts « en attente ou en cours » de la file (COLLECTION_ACTIVE de src/lib/seo/operations/queue.ts). */
  activeStatuses: readonly string[];
  now: Date;
}): string[] {
  const now = o.now.getTime();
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
  const out: string[] = [];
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
    out.push(url);
  }
  return out;
}

/** Date prévue de la prochaine vérification d'une page (ISO) : 7 jours après sa dernière inspection, ou dès que possible. */
export function nextInspectionAt(inspectedAt: string | null, now: Date): string {
  if (!inspectedAt) return now.toISOString();
  const next = Date.parse(inspectedAt) + INSPECTION_REFRESH_DAYS * DAY_MS;
  return new Date(Math.max(next, now.getTime())).toISOString();
}

