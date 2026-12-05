import { z } from "zod";
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { isIsoDate, shiftDays } from "@/lib/seo/period";
import { classifyBot } from "./catalog";
import { normalizeBotPath } from "./path";

/** Taille maximale du corps d'un lot (octets). */
export const BOT_INGEST_MAX_BYTES = 1_000_000;
/** Nombre maximal d'entrées par lot. */
export const BOT_INGEST_MAX_ENTRIES = 2000;
/** Un jour plus ancien que cela est ignoré (la lecture ne porte que sur 90 jours ; marge pour rattraper un retard). */
export const BOT_INGEST_MAX_AGE_DAYS = 400;
/** Nombre de passages maximal par entrée. */
export const BOT_INGEST_MAX_HITS = 1_000_000;

/**
 * Format d'un lot (POST /api/ingest/seo-bots) :
 * `{ siteId, entries: [{ day: "AAAA-MM-JJ", userAgent, path, status, hits? }] }`.
 * `hits` vaut 1 par défaut (une ligne de journal = un passage) ; le script d'envoi pré-agrège et l'envoie renseigné.
 * Le lot n'a pas de reçu : renvoyer deux fois le même lot compte deux fois (les compteurs s'additionnent).
 */
export const botIngestSchema = z
  .object({
    siteId: z.string().min(1).max(100),
    entries: z
      .array(
        z
          .object({
            day: z.string().refine(isIsoDate, "Jour invalide (AAAA-MM-JJ attendu)."),
            userAgent: z.string().max(500),
            path: z.string().min(1).max(2000),
            status: z.number().int().min(100).max(599),
            hits: z.number().int().min(1).max(BOT_INGEST_MAX_HITS).default(1),
          })
          .strict(),
      )
      .min(1)
      .max(BOT_INGEST_MAX_ENTRIES),
  })
  .strict();

export type BotIngestInput = z.input<typeof botIngestSchema>;

export interface BotIngestResult {
  /** Entrées retenues (robot reconnu, jour dans la fenêtre, chemin valide). */
  accepted: number;
  /** Entrées ignorées (agent inconnu, jour hors fenêtre, chemin invalide). */
  ignored: number;
  /** Total des passages ajoutés. */
  hits: number;
}

const UPSERT_CHUNK = 200;

const today = (now: Date) => now.toISOString().slice(0, 10);

/** Classe, normalise et agrège un lot par (jour, robot, chemin, statut), puis incrémente les compteurs. Jamais d'IP ni d'agent brut. */
export async function ingestBotVisits(value: unknown, now = new Date()): Promise<BotIngestResult> {
  const input = botIngestSchema.parse(value);
  const site = await prisma.site.findUnique({ where: { id: input.siteId }, select: { id: true, archivedAt: true } });
  if (!site || site.archivedAt) throw new HttpError(404, "Site introuvable.");

  const latest = shiftDays(today(now), 1);
  const earliest = shiftDays(today(now), -BOT_INGEST_MAX_AGE_DAYS);
  const grouped = new Map<string, { day: string; bot: string; path: string; status: number; hits: number }>();
  let accepted = 0;
  let ignored = 0;
  let hits = 0;
  for (const entry of input.entries) {
    const bot = classifyBot(entry.userAgent);
    const path = normalizeBotPath(entry.path);
    if (!bot || !path || entry.day < earliest || entry.day > latest) {
      ignored++;
      continue;
    }
    accepted++;
    hits += entry.hits;
    const key = `${entry.day}\u0000${bot.name}\u0000${path}\u0000${entry.status}`;
    const row = grouped.get(key);
    if (row) row.hits += entry.hits;
    else grouped.set(key, { day: entry.day, bot: bot.name, path, status: entry.status, hits: entry.hits });
  }

  const rows = [...grouped.values()];
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    await prisma.$transaction(
      rows.slice(i, i + UPSERT_CHUNK).map((r) =>
        prisma.seoBotVisitDay.upsert({
          where: { siteId_day_bot_path_status: { siteId: site.id, day: r.day, bot: r.bot, path: r.path, status: r.status } },
          create: { siteId: site.id, day: r.day, bot: r.bot, path: r.path, status: r.status, hits: r.hits },
          update: { hits: { increment: r.hits } },
        }),
      ),
    );
  }
  return { accepted, ignored, hits };
}
