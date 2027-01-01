/**
 * Passage du suivi des mises en ligne (worker, au démarrage puis toutes les 15 minutes) : fige les références manquantes, puis évalue les échéances J+7 et J+28
 * à partir des seules données en base. Aucun appel réseau, aucune dépense. Ne lève jamais. La variation n'est qu'un repère temporel.
 */
import { measureCheck } from "@/lib/seo/rank-measure";
import type { SeoReleaseCheckup } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { maskSecrets } from "../superviseur/masque";
import { buildBaseline } from "./baseline";
import { detectReleases, ensureActivation, releasePageKey, type DetectedRelease } from "./detect";
import {
  HORIZON_WAIT_DAYS,
  RELEASE_HORIZONS,
  type GscWindow,
  type HorizonStatus,
  type ReleaseBaseline,
  type ReleaseHorizon,
  type ReleaseResult,
  type ResultEntry,
} from "./types";

const DAY_MS = 86_400_000;

const columns = {
  7: { status: "status7", due: "due7At", result: "result7", evaluatedAt: "evaluated7At" },
  28: { status: "status28", due: "due28At", result: "result28", evaluatedAt: "evaluated28At" },
} as const;

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

async function createCheckup(release: DetectedRelease, now: Date): Promise<boolean> {
  const baseline = await buildBaseline(release, now);
  if (!baseline) return false;
  const released = release.releasedAt.getTime();
  try {
    await prisma.seoReleaseCheckup.create({
      data: {
        siteId: release.siteId,
        ref: release.ref,
        repo: release.repo,
        prNumber: release.prNumber,
        title: release.title,
        prUrl: release.prUrl,
        pages: JSON.stringify(release.pages),
        releasedAt: release.releasedAt,
        baseline: JSON.stringify(baseline),
        due7At: new Date(released + 7 * DAY_MS),
        due28At: new Date(released + 28 * DAY_MS),
      },
    });
    return true;
  } catch (err) {
    // Deux passages concurrents : la référence existe déjà.
    if ((err as { code?: string } | null)?.code === "P2002") return false;
    throw err;
  }
}

/**
 * Totaux Search Console des pages concernées avant et après le jour de mise en ligne (jour exclu), sur des fenêtres de MÊME durée.
 * Search Console livre ses chiffres avec quelques jours de retard : la fenêtre « après » s'arrête au dernier jour importé pour le
 * site, et la fenêtre « avant » est ramenée au même nombre de jours (sinon une simple donnée manquante passerait pour une baisse).
 */
async function gscWindows(row: SeoReleaseCheckup, days: ReleaseHorizon): Promise<ReleaseResult["gsc"]> {
  const released = row.releasedAt.getTime();
  const pages = new Set(JSON.parse(row.pages) as string[]);
  const firstAfter = isoDay(released + DAY_MS);
  const wantedLast = isoDay(released + days * DAY_MS);
  const imported = (await prisma.gscPageDay.aggregate({ where: { siteId: row.siteId }, _max: { date: true } }))._max.date;
  if (!imported || imported < firstAfter) return null;
  const lastAfter = imported < wantedLast ? imported : wantedLast;
  const length = Math.round((Date.parse(lastAfter) - Date.parse(firstAfter)) / DAY_MS) + 1;
  const bounds = {
    before: { from: isoDay(released - length * DAY_MS), to: isoDay(released - DAY_MS) },
    after: { from: firstAfter, to: lastAfter },
  };
  const rows = await prisma.gscPageDay.findMany({
    where: { siteId: row.siteId, date: { gte: bounds.before.from, lte: bounds.after.to } },
    select: { date: true, page: true, clicks: true, impressions: true, positionSum: true },
  });
  const matching = rows.filter((r) => {
    const key = releasePageKey(r.page);
    return key !== null && pages.has(key);
  });
  const total = ({ from, to }: { from: string; to: string }): GscWindow => {
    const inside = matching.filter((r) => r.date >= from && r.date <= to);
    const impressions = inside.reduce((s, r) => s + r.impressions, 0);
    return {
      from,
      to,
      daysWithData: new Set(inside.map((r) => r.date)).size,
      clicks: inside.reduce((s, r) => s + r.clicks, 0),
      impressions,
      position: impressions > 0 ? inside.reduce((s, r) => s + r.positionSum, 0) / impressions : null,
    };
  };
  const before = total(bounds.before);
  const after = total(bounds.after);
  return before.daysWithData === 0 && after.daysWithData === 0 ? null : { before, after };
}

