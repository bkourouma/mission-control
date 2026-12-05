/**
 * Search Console (16 mois quotidiens) et GA4 du site riche, cohérents entre eux et avec le catalogue.
 *
 * - `GscRow` : une ligne par (jour, requête, page, pays, appareil), pays en ISO alpha-3 minuscules (« civ »), appareils
 *   DESKTOP | MOBILE | TABLET, URL complètes, CTR en fraction, position moyenne (format de `toGscRows`, gsc-import.ts).
 * - `GscQueryDay` / `GscPageDay` / `GscCountryDay` : reconstruits par la VRAIE requête d'agrégation (`rebuildGscAggregates`).
 * - `GscDay` : totaux exacts par appareil + ligne « ALL », un peu supérieurs à la somme des lignes fines (requêtes anonymisées).
 * - `Ga4DailyPage` : sessions organiques et conversions par page d'arrivée (chemin), déduites des clics.
 * Particularités voulues : requêtes de marque, positions 4 à 20, deux requêtes cannibalisées (la page en tête alterne chaque
 * semaine), trois pages en net déclin sur 90 jours, une page en position 1-3 sans aucun clic, saisonnalité hebdomadaire,
 * baisse nette il y a 4 jours, page récente (60 jours) qui monte, page améliorée après une action mesurée (SeoOutcome).
 */
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { rebuildGscAggregates } from "@/lib/seo/gsc-aggregates";
import { ANOMALY_DAYS_AGO, BOOST_APPLIED_DAYS_AGO, BOOSTED_PAGE, QUERIES, urlOf } from "./catalogue";
import { addDays, at, chunks, clamp, daysBetween, daysFrom, isoWeekday, mondayOf, rngFor, round } from "./outils";

/** Dernier jour Search Console disponible (décalage habituel de Google). */
export const GSC_LAG_DAYS = 3;
/** Profondeur de l'historique (≈ 16 mois, comme BACKFILL_MONTHS de gsc-import.ts). */
export const GSC_HISTORY_DAYS = 486;

/** CTR de référence par position (indice 0 = position 1). */
const BASE_CTR = [0.31, 0.17, 0.11, 0.08, 0.062, 0.048, 0.037, 0.029, 0.023, 0.019, 0.013, 0.011, 0.0095, 0.008, 0.007, 0.006, 0.0052, 0.0046, 0.004, 0.0035];
const ctrAt = (position: number): number => (position >= 20.5 ? 0.002 : BASE_CTR[clamp(Math.round(position), 1, 20) - 1]!);

/** Facteur du jour de la semaine (1 = lundi) : moins de recherches le week-end. */
const WEEKDAY_FACTOR = [0, 1.08, 1.1, 1.06, 1.04, 0.97, 0.78, 0.72];

const COMBOS = [
  { country: "civ", device: "MOBILE", share: 0.5848, posAdj: 0 },
  { country: "civ", device: "DESKTOP", share: 0.2408, posAdj: -0.4 },
  { country: "civ", device: "TABLET", share: 0.0344, posAdj: 0.3 },
  { country: "fra", device: "MOBILE", share: 0.0612, posAdj: 2.5 },
  { country: "fra", device: "DESKTOP", share: 0.0252, posAdj: 2.1 },
  { country: "sen", device: "MOBILE", share: 0.034, posAdj: 1.5 },
  { country: "sen", device: "DESKTOP", share: 0.014, posAdj: 1.1 },
] as const;

/** Rang de la semaine (lundi) depuis une date fixe : sert à faire alterner la page en tête des requêtes cannibalisées. */
export const weekParity = (day: string): number => Math.round(daysBetween("2026-01-05", mondayOf(day)) / 7) & 1;

export interface GscSeedResult {
  rows: number;
  days: number;
  ga4Rows: number;
  firstDay: string;
  lastDay: string;
}

type GscRowInput = Prisma.GscRowCreateManyInput;

