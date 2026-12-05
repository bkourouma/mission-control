/**
 * Service de l'écran « Vitesse réelle » (routes /api/seo/[siteId]/vitesse-reelle, session requise) : site, clé publique, synthèse.
 *
 * Hypothèse métier H3 : la mesure est DÉSACTIVÉE tant qu'aucune clé n'existe pour le site (Site.webVitalsKey = null) ;
 * le point d'entrée public refuse alors tout envoi pour ce site.
 * Clé : 24 octets aléatoires cryptographiques en base64 URL-sûre (32 caractères), unique en base (index unique ; collision
 * astronomiquement improbable, mais gérée par nouvel essai). Elle figure dans le HTML du site : ce n'est pas un secret, elle ne
 * permet que d'envoyer des mesures, bornées et plafonnées (voir rate-limit.ts et store.ts).
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { apiHandler, HttpError, notFound } from "@/lib/http";
import type { WebVitalsKeyStateDto, WebVitalsOverviewDto, WebVitalsPeriod } from "./api-types";
import { WEB_VITALS_MAX_PATHS_PER_DAY } from "./api-types";
import { isWebVitalsKeyFormat } from "./payload";
import { forgetKey, MAX_BEACONS_PER_MINUTE } from "./rate-limit";
import { buildVitalsSnippet, vitalsScriptUrl } from "./snippet";
import { readVitalsSummary } from "./store";

/** Erreur HTTP portant un code lisible par l'écran (`site_archived`, `key_exists`). */
export class WebVitalsHttpError extends HttpError {
  constructor(
    status: number,
    message: string,
    public readonly code: string,
  ) {
    super(status, message);
    this.name = "WebVitalsHttpError";
  }
}

const NO_STORE = { "Cache-Control": "no-store" } as const;
export const jsonNoStore = (data: unknown, status = 200): Response => Response.json(data, { status, headers: NO_STORE });

/** Comme apiHandler ; une WebVitalsHttpError garde son code : `{ error, code }`. */
export function webVitalsHandler<Args extends unknown[]>(fn: (...args: Args) => Promise<Response>) {
  return apiHandler(async (...args: Args): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof WebVitalsHttpError) return jsonNoStore({ error: err.message, code: err.code }, err.status);
      throw err;
    }
  });
}

export interface WebVitalsSite {
  id: string;
  name: string;
  domain: string;
  archivedAt: Date | null;
  webVitalsKey: string | null;
}

/** Site du chemin d'URL : 404 s'il n'existe pas ; 409 `site_archived` pour une écriture sur un site archivé. */
export async function loadWebVitalsSite(siteId: string, opts: { write?: boolean } = {}): Promise<WebVitalsSite> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, archivedAt: true, webVitalsKey: true } });
  if (!site) throw notFound("Site");
  if (opts.write && site.archivedAt) {
    throw new WebVitalsHttpError(409, "Ce site est archivé : désarchivez-le pour gérer la mesure de la vitesse réelle.", "site_archived");
  }
  return site;
}

/** Nouvelle clé : 24 octets aléatoires → 32 caractères [A-Za-z0-9_-]. */
export function generateWebVitalsKey(): string {
  const key = randomBytes(24).toString("base64url");
  if (!isWebVitalsKeyFormat(key)) throw new Error("Clé de mesure générée au mauvais format."); // garde : ne doit jamais arriver
  return key;
}

/** État de la clé pour l'écran (balise avec échantillonnage 1). */
export function keyStateDto(key: string | null, appUrl: string = getEnv().APP_URL): WebVitalsKeyStateDto {
  const scriptUrl = vitalsScriptUrl(appUrl);
  return { enabled: !!key, key, scriptUrl, snippet: key ? buildVitalsSnippet({ scriptUrl, key }) : null };
}

const isUniqueViolation = (err: unknown): boolean => (err as { code?: string } | null)?.code === "P2002";
const MAX_KEY_ATTEMPTS = 5;

/**
 * Crée (action « create », refusée par 409 `key_exists` si une clé existe déjà : on ne casse pas par erreur une balise
 * installée) ou régénère (« regenerate » : l'ancienne clé cesse aussitôt de fonctionner) la clé du site.
 */
export async function setWebVitalsKey(siteId: string, action: "create" | "regenerate"): Promise<{ state: WebVitalsKeyStateDto; created: boolean }> {
  const site = await loadWebVitalsSite(siteId, { write: true });
  for (let attempt = 0; attempt < MAX_KEY_ATTEMPTS; attempt++) {
    const key = generateWebVitalsKey();
    try {
      if (action === "create") {
        // Conditionnelle : deux créations simultanées ne peuvent pas s'écraser l'une l'autre.
        const done = await prisma.site.updateMany({ where: { id: site.id, webVitalsKey: null, archivedAt: null }, data: { webVitalsKey: key } });
        if (done.count === 0) {
          const current = await loadWebVitalsSite(siteId, { write: true });
          if (current.webVitalsKey) {
            throw new WebVitalsHttpError(409, "Une clé existe déjà pour ce site : régénérez-la si vous voulez la remplacer.", "key_exists");
          }
          continue;
        }
      } else {
        await prisma.site.update({ where: { id: site.id }, data: { webVitalsKey: key } });
      }
      forgetKey(site.webVitalsKey);
      forgetKey(key);
      return { state: keyStateDto(key), created: !site.webVitalsKey };
    } catch (err) {
      if (isUniqueViolation(err)) continue;
      throw err;
    }
  }
  throw new HttpError(503, "Impossible de créer une clé unique pour le moment : réessayez.");
}

/** Révoque la clé : la mesure est désactivée, tout envoi avec l'ancienne clé est refusé aussitôt (les mesures déjà reçues restent). */
export async function revokeWebVitalsKey(siteId: string): Promise<WebVitalsKeyStateDto> {
  const site = await loadWebVitalsSite(siteId, { write: true });
  await prisma.site.update({ where: { id: site.id }, data: { webVitalsKey: null } });
  forgetKey(site.webVitalsKey);
  return keyStateDto(null);
}

/** Tout ce que lit l'écran : site, état de la clé, synthèse de la période, limites. Lecture seule (site archivé compris). */
export async function getWebVitalsOverview(siteId: string, periodDays: WebVitalsPeriod, now: Date = new Date()): Promise<WebVitalsOverviewDto> {
  const site = await loadWebVitalsSite(siteId);
  return {
    site: { id: site.id, name: site.name, domain: site.domain, archived: !!site.archivedAt },
    key: keyStateDto(site.webVitalsKey),
    summary: await readVitalsSummary(site.id, periodDays, now),
    limits: { maxPathsPerDay: WEB_VITALS_MAX_PATHS_PER_DAY, maxBeaconsPerMinute: MAX_BEACONS_PER_MINUTE },
  };
}
