import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { roundUsd } from "@/lib/dataforseo/config";
import { isDataForSeoConfigured, type EnvLike } from "@/lib/dataforseo/config";
import { getSpendStatus } from "@/lib/dataforseo/spend";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import { HttpError, notFound } from "@/lib/http";
import type { PlanKeyword } from "@/lib/seo/rank-collect-logic";
import { resolveKeywordPlace } from "@/lib/seo/rank-place";
import { parseTags } from "@/lib/seo/rank-types";
import {
  DAILY_CAP_MAX_USD,
  DAILY_CAP_MIN_USD,
  DAILY_DEFAULT_CAP_USD,
  buildQuoteLines,
  dailyBudget,
  dailyStateMessage,
  estimateDailyQuote,
  formatDailyUsd,
  quoteMatches,
  resolveDailyState,
  utcDay,
  type DailyQuote,
  type DailyState,
} from "./logic";

/**
 * Relevé quotidien optionnel des mots-clés prioritaires : lecture et écriture des réglages d'un site, devis, état.
 *
 * Interface destinée à l'API, à l'écran et à l'outil de chat. Toutes les fonctions acceptent `prisma` (tests) et `now`.
 * Une LECTURE ne crée jamais de ligne ; l'option est DÉSACTIVÉE par défaut ; l'activer (ou relever son plafond) exige la
 * confirmation du devis courant (`confirmedQuoteUsd`), recalculé par le serveur.
 */

/** Étiquette par défaut (voir DEFAULT_PRIORITY_TAG des alertes). */
const DEFAULT_PRIORITY_TAG = "prioritaire";

export interface DailyServiceOptions {
  prisma?: PrismaClient;
  now?: Date;
  /** Plafond mensuel DataForSEO GLOBAL (dollars) si différent du plafond par défaut (tests). */
  monthlyCapUsd?: number;
  env?: EnvLike;
}

export interface DailySettings {
  siteId: string;
  enabled: boolean;
  /** Plafond mensuel PROPRE à l'option, par site (dollars). */
  monthlyCapUsd: number;
  /** Devis mensuel confirmé à l'activation, ou null. */
  acceptedQuoteUsd: number | null;
  /** Date ISO de la confirmation, ou null. */
  acceptedAt: string | null;
}

export type { DailyQuote, DailyState };

export interface DailyQuoteResult extends DailyQuote {
  priorityTag: string;
  /** Phrases françaises du devis (voir `buildQuoteLines`). */
  lines: string[];
}

export interface DailyStatus {
  siteId: string;
  settings: DailySettings;
  quote: DailyQuoteResult;
  /** Mois UTC (AAAA-MM). */
  month: string;
  /** Dépense de l'option ce mois-ci (somme des relevés réservés), dollars. */
  monthSpentUsd: number;
  /** Reste du plafond de l'option ce mois-ci. */
  optionRemainingUsd: number;
  /** Reste du devis confirmé ce mois-ci, ou null si aucun devis confirmé. */
  acceptedRemainingUsd: number | null;
  /** Reste du plafond mensuel DataForSEO global. */
  globalRemainingUsd: number;
  /** Nombre de relevés qui peuvent encore partir ce mois-ci (selon le plus petit plafond). */
  affordableCount: number;
  state: DailyState;
  /** Message français clair pour l'écran. */
  message: string;
  /** Relevés réservés aujourd'hui (jour UTC). */
  reservedToday: number;
  /** Dernier jour (AAAA-MM-JJ UTC) avec au moins un relevé réservé, ou null. */
  lastDay: string | null;
  priorityTag: string;
  dataForSeoConfigured: boolean;
}

/** Code d'une confirmation de devis refusée (champ `code` de l'erreur 409). */
export type DailyConfirmationCode = "confirmation_required" | "quote_changed" | "no_priority_keywords";

/**
 * Erreur 409 : le devis n'est pas (ou plus) confirmé. `quote` = devis ACTUEL à réafficher ; `code` distingue le cas.
 * `apiHandler` ne renvoie que `{ error }` pour une HttpError : la route doit attraper cette classe et répondre
 * `{ error: err.message, code: err.code, quote: err.quote }` avec le statut 409.
 */
export class DailyConfirmationError extends HttpError {
  constructor(
    public readonly code: DailyConfirmationCode,
    message: string,
    public readonly quote: DailyQuoteResult,
  ) {
    super(409, message);
    this.name = "DailyConfirmationError";
  }
}