/** Génère les lignes fines (en mémoire). */
export function buildGscRows(siteId: string, today: string): { rows: GscRowInput[]; firstDay: string; lastDay: string } {
  const rng = rngFor("gsc");
  const lastDay = addDays(today, -GSC_LAG_DAYS);
  const firstDay = addDays(lastDay, -(GSC_HISTORY_DAYS - 1));
  const days = daysFrom(firstDay, lastDay);
  const rows: GscRowInput[] = [];
  days.forEach((day, t) => {
    const age = daysBetween(day, today);
    const progress = t / (days.length - 1);
    const growth = 0.55 + 0.45 * progress;
    const dayFactor = WEEKDAY_FACTOR[isoWeekday(day)]! * (age === ANOMALY_DAYS_AGO ? 0.35 : 1);
    const parity = weekParity(day);
    for (const q of QUERIES) {
      if (q.sinceDaysAgo !== undefined && age > q.sinceDaysAgo) continue;
      let position = q.position + (1 - progress) * (q.brand ? 0.2 : 3);
      let volume = q.impressions * growth * dayFactor * rng.noise(0.18);
      if (q.declining && age <= 90) {
        volume *= 0.35 + 0.65 * (age / 90);
        position += 3.5 * (1 - age / 90);
      }
      if (q.sinceDaysAgo !== undefined) {
        const ramp = 1 - age / q.sinceDaysAgo;
        position = q.position + (18 - q.position) * (1 - ramp);
        volume *= 0.3 + 0.7 * ramp;
      }
      q.pages.forEach((path, index) => {
        let share = 1;
        let pagePos = position;
        if (q.pages.length === 2) {
          const leader = index === parity;
          share = leader ? 0.75 : 0.25;
          pagePos += leader ? 0 : 4;
        }
        if (path === BOOSTED_PAGE && age < BOOST_APPLIED_DAYS_AGO) {
          pagePos -= 1.6;
          share *= 1.12;
        }
        for (const combo of COMBOS) {
          const impressions = rng.roundStochastic(volume * share * combo.share);
          if (impressions <= 0) continue;
          const pos = round(clamp(pagePos + combo.posAdj + rng.range(-0.8, 0.8), 1, 100), 2);
          const ctr = q.zeroClick ? 0 : ctrAt(pos) * (q.brand ? 1.8 : 1) * rng.noise(0.25);
          const clicks = Math.min(impressions, rng.roundStochastic(impressions * ctr));
          rows.push({ siteId, date: day, query: q.query, page: urlOf(path), country: combo.country, device: combo.device, clicks, impressions, ctr: round(clicks / impressions, 6), position: pos });
        }
      });
    }
  });
  return { rows, firstDay, lastDay };
}

/** CTR moyen par position arrondie (1 à 20) sur les lignes fournies ; position sans donnée = valeur de référence. */
export function ctrPoints(rows: readonly GscRowInput[]): { points: number[]; impressions: number } {
  const clicks = new Array(20).fill(0) as number[];
  const impressions = new Array(20).fill(0) as number[];
  let total = 0;
  for (const r of rows) {
    const p = Math.round(r.position);
    if (p < 1 || p > 20) continue;
    clicks[p - 1]! += r.clicks;
    impressions[p - 1]! += r.impressions;
    total += r.impressions;
  }
  return { points: impressions.map((imp, i) => round(imp >= 50 ? clicks[i]! / imp : BASE_CTR[i]!, 4)), impressions: total };
}

