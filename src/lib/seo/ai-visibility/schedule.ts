/**
 * Planification des relevés de visibilité IA : lecture, enregistrement et passage des relevés dus.
 *
 * Règles fermes :
 *  - aucun relevé automatique sans coût maximal fixé (contrôlé à l'enregistrement ET à chaque passage) ;
 *  - le plafond mensuel d'IA reste appliqué : le lancement passe par `startRun` (devis, reste du plafond, file persistante) ;
 *  - un devis supérieur au coût maximal n'est jamais lancé ;
 *  - le prochain passage avance TOUJOURS, succès ou échec : pas de nouvel essai en boucle.
 *
 * Appel attendu côté worker (`src/worker/index.ts`, câblage à la charge du chef de lot) :
 *   `import { runDueVisibilitySchedules } from "@/lib/seo/ai-visibility/schedule";`
 *   `setInterval(() => void runDueVisibilitySchedules().catch(() => undefined), 15 * 60_000);`  // toutes les 15 minutes
 * Les passages ont lieu à 06:00 UTC (voir `computeNextRunAt`) ; un intervalle de 15 minutes les prend en charge sous 15 minutes.
 * Deux appels simultanés (deux processus) ne lancent jamais deux fois le même passage : il est réservé par un `updateMany` conditionnel.
 */
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { getAiSpend } from "@/lib/seo/ai/client";
import {
  computeNextRunAt,
  DEFAULT_SCHEDULE,
  hasUsableMaxCost,
  isScheduleFrequency,
  MESSAGE_GENERIC_FAILURE,
  messageQuoteAboveMax,
  parseScheduleInput,
  type ScheduleDto,
  type ScheduleResponse,
} from "./schedule-logic";
import { getQuote, loadVisibilitySite, startRun, VisibilityHttpError } from "./service";

/** Nombre maximal de planifications traitées par passage (le reste attend le passage suivant). */
export const MAX_SCHEDULES_PER_TICK = 20;
const EPSILON = 1e-9;

type Row = {
  frequency: string;
  day: number;
  maxCostUsd: number | null;
  lastRunAt: Date | null;
  nextRunAt: Date | null;
  lastRunId: string | null;
  lastError: string | null;
};

const toDto = (row: Row | null): ScheduleDto => {
  if (!row) return { ...DEFAULT_SCHEDULE };
  return {
    exists: true,
    frequency: isScheduleFrequency(row.frequency) ? row.frequency : "none",
    day: row.day,
    maxCostUsd: row.maxCostUsd,
    lastRunAt: row.lastRunAt?.toISOString() ?? null,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    lastRunId: row.lastRunId,
    lastError: row.lastError,
  };
};

/** Réglage d'un site ; sans planification enregistrée : valeurs par défaut, sans rien écrire. 404 si le site n'existe pas. */
export async function getSchedule(siteId: string): Promise<ScheduleDto> {
  await loadVisibilitySite(siteId);
  return toDto(await prisma.seoAiVisibilitySchedule.findUnique({ where: { siteId } }));
}

/** Reste du plafond mensuel d'IA, ou null si indisponible. Lecture seule. */
export async function getRemainingBudgetUsd(): Promise<number | null> {
  try {
    const spend = await getAiSpend();
    return Number.isFinite(spend.remainingUsd) ? Math.max(0, spend.remainingUsd) : null;
  } catch {
    return null;
  }
}

/** Réglage + reste du plafond mensuel (ce que renvoie la route). */
export async function getScheduleResponse(siteId: string): Promise<ScheduleResponse> {
  const schedule = await getSchedule(siteId);
  return { schedule, remainingUsd: await getRemainingBudgetUsd() };
}

/**
 * Enregistre le réglage d'un site et recalcule le prochain passage. 404 site inconnu, 409 `site_archived`, 400 réglage invalide
 * (dont : fréquence active sans coût maximal). Les informations du dernier passage sont conservées.
 */