/** Écrit le résultat d'une échéance, ou rien tant qu'on attend des relevés. Renvoie vrai si CE passage a écrit le résultat. */
async function evaluateHorizon(row: SeoReleaseCheckup, days: ReleaseHorizon, now: Date): Promise<boolean> {
  const col = columns[days];
  const dueAt = row[col.due];
  const deadline = dueAt.getTime() + HORIZON_WAIT_DAYS * DAY_MS;
  const baseline = JSON.parse(row.baseline) as ReleaseBaseline;

  const keywords = await prisma.seoKeyword.findMany({
    where: { id: { in: baseline.entries.map((e) => e.keywordId) } },
    select: { id: true, status: true, seoSiteId: true },
  });
  const tracked = new Set(keywords.filter((k) => k.status === "TRACKED" && k.seoSiteId === row.siteId).map((k) => k.id));

  const entries: ResultEntry[] = [];
  let pairs = 0;
  let blocking = 0;
  for (const e of baseline.entries) {
    // Borné à la fin de l'attente : un relevé bien plus tardif (worker arrêté) ne doit pas passer pour le point J+N.
    const found = await prisma.seoRankCheck.findMany({
      where: {
        keywordId: e.keywordId,
        device: e.device,
        locationCode: e.locationCode,
        languageCode: e.languageCode,
        status: { not: "ERREUR" },
        checkedAt: { gte: dueAt, lte: new Date(Math.min(now.getTime(), deadline)) },
      },
      orderBy: [{ checkedAt: "asc" }, { id: "asc" }],
      select: { checkedAt: true, position: true, url: true, status: true, depthRead: true },
      take: 10,
    });
    // Un relevé non mesuré ne devient jamais un « hors top 100 » au point J+N.
    const check = found.find((c) => measureCheck(c) !== "unknown");
    const after = check ? { checkedAt: check.checkedAt.toISOString(), position: check.position, url: check.url, suspect: check.status === "SUSPECT" } : null;
    const removed = !tracked.has(e.keywordId);
    entries.push({ keywordId: e.keywordId, device: e.device, locationCode: e.locationCode, after, removed });
    if (e.point) {
      if (after) pairs += 1;
      else if (!removed) blocking += 1;
    }
  }
  if (blocking > 0 && now.getTime() < deadline) return false;

  const status: HorizonStatus = pairs > 0 ? "DONE" : "INSUFFICIENT";
  const result: ReleaseResult = { version: 1, evaluatedAt: now.toISOString(), entries, gsc: await gscWindows(row, days) };
  const { count } = await prisma.seoReleaseCheckup.updateMany({
    where: { id: row.id, [col.status]: "PENDING" },
    data: { [col.status]: status, [col.result]: JSON.stringify(result), [col.evaluatedAt]: now },
  });
  return count === 1;
}

export async function runReleaseCheckupsTick(now: Date = new Date()): Promise<{ created: number; evaluated: number; errors: number }> {
  const bilan = { created: 0, evaluated: 0, errors: 0 };
  const fail = (label: string, err: unknown) => {
    bilan.errors += 1;
    console.error(`[mises en ligne] ${label} : ${maskSecrets(err instanceof Error ? err.message : String(err)).slice(0, 300)}`);
  };

  try {
    const activatedAt = await ensureActivation(now);
    for (const release of await detectReleases(now, activatedAt, fail)) {
      try {
        if (await createCheckup(release, now)) bilan.created += 1;
      } catch (err) {
        fail(`référence ${release.ref}`, err);
      }
    }
  } catch (err) {
    fail("détection", err);
  }

  try {
    const rows = await prisma.seoReleaseCheckup.findMany({
      where: { site: { archivedAt: null }, OR: [{ status7: "PENDING", due7At: { lte: now } }, { status28: "PENDING", due28At: { lte: now } }] },
      orderBy: { releasedAt: "asc" },
    });
    for (const row of rows) {
      for (const days of RELEASE_HORIZONS) {
        const col = columns[days];
        if (row[col.status] !== "PENDING" || row[col.due] > now) continue;
        try {
          if (await evaluateHorizon(row, days, now)) bilan.evaluated += 1;
        } catch (err) {
          fail(`point J+${days} de ${row.ref}`, err);
        }
      }
    }
  } catch (err) {
    fail("évaluation", err);
  }

  return bilan;
}