export async function seedSearchConsole(prisma: PrismaClient, siteId: string, today: string): Promise<GscSeedResult> {
  const { rows, firstDay, lastDay } = buildGscRows(siteId, today);
  for (const part of chunks(rows, 2_000)) await prisma.gscRow.createMany({ data: part });
  await rebuildGscAggregates(siteId);

  // Totaux journaliers par appareil (+ ALL), un peu au-dessus des lignes fines (requêtes anonymisées par Google).
  const rngDay = rngFor("gsc-day");
  const perDay = new Map<string, Map<string, { clicks: number; impressions: number; posSum: number }>>();
  for (const r of rows) {
    const byDevice = perDay.get(r.date) ?? new Map();
    perDay.set(r.date, byDevice);
    const cur = byDevice.get(r.device) ?? { clicks: 0, impressions: 0, posSum: 0 };
    cur.clicks += r.clicks;
    cur.impressions += r.impressions;
    cur.posSum += r.position * r.impressions;
    byDevice.set(r.device, cur);
  }
  const dayRows: Prisma.GscDayCreateManyInput[] = [];
  for (const [date, byDevice] of perDay) {
    const all = { clicks: 0, impressions: 0, posSum: 0 };
    for (const [device, v] of byDevice) {
      const impressions = Math.round(v.impressions * rngDay.range(1.1, 1.18));
      const clicks = Math.round(v.clicks * rngDay.range(1.04, 1.1));
      const position = round(v.posSum / v.impressions + rngDay.range(0.3, 0.9), 2);
      dayRows.push({ siteId, date, device, clicks, impressions, ctr: impressions ? round(clicks / impressions, 6) : 0, position });
      all.clicks += clicks;
      all.impressions += impressions;
      all.posSum += position * impressions;
    }
    dayRows.push({ siteId, date, device: "ALL", clicks: all.clicks, impressions: all.impressions, ctr: all.impressions ? round(all.clicks / all.impressions, 6) : 0, position: all.impressions ? round(all.posSum / all.impressions, 2) : 0 });
  }
  for (const part of chunks(dayRows, 2_000)) await prisma.gscDay.createMany({ data: part });

  // GA4 : sessions organiques par page d'arrivée (clics Google + autres moteurs), conversions sur les pages commerciales.
  const rngGa = rngFor("ga4");
  const clicksByDayPage = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.date}|${new URL(r.page).pathname}`;
    clicksByDayPage.set(key, (clicksByDayPage.get(key) ?? 0) + r.clicks);
  }
  const gaRows: Prisma.Ga4DailyPageCreateManyInput[] = [];
  const gaLast = addDays(today, -1);
  for (const [key, clicks] of clicksByDayPage) {
    const [date, landingPage] = key.split("|") as [string, string];
    const sessions = rngGa.roundStochastic(clicks * 1.22 + rngGa.range(0, 0.6));
    if (sessions <= 0) continue;
    // Le guide des loyers porte un appel à l'action (demande de visite) : il convertit plus que les autres articles.
    const rate = landingPage.startsWith("/services") ? 0.09 : landingPage.startsWith("/location") || landingPage.startsWith("/vente") || landingPage === "/" ? 0.035 : landingPage === BOOSTED_PAGE ? 0.025 : 0.008;
    gaRows.push({ siteId, date, landingPage, sessions, conversions: rngGa.roundStochastic(sessions * rate) });
  }
  // Deux jours de plus que Search Console (GA4 a un jour de décalage) : quelques visites sur l'accueil et la location.
  for (const date of daysFrom(addDays(lastDay, 1), gaLast)) {
    gaRows.push({ siteId, date, landingPage: "/", sessions: rngGa.int(18, 30), conversions: rngGa.int(0, 2) });
    gaRows.push({ siteId, date, landingPage: "/location", sessions: rngGa.int(6, 12), conversions: 0 });
  }
  for (const part of chunks(gaRows, 2_000)) await prisma.ga4DailyPage.createMany({ data: part });

  // Journal des collectes : reprise d'historique puis dernier import quotidien, tous deux réussis.
  await prisma.seoSyncRun.createMany({
    data: [
      { siteId, source: "GSC", kind: "BACKFILL", status: "SUCCESS", rowCount: rows.length, rangeFrom: firstDay, rangeTo: addDays(today, -33), startedAt: at(today, -30, 10), heartbeatAt: at(today, -30, 10, 22), finishedAt: at(today, -30, 10, 23) },
      { siteId, source: "GSC", kind: "DAILY", status: "SUCCESS", rowCount: rows.filter((r) => r.date >= addDays(lastDay, -3)).length, rangeFrom: addDays(lastDay, -3), rangeTo: lastDay, startedAt: at(today, 0, 3), heartbeatAt: at(today, 0, 3, 1), finishedAt: at(today, 0, 3, 2) },
      { siteId, source: "GA4", kind: "BACKFILL", status: "SUCCESS", rowCount: gaRows.length, rangeFrom: firstDay, rangeTo: addDays(today, -31), startedAt: at(today, -30, 10, 30), heartbeatAt: at(today, -30, 10, 34), finishedAt: at(today, -30, 10, 35) },
      { siteId, source: "GA4", kind: "DAILY", status: "SUCCESS", rowCount: gaRows.filter((r) => r.date >= addDays(gaLast, -3)).length, rangeFrom: addDays(gaLast, -3), rangeTo: gaLast, startedAt: at(today, 0, 3, 10), heartbeatAt: at(today, 0, 3, 11), finishedAt: at(today, 0, 3, 11) },
    ],
  });

  // Courbe de clics calibrée sur les 90 derniers jours (tous appareils, ordinateur, mobile).
  const recent = rows.filter((r) => r.date >= addDays(lastDay, -89));
  const curves = [
    { device: "all", rows: recent },
    { device: "desktop", rows: recent.filter((r) => r.device === "DESKTOP") },
    { device: "mobile", rows: recent.filter((r) => r.device === "MOBILE") },
  ];
  await prisma.seoCtrCurve.createMany({
    data: curves.map((c) => {
      const { points, impressions } = ctrPoints(c.rows);
      return { siteId, device: c.device, points: JSON.stringify(points), sampleImpressions: impressions, computedAt: at(today, 0, 3, 30) };
    }),
  });

  return { rows: rows.length, days: perDay.size, ga4Rows: gaRows.length, firstDay, lastDay };
}