export async function updateSchedule(siteId: string, raw: unknown, opts: { now?: Date } = {}): Promise<ScheduleDto> {
  await loadVisibilitySite(siteId, { write: true });
  const parsed = parseScheduleInput(raw);
  if (!parsed.ok) throw new HttpError(400, parsed.message);
  const { frequency, day, maxCostUsd } = parsed.value;
  const nextRunAt = computeNextRunAt(frequency, day, opts.now ?? new Date());
  const data = { frequency, day, maxCostUsd, nextRunAt };
  const row = await prisma.seoAiVisibilitySchedule.upsert({ where: { siteId }, create: { siteId, ...data }, update: data });
  return toDto(row);
}

export interface ScheduleRunDeps {
  /** Lancement d'un relevé (par défaut `startRun`). */
  start?: (siteId: string, opts: { maxCostUsd?: number }) => Promise<{ id: string }>;
  /** Devis d'un relevé (par défaut `getQuote`). */
  quote?: (siteId: string) => Promise<{ quote: { totalUsd: number } }>;
}

export interface ScheduleTickResult {
  checked: number;
  started: number;
  skipped: number;
  failed: number;
}

/**
 * Lance les relevés dus (planification active, `nextRunAt` échu, coût maximal fixé, site non archivé), au plus 20 par appel.
 * Chaque passage est RÉSERVÉ avant le lancement (le prochain passage est avancé par une mise à jour conditionnelle) : si un autre
 * appel l'a pris entre-temps, il est sauté. Succès : `lastRunAt`, `lastRunId`, `lastError` effacée. Échec : `lastError`, `lastRunAt` inchangé.
 */
export async function runDueVisibilitySchedules(now: Date = new Date(), deps: ScheduleRunDeps = {}): Promise<ScheduleTickResult> {
  const start = deps.start ?? ((siteId, opts) => startRun(siteId, opts));
  const quote = deps.quote ?? ((siteId) => getQuote(siteId));
  const result: ScheduleTickResult = { checked: 0, started: 0, skipped: 0, failed: 0 };

  const due = await prisma.seoAiVisibilitySchedule.findMany({
    where: { frequency: { not: "none" }, nextRunAt: { lte: now }, maxCostUsd: { not: null }, site: { archivedAt: null } },
    orderBy: [{ nextRunAt: "asc" }, { id: "asc" }],
    take: MAX_SCHEDULES_PER_TICK,
  });
  result.checked = due.length;

  for (const row of due) {
    // Défense en profondeur : la requête filtre déjà, on revérifie la donnée lue.
    if (!isScheduleFrequency(row.frequency) || row.frequency === "none" || !hasUsableMaxCost(row.maxCostUsd) || !row.nextRunAt) {
      result.skipped++;
      continue;
    }
    const next = computeNextRunAt(row.frequency, row.day, now);
    // Réservation : seul l'appel qui voit encore l'ancien `nextRunAt` l'emporte.
    const claim = await prisma.seoAiVisibilitySchedule.updateMany({
      where: { id: row.id, nextRunAt: row.nextRunAt, frequency: row.frequency, maxCostUsd: row.maxCostUsd },
      data: { nextRunAt: next },
    });
    if (claim.count === 0) {
      result.skipped++;
      continue;
    }

    try {
      const q = await quote(row.siteId);
      if (q.quote.totalUsd > row.maxCostUsd + EPSILON) {
        await prisma.seoAiVisibilitySchedule.updateMany({ where: { id: row.id }, data: { lastError: messageQuoteAboveMax(q.quote.totalUsd, row.maxCostUsd) } });
        result.failed++;
        continue;
      }
      const run = await start(row.siteId, { maxCostUsd: q.quote.totalUsd });
      await prisma.seoAiVisibilitySchedule.updateMany({ where: { id: row.id }, data: { lastRunAt: now, lastRunId: run.id, lastError: null } });
      result.started++;
    } catch (err) {
      let message = MESSAGE_GENERIC_FAILURE;
      if (err instanceof VisibilityHttpError || err instanceof HttpError) message = err.message;
      else console.error("[visibilite-ia] relevé planifié en échec", err instanceof Error ? err.name : "erreur");
      await prisma.seoAiVisibilitySchedule.updateMany({ where: { id: row.id }, data: { lastError: message.slice(0, 500) } }).catch(() => undefined);
      result.failed++;
    }
  }
  return result;
}
