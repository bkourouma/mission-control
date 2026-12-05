/**
 * Synchronisation des visites venues des assistants d'IA, depuis les référents d'Umami (lecture seule, aucun coût).
 * Un appel Umami « metrics type=referrer » par jour UTC ; les visites sont additionnées par assistant puis ÉCRASENT la valeur
 * stockée (relecture idempotente). Un assistant qui a disparu d'un jour relu est remis à 0 (la ligne est gardée, pas supprimée).
 * Ne lève jamais : Umami absent, site non relié ou panne donnent un statut explicite.
 */
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { sharedClient, type UmamiClient } from "@/lib/umami";
import { aggregateReferrers, AI_REFERRAL_SOURCES } from "./classify";
import type { AiReferralLink, AiReferralSyncSummary } from "./types";

const DAY_MS = 86_400_000;
export const DEFAULT_SYNC_DAYS = 3;
export const FIRST_SYNC_DAYS = 30;
export const MAX_SYNC_DAYS = 90;
/** Nombre maximal de référents lus par jour : large, pour que les assistants ne soient pas coupés derrière de gros référents. */
export const REFERRER_LIMIT = 500;

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const GENERIC_ERROR = "Umami n'a pas pu être lu pour le moment. Réessayez dans un instant.";

export interface SyncOptions {
  days?: number;
  now?: Date;
  client?: UmamiClient | null;
}

function summary(siteId: string, status: AiReferralSyncSummary["status"], extra: Partial<AiReferralSyncSummary> = {}): AiReferralSyncSummary {
  return { siteId, status, daysSynced: 0, daysRequested: 0, visits: 0, ...extra };
}

/** État de liaison d'un site : Umami configuré sur le serveur ? site relié ? */
export function linkOf(umamiWebsiteId: string | null | undefined, client: UmamiClient | null): AiReferralLink {
  if (!client) return "not_configured";
  return umamiWebsiteId?.trim() ? "linked" : "not_linked";
}

export async function syncAiReferrals(siteId: string, opts: SyncOptions = {}): Promise<AiReferralSyncSummary> {
  try {
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true, umamiWebsiteId: true, archivedAt: true } });
    if (!site) return summary(siteId, "not_found", { error: "Site introuvable." });
    if (site.archivedAt) return summary(siteId, "archived", { error: "Ce site est archivé." });
    const client = opts.client === undefined ? sharedClient() : opts.client;
    const link = linkOf(site.umamiWebsiteId, client);
    if (link === "not_configured") return summary(siteId, "not_configured", { error: "Umami n'est pas configuré sur le serveur." });
    if (link === "not_linked" || !client) return summary(siteId, "not_linked", { error: "Ce site n'est pas relié à Umami." });
    const websiteId = site.umamiWebsiteId!.trim();

    const now = opts.now ?? new Date();
    const hasRows = (await prisma.seoAiReferralDay.findFirst({ where: { siteId }, select: { id: true } })) !== null;
    const requested = opts.days ?? (hasRows ? DEFAULT_SYNC_DAYS : FIRST_SYNC_DAYS);
    const days = Math.min(MAX_SYNC_DAYS, Math.max(1, Math.floor(Number.isFinite(requested) ? requested : DEFAULT_SYNC_DAYS)));
    const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());

    const result = summary(siteId, "ok", { daysRequested: days });
    // Du plus ancien au plus récent : en cas de panne, les jours déjà lus restent écrits.
    for (let i = days - 1; i >= 0; i--) {
      const dayMs = todayMs - i * DAY_MS;
      const startAt = dayMs;
      const endAt = Math.min(dayMs + DAY_MS - 1, now.getTime());
      let rows: { x: string | null; y: number }[];
      try {
        const res = await client.get<{ x: string | null; y: number }[]>(`/api/websites/${websiteId}/metrics`, { startAt, endAt, type: "referrer", limit: REFERRER_LIMIT });
        rows = Array.isArray(res) ? res : [];
      } catch (error) {
        result.status = "error";
        result.error = error instanceof HttpError && error.message ? error.message : GENERIC_ERROR;
        break;
      }
      const totals = aggregateReferrers(rows);
      const day = iso(dayMs);
      const zero: string[] = [];
      for (const source of AI_REFERRAL_SOURCES) {
        const visits = totals[source];
        if (visits > 0) {
          await prisma.seoAiReferralDay.upsert({ where: { siteId_day_source: { siteId, day, source } }, create: { siteId, day, source, visits }, update: { visits } });
          result.visits += visits;
        } else zero.push(source);
      }
      await prisma.seoAiReferralDay.updateMany({ where: { siteId, day, source: { in: zero }, visits: { not: 0 } }, data: { visits: 0 } });
      result.daysSynced++;
    }
    return result;
  } catch {
    return summary(siteId, "error", { error: GENERIC_ERROR });
  }
}

/** Tous les sites non archivés reliés à Umami, un par un ; l'échec d'un site n'arrête pas les autres. */
export async function syncAllAiReferrals(now: Date = new Date(), client?: UmamiClient | null): Promise<AiReferralSyncSummary[]> {
  const sites = await prisma.site.findMany({ where: { archivedAt: null, umamiWebsiteId: { not: null } }, select: { id: true }, orderBy: { createdAt: "asc" } });
  const out: AiReferralSyncSummary[] = [];
  for (const s of sites) out.push(await syncAiReferrals(s.id, { now, client }));
  return out;
}