async function defaultPrisma(): Promise<PrismaClient> {
  return (await import("@/lib/db")).prisma as unknown as PrismaClient;
}

interface SiteRow {
  id: string;
  country: string;
  language: string;
}

async function loadSite(db: PrismaClient, siteId: string): Promise<SiteRow> {
  const site = await db.site.findUnique({ where: { id: siteId }, select: { id: true, country: true, language: true } });
  if (!site) throw notFound("Site");
  return site;
}

/** Étiquette « prioritaire » du site (réglage des alertes), en minuscules ; défaut « prioritaire ». Aucune ligne n'est créée. */
export async function loadPriorityTag(db: PrismaClient, siteId: string): Promise<string> {
  const row = await db.seoSiteAlertSettings.findUnique({ where: { siteId }, select: { priorityTag: true } });
  return (row?.priorityTag?.trim().toLowerCase() || DEFAULT_PRIORITY_TAG).toLowerCase();
}

/** Mots-clés SUIVIS (TRACKED) du site portant l'étiquette prioritaire, ordre stable (création puis identifiant). */
export async function loadPriorityKeywords(db: PrismaClient, siteId: string, priorityTag: string): Promise<PlanKeyword[]> {
  const rows = await db.seoKeyword.findMany({
    where: { seoSiteId: siteId, status: "TRACKED", tags: { contains: priorityTag } },
    select: { id: true, query: true, seoSiteId: true, locationCode: true, languageCode: true, createdAt: true, tags: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return rows.flatMap((k) => (k.seoSiteId && parseTags(k.tags).includes(priorityTag) ? [{ id: k.id, query: k.query, seoSiteId: k.seoSiteId, locationCode: k.locationCode, languageCode: k.languageCode, createdAt: k.createdAt }] : []));
}

function toSettings(siteId: string, row: { enabled: boolean; monthlyCapUsd: number; acceptedQuoteUsd: number | null; acceptedAt: Date | null } | null): DailySettings {
  return {
    siteId,
    enabled: row?.enabled ?? false,
    monthlyCapUsd: row?.monthlyCapUsd ?? DAILY_DEFAULT_CAP_USD,
    acceptedQuoteUsd: row?.acceptedQuoteUsd ?? null,
    acceptedAt: row?.acceptedAt ? row.acceptedAt.toISOString() : null,
  };
}

/** Réglage du site ; valeurs par défaut (option désactivée, 2 $) sans ligne, SANS en créer. 404 si le site n'existe pas. */
export async function getDailySettings(siteId: string, opts: DailyServiceOptions = {}): Promise<DailySettings> {
  const db = opts.prisma ?? (await defaultPrisma());
  await loadSite(db, siteId);
  return toSettings(siteId, await db.seoRankDailySettings.findUnique({ where: { siteId } }));
}

/** Nombre de mots-clés suivis portant l'étiquette prioritaire ET un lieu résolu (donc relevables), et lieux distincts. */
export async function countPriorityKeywords(siteId: string, opts: DailyServiceOptions = {}): Promise<{ keywords: number; locations: number; priorityTag: string }> {
  const db = opts.prisma ?? (await defaultPrisma());
  const site = await loadSite(db, siteId);
  const priorityTag = await loadPriorityTag(db, siteId);
  const keywords = await loadPriorityKeywords(db, siteId, priorityTag);
  const places = keywords.flatMap((k) => {
    const place = resolveKeywordPlace(k, site);
    return place ? [place.locationCode] : [];
  });
  return { keywords: places.length, locations: new Set(places).size, priorityTag };
}

async function globalSpend(db: PrismaClient, opts: DailyServiceOptions, now: Date) {
  return getSpendStatus({ ledger: createPrismaSpendLedger(db as unknown as PrismaLike), env: opts.env, capUsd: opts.monthlyCapUsd, now: () => now });
}

/**
 * Devis courant : mots-clés prioritaires relevables × appareils × 30 jours × 0,0066 $. `optionCapUsd` (facultatif) calcule le devis
 * pour un plafond proposé ; sinon celui du réglage. `monthlyCapUsd` = plafond mensuel DataForSEO GLOBAL (tests).
 */
export async function getDailyQuote(siteId: string, opts: DailyServiceOptions & { optionCapUsd?: number } = {}): Promise<DailyQuoteResult> {
  const db = opts.prisma ?? (await defaultPrisma());
  const now = opts.now ?? new Date();
  const settings = await getDailySettings(siteId, { ...opts, prisma: db });
  const count = await countPriorityKeywords(siteId, { ...opts, prisma: db });
  const spend = await globalSpend(db, opts, now);
  const quote = estimateDailyQuote({
    keywords: count.keywords,
    locations: count.locations,
    optionCapUsd: opts.optionCapUsd ?? settings.monthlyCapUsd,
    acceptedQuoteUsd: settings.enabled ? settings.acceptedQuoteUsd : null,
    globalRemainingUsd: spend.remainingUsd,
    globalCapUsd: spend.capUsd,
  });
  return { ...quote, priorityTag: count.priorityTag, lines: buildQuoteLines(quote) };
}

/** Dépense de l'option pour ce site ce mois-ci (somme des relevés réservés). */
export async function getDailyMonthSpend(db: PrismaClient, siteId: string, month: string): Promise<number> {
  const res = await db.seoRankDailyTask.aggregate({ where: { siteId, month }, _sum: { costUsd: true } });
  return roundUsd(res._sum.costUsd ?? 0);
}

/** État complet de l'option pour l'écran et l'outil de chat (lecture seule). */
export async function getDailyStatus(siteId: string, opts: DailyServiceOptions = {}): Promise<DailyStatus> {
  const db = opts.prisma ?? (await defaultPrisma());
  const now = opts.now ?? new Date();
  const settings = await getDailySettings(siteId, { ...opts, prisma: db });
  const quote = await getDailyQuote(siteId, { ...opts, prisma: db, now });
  const spend = await globalSpend(db, opts, now);
  const month = spend.month;
  const monthSpentUsd = await getDailyMonthSpend(db, siteId, month);
  const configured = isDataForSeoConfigured(opts.env);
  const budget = dailyBudget({
    unitUsd: quote.unitUsd,
    optionCapUsd: settings.monthlyCapUsd,
    optionSpentUsd: monthSpentUsd,
    acceptedQuoteUsd: settings.enabled ? settings.acceptedQuoteUsd : null,
    globalRemainingUsd: spend.remainingUsd,
  });
  const state = resolveDailyState({
    enabled: settings.enabled,
    confirmed: settings.acceptedAt !== null && settings.acceptedQuoteUsd !== null,
    priorityKeywords: quote.keywords,
    dataForSeoConfigured: configured,
    budget,
  });
  const day = utcDay(now);
  const reservedToday = await db.seoRankDailyTask.count({ where: { siteId, day } });
  const last = await db.seoRankDailyTask.findFirst({ where: { siteId }, orderBy: { day: "desc" }, select: { day: true } });
  return {
    siteId,
    settings,
    quote,
    month,
    monthSpentUsd,
    optionRemainingUsd: budget.optionRemainingUsd,
    acceptedRemainingUsd: budget.acceptedRemainingUsd,
    globalRemainingUsd: budget.globalRemainingUsd,
    affordableCount: budget.count,
    state,
    message: dailyStateMessage(state, { optionCapUsd: settings.monthlyCapUsd, acceptedQuoteUsd: settings.acceptedQuoteUsd, priorityTag: quote.priorityTag, maxMonthlyUsd: quote.maxMonthlyUsd, globalCapUsd: spend.capUsd }),
    reservedToday,
    lastDay: last?.day ?? null,
    priorityTag: quote.priorityTag,
    dataForSeoConfigured: configured,
  };
}

// ─────────────────────────────────────────────────────────────
// Mise à jour
// ─────────────────────────────────────────────────────────────

/** Corps accepté (zod STRICT : tout champ inconnu est refusé). */
export const dailySettingsUpdateSchema = z.strictObject({
  enabled: z.boolean({ error: "« enabled » doit être vrai ou faux." }).optional(),
  monthlyCapUsd: z
    .number({ error: "Le plafond doit être un nombre." })
    .finite("Le plafond doit être un nombre.")
    .min(DAILY_CAP_MIN_USD, `Le plafond doit être d'au moins ${formatDailyUsd(DAILY_CAP_MIN_USD)}.`)
    .max(DAILY_CAP_MAX_USD, `Le plafond ne peut pas dépasser ${formatDailyUsd(DAILY_CAP_MAX_USD)}.`)
    .optional(),
  /** Devis mensuel que l'utilisateur a lu et accepte (dollars) : doit égaler le devis courant du serveur. */
  confirmedQuoteUsd: z.number({ error: "Le devis confirmé doit être un nombre." }).finite().min(0).optional(),
});
export type DailySettingsUpdate = z.infer<typeof dailySettingsUpdateSchema>;

/**
 * Met à jour le réglage. Renvoie l'état complet. Erreurs : 400 (zod : champ inconnu, plafond hors bornes), 404 (site), 409
 * (`DailyConfirmationError`) quand l'activation ou le relèvement du plafond n'est pas accompagné du devis courant.
 *
 * - ACTIVER (false -> true) ou RELEVER le plafond d'une option active : `confirmedQuoteUsd` = devis courant (0,0005 $ près),
 *   sinon 409 ; l'activation est refusée sans mot-clé prioritaire relevable (409 `no_priority_keywords`). Le devis confirmé et
 *   la date sont enregistrés. Fournir `confirmedQuoteUsd` sur une option déjà active et inchangée le RECONFIRME (nouveau devis).
 * - DÉSACTIVER ou BAISSER le plafond : libres, sans confirmation.
 */
export async function updateDailySettings(siteId: string, input: unknown, opts: DailyServiceOptions = {}): Promise<DailyStatus> {
  const patch = dailySettingsUpdateSchema.parse(input);
  const db = opts.prisma ?? (await defaultPrisma());
  const now = opts.now ?? new Date();
  const current = await getDailySettings(siteId, { ...opts, prisma: db });

  const nextEnabled = patch.enabled ?? current.enabled;
  const nextCap = roundUsd(patch.monthlyCapUsd ?? current.monthlyCapUsd);
  const enabling = nextEnabled && !current.enabled;
  const raising = nextEnabled && current.enabled && nextCap > current.monthlyCapUsd + 1e-9;
  let acceptedQuoteUsd: number | null = current.acceptedQuoteUsd;
  let acceptedAt: Date | null = current.acceptedAt ? new Date(current.acceptedAt) : null;

  if (nextEnabled && (enabling || raising || patch.confirmedQuoteUsd !== undefined)) {
    const quote = await getDailyQuote(siteId, { ...opts, prisma: db, now, optionCapUsd: nextCap });
    if (enabling && quote.keywords === 0) {
      throw new DailyConfirmationError(
        "no_priority_keywords",
        `Aucun mot-clé suivi ne porte l'étiquette « ${quote.priorityTag} » avec un lieu connu : étiquetez d'abord les mots-clés à relever chaque jour.`,
        quote,
      );
    }
    if (patch.confirmedQuoteUsd === undefined) {
      if (enabling || raising) {
        throw new DailyConfirmationError(
          "confirmation_required",
          `Confirmez le coût avant de ${enabling ? "activer le relevé quotidien" : "relever le plafond"} : ${formatDailyUsd(quote.maxMonthlyUsd)} au plus par mois (${quote.lines[0]}).`,
          quote,
        );
      }
    } else if (!quoteMatches(patch.confirmedQuoteUsd, quote)) {
      throw new DailyConfirmationError(
        "quote_changed",
        `Le devis a changé : le coût mensuel maximal est maintenant de ${formatDailyUsd(quote.maxMonthlyUsd)} (${quote.lines[0]}) au lieu de ${formatDailyUsd(patch.confirmedQuoteUsd)}. Vérifiez-le puis confirmez à nouveau.`,
        quote,
      );
    }
    if (patch.confirmedQuoteUsd !== undefined) {
      acceptedQuoteUsd = quote.maxMonthlyUsd;
      acceptedAt = now;
    }
  }
  if (!nextEnabled) {
    // Désactivation : le devis confirmé n'a plus d'objet, une réactivation demandera une nouvelle confirmation.
    acceptedQuoteUsd = null;
    acceptedAt = null;
  }

  const data = { enabled: nextEnabled, monthlyCapUsd: nextCap, acceptedQuoteUsd, acceptedAt };
  const existing = await db.seoRankDailySettings.findUnique({ where: { siteId }, select: { id: true } });
  // Pas de ligne et rien à enregistrer d'autre que les valeurs par défaut : on ne crée rien.
  if (existing || nextEnabled || nextCap !== DAILY_DEFAULT_CAP_USD) {
    await db.seoRankDailySettings.upsert({ where: { siteId }, create: { siteId, ...data }, update: data });
  }
  return getDailyStatus(siteId, { ...opts, prisma: db, now });
}
