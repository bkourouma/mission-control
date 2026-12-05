/**
 * Inspection automatique de l'accueil et des pages importantes (worker, toutes les heures).
 *
 * Met en file des inspections Search Console (type URL_INSPECTION, file et exécution existantes :
 * src/lib/seo/operations/queue.ts, collectes.ts, collectes-indexation.ts) pour chaque site actif relié à Search Console,
 * quand la dernière inspection réussie d'une page date de plus de 7 jours : l'accueil d'abord, puis les pages importantes
 * (`getSiteIndexationStatus(...).pages`). Ce module n'appelle jamais Google lui-même : il ne fait que mettre en file.
 *
 * Coût et quota : l'API d'inspection d'URL de Search Console est gratuite ; son quota est de 2 000 inspections par jour
 * et par propriété (et 600 par minute). Les bornes ci-dessous en restent très loin : au plus 5 mises en file par site et
 * par passage, et surtout au plus 21 par site sur 7 jours glissants (3 par jour en moyenne), soit environ 0,15 % du quota
 * quotidien. Même avec le plafond manuel de l'écran Opérations (50 par jour et par site), on reste sous 3 % du quota.
 *
 * Unicité : la file n'accepte qu'UNE inspection en attente ou en cours par site (clé `activeKey` = site + type). C'est ce
 * contrôle existant qui empêche deux tâches pour la même page ; en pratique, une seule inspection est donc mise en file
 * par site et par passage, les suivantes au passage d'après (20 pages importantes au plus : moins d'une journée).
 *
 * Alias : quand Google répond que l'adresse inspectée n'est qu'une variante (« www », redirection…), l'adresse de
 * référence est inspectée en priorité au passage suivant (origine AUTO_REFERENCE), une seule fois par page.
 * Propriété refusée : après 3 échecs automatiques de suite (le dernier il y a moins de 24 h), le site est mis en pause.
 */
import { prisma } from "@/lib/db";
import { sharedGscClient } from "@/lib/gsc";
import { HttpError } from "@/lib/http";
import { collectionSiteUrl } from "@/lib/seo/operations/collectes-indexation";
import { COLLECTION_ACTIVE, enqueueCollection } from "@/lib/seo/operations/queue";
import { getSiteIndexationStatus } from "./read";
import {
  FAILURE_RETRY_HOURS,
  INSPECTION_REFRESH_DAYS,
  inspectionBaseUrl,
  planInspections,
} from "./schedule-logic";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function payloadField(payload: string, field: "url" | "origin"): string | null {
  try {
    const value: unknown = JSON.parse(payload);
    if (!value || typeof value !== "object") return null;
    const v = (value as Record<string, unknown>)[field];
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}
const payloadUrl = (payload: string) => payloadField(payload, "url");

export interface InspectionScheduleDeps {
  now?: Date;
  /** Search Console configurée côté serveur (défaut : identifiants présents). */
  gscConfigured?: () => boolean;
}

/**
 * Passage du worker : met en file les inspections dues. Renvoie le nombre d'inspections mises en file. Un site sans
 * propriété utilisable, ou archivé, est ignoré sans erreur ni journal.
 */
export async function scheduleIndexationInspections(deps: InspectionScheduleDeps = {}): Promise<number> {
  const now = deps.now ?? new Date();
  const configured = deps.gscConfigured ?? (() => sharedGscClient() !== null);
  if (!configured()) return 0;
  const sites = await prisma.site.findMany({
    where: { archivedAt: null, gscProperty: { not: null } },
    select: { id: true, domain: true, gscProperty: true },
    orderBy: { createdAt: "asc" },
  });
  let enqueued = 0;
  for (const site of sites) {
    const baseUrl = inspectionBaseUrl(site);
    if (!baseUrl) continue;
    try {
      const [status, rows] = await Promise.all([
        getSiteIndexationStatus(site.id, { now }),
        prisma.seoCollectionJob.findMany({
          where: {
            siteId: site.id,
            kind: "URL_INSPECTION",
            OR: [
              { createdAt: { gte: new Date(now.getTime() - INSPECTION_REFRESH_DAYS * DAY_MS) } },
              { status: { in: COLLECTION_ACTIVE } },
              { status: "FAILED", finishedAt: { gte: new Date(now.getTime() - FAILURE_RETRY_HOURS * HOUR_MS) } },
            ],
          },
          select: { payload: true, status: true, createdAt: true, finishedAt: true },
          orderBy: { createdAt: "desc" },
          take: 500,
        }),
      ]);
      const jobs = rows.map((r) => ({
        url: payloadUrl(r.payload),
        origin: payloadField(r.payload, "origin"),
        status: r.status,
        createdAt: r.createdAt,
        finishedAt: r.finishedAt,
      }));
      for (const { url: raw, origin } of planInspections({ status, baseUrl, jobs, activeStatuses: COLLECTION_ACTIVE, now })) {
        let url: string;
        try {
          url = collectionSiteUrl(site.domain, raw).href;
        } catch {
          continue; // adresse hors du site ou non HTTPS : jamais envoyée à Google
        }
        try {
          const job = await enqueueCollection({ siteId: site.id, kind: "URL_INSPECTION", payload: { url, origin } }, prisma, now);
          if (payloadUrl(job.payload) !== url) break; // tâche déjà présente pour une autre adresse
          enqueued++;
        } catch (e) {
          // Une autre inspection du site est déjà en file (unicité de la file) : les suivantes attendent le prochain passage.
          if (e instanceof HttpError && e.status === 409) break;
          throw e;
        }
      }
    } catch (e) {
      // Un site en échec n'arrête pas les autres ; le message brut n'est jamais journalisé (il pourrait contenir une adresse).
      console.error(`[inspections SEO] site ${site.id} : ${e instanceof Error ? e.name : "erreur"}`);
    }
  }
  return enqueued;
}
