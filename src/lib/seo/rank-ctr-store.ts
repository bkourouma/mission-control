/**
 * Courbe de taux de clic calibrée : lecture et écriture en base (`SeoCtrCurve`) — SERVEUR seulement. Calcul : `rank-ctr-calibration.ts`.
 *
 * - `recomputeCtrCurves(siteId, now)` : relit les 90 derniers jours de Search Console du site (agrégés EN BASE par requête, appareil
 *   et position arrondie, position < 20,5, portée du site respectée) et écrit les trois courbes (`all`, `desktop`, `mobile`) ;
 * - `recomputeAllCtrCurves(now)` : la même chose pour chaque site non archivé (tâche hebdomadaire du worker) ;
 * - `loadCtrCurves` / `loadCtrCurve` : lecture pour les écrans, avec recalcul À LA DEMANDE si la courbe manque (purge Search Console,
 *   site neuf) ou a plus de `CTR_CURVE_MAX_AGE_DAYS` jours. Ne lève JAMAIS : en cas d'erreur, courbe standard.
 */
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { shiftDays } from "@/lib/seo/period";
import { isPurgePending } from "@/lib/seo/purge";
import { standardCurvePoints } from "@/lib/seo/rank-ctr";
import {
  CTR_CALIBRATION_DAYS,
  CTR_CURVE_DEVICES,
  calibrateCurves,
  isCtrCurveDevice,
  parseBrandTerms,
  parseCurvePoints,
  type CtrCurveDevice,
  type CtrSampleRow,
} from "@/lib/seo/rank-ctr-calibration";
import { gscPageScopeSql, pageScopeRule } from "@/lib/seo/scope-filter";
import type { SiteScope } from "@/lib/seo/types";

/** Au-delà de cet âge, une courbe est recalculée à la lecture. */
export const CTR_CURVE_MAX_AGE_DAYS = 7;

const DAY_MS = 86_400_000;

/**
 * Nombre maximal de lignes (requête, appareil, position) lues pour la calibration quand le site a des termes de marque (la requête
 * est alors indispensable). Les lignes les plus visibles sont gardées : le reste pèse très peu dans la courbe.
 */
export const CTR_SAMPLE_MAX_ROWS = 5000;

/** Une courbe prête à l'emploi (sérialisable). */
export interface LoadedCtrCurve {
  device: CtrCurveDevice;
  /** 20 taux de clic (0..1), indice 0 = position 1. */
  points: number[];
  /** Impressions de l'échantillon ; 0 = courbe standard. */
  sampleImpressions: number;
  /** Au moins une position calibrée sur les données du site. */
  calibrated: boolean;
  /** Date du calcul (ISO) ; null = courbe standard de repli, jamais calculée. */
  computedAt: string | null;
}

export function standardCtrCurve(device: CtrCurveDevice): LoadedCtrCurve {
  return { device, points: standardCurvePoints(), sampleImpressions: 0, calibrated: false, computedAt: null };
}

const standardCurves = (): Record<CtrCurveDevice, LoadedCtrCurve> => ({
  all: standardCtrCurve("all"),
  desktop: standardCtrCurve("desktop"),
  mobile: standardCtrCurve("mobile"),
});

const num = (v: unknown): number => (v == null ? 0 : Number(v));

// ─────────────────────────────────────────────────────────────
// Échantillon Search Console
// ─────────────────────────────────────────────────────────────

/**
 * Lignes Search Console des 90 derniers jours DISPONIBLES du site, agrégées en base par (requête, appareil, position arrondie).
 * Sans terme de marque, la requête n'est pas nécessaire : agrégat par (appareil, position) seulement, quelques dizaines de lignes.
 * null si le site n'existe pas.
 */
async function readCalibrationSample(siteId: string): Promise<{ rows: CtrSampleRow[]; brandTerms: string[] } | null> {
  const site = await prisma.site.findUnique({ where: { id: siteId }, select: { brandTerms: true, scope: true, scopeValue: true } });
  if (!site) return null;
  const brandTerms = parseBrandTerms(site.brandTerms);
  const bounds = await prisma.gscRow.aggregate({ where: { siteId }, _max: { date: true } });
  const to = bounds._max.date;
  if (!to) return { rows: [], brandTerms };
  const from = shiftDays(to, -(CTR_CALIBRATION_DAYS - 1));
  const rule = pageScopeRule(site.scope as SiteScope, site.scopeValue);
  const scope = rule ? Prisma.sql` AND ${gscPageScopeSql(Prisma.sql`"page"`, rule)}` : Prisma.empty;
  const queryCol = brandTerms.length > 0 ? Prisma.sql`"query"` : Prisma.sql`''`;
  const raw = await prisma.$queryRaw<Array<{ q: unknown; d: unknown; p: unknown; c: unknown; i: unknown }>>`
    SELECT ${queryCol} AS q, "device" AS d, CAST(ROUND("position") AS INTEGER) AS p, SUM("clicks") AS c, SUM("impressions") AS i
    FROM "GscRow"
    WHERE "siteId" = ${siteId} AND "date" >= ${from} AND "date" <= ${to} AND "position" >= 0.5 AND "position" < 20.5 AND "impressions" > 0${scope}
    GROUP BY q, d, p
    ORDER BY i DESC
    LIMIT ${CTR_SAMPLE_MAX_ROWS}`;
  const rows: CtrSampleRow[] = raw.map((r) => ({ query: String(r.q ?? ""), device: String(r.d ?? ""), position: num(r.p), clicks: num(r.c), impressions: num(r.i) }));
  return { rows, brandTerms };
}

// ─────────────────────────────────────────────────────────────
// Recalcul
// ─────────────────────────────────────────────────────────────

/**
 * Recalcule et enregistre (upsert sur `siteId_device`) les trois courbes du site. Renvoie les courbes, ou null si rien n'a été
 * écrit : site inconnu, ou purge Search Console en cours (données en cours de suppression : on attend la fin de la purge).
 */
export async function recomputeCtrCurves(siteId: string, now: Date = new Date()): Promise<Record<CtrCurveDevice, LoadedCtrCurve> | null> {
  if (await isPurgePending(siteId, "GSC")) return null;
  const sample = await readCalibrationSample(siteId);
  if (!sample) return null;
  const curves = calibrateCurves(sample.rows, sample.brandTerms);
  await prisma.$transaction(
    CTR_CURVE_DEVICES.map((device) => {
      const data = { points: JSON.stringify(curves[device].points), sampleImpressions: curves[device].sampleImpressions, computedAt: now };
      return prisma.seoCtrCurve.upsert({ where: { siteId_device: { siteId, device } }, create: { siteId, device, ...data }, update: data });
    }),
  );
  const computedAt = now.toISOString();
  const out = {} as Record<CtrCurveDevice, LoadedCtrCurve>;
  for (const device of CTR_CURVE_DEVICES) {
    const c = curves[device];
    out[device] = { device, points: c.points, sampleImpressions: c.sampleImpressions, calibrated: c.sampleImpressions > 0, computedAt };
  }
  return out;
}

export interface RecomputeAllCtrResult {
  /** Sites parcourus (non archivés). */
  sites: number;
  /** Sites dont la courbe « tous appareils » est calibrée sur leurs données. */
  calibrated: number;
  /** Sites ignorés (purge Search Console en cours). */
  skipped: number;
  /** Sites en échec (l'erreur d'un site n'arrête pas les autres). */
  failed: number;
}

/**
 * Recalcule les courbes de tous les sites non archivés, un site après l'autre. À appeler par le worker, une fois par semaine
 * (après la synchronisation Search Console de préférence). Ne lève pas pour l'échec d'un site.
 */
export async function recomputeAllCtrCurves(now: Date = new Date()): Promise<RecomputeAllCtrResult> {
  const sites = await prisma.site.findMany({ where: { archivedAt: null }, select: { id: true }, orderBy: { id: "asc" } });
  const result: RecomputeAllCtrResult = { sites: sites.length, calibrated: 0, skipped: 0, failed: 0 };
  for (const { id } of sites) {
    try {
      const curves = await recomputeCtrCurves(id, now);
      if (!curves) result.skipped++;
      else if (curves.all.calibrated) result.calibrated++;
    } catch {
      result.failed++;
    }
  }
  return result;
}

// ─────────────────────────────────────────────────────────────
// Lecture
// ─────────────────────────────────────────────────────────────

type StoredRow = { device: string; points: string; sampleImpressions: number; computedAt: Date };

function toLoaded(row: StoredRow): LoadedCtrCurve | null {
  if (!isCtrCurveDevice(row.device)) return null;
  const points = parseCurvePoints(row.points);
  if (!points) return null;
  const sampleImpressions = Math.max(0, Math.round(row.sampleImpressions));
  return { device: row.device, points, sampleImpressions, calibrated: sampleImpressions > 0, computedAt: row.computedAt.toISOString() };
}

const isFresh = (curve: LoadedCtrCurve | undefined, now: Date): curve is LoadedCtrCurve =>
  !!curve && curve.computedAt !== null && now.getTime() - new Date(curve.computedAt).getTime() <= CTR_CURVE_MAX_AGE_DAYS * DAY_MS;

/** Recalculs à la demande en cours, par site : des affichages simultanés partagent un seul calcul (processus courant). */
const recomputesInFlight = new Map<string, Promise<Record<CtrCurveDevice, LoadedCtrCurve> | null>>();

function recomputeSharedCtrCurves(siteId: string, now: Date): Promise<Record<CtrCurveDevice, LoadedCtrCurve> | null> {
  const running = recomputesInFlight.get(siteId);
  if (running) return running;
  const promise = recomputeCtrCurves(siteId, now).finally(() => {
    recomputesInFlight.delete(siteId);
  });
  recomputesInFlight.set(siteId, promise);
  return promise;
}

/**
 * Les trois courbes du site. Recalcul à la demande si l'une manque, est illisible ou a plus de 7 jours. Ne lève jamais : en cas
 * d'erreur (ou de purge en cours sans courbe enregistrée), courbe standard pour l'appareil concerné.
 */
export async function loadCtrCurves(siteId: string, now: Date = new Date()): Promise<Record<CtrCurveDevice, LoadedCtrCurve>> {
  const stored: Partial<Record<CtrCurveDevice, LoadedCtrCurve>> = {};
  try {
    const rows = await prisma.seoCtrCurve.findMany({ where: { siteId }, select: { device: true, points: true, sampleImpressions: true, computedAt: true } });
    for (const row of rows) {
      const curve = toLoaded(row);
      if (curve) stored[curve.device] = curve;
    }
    if (CTR_CURVE_DEVICES.every((d) => isFresh(stored[d], now))) return { ...standardCurves(), ...stored };
    const recomputed = await recomputeSharedCtrCurves(siteId, now);
    if (recomputed) return recomputed;
  } catch {
    // Lecture ou recalcul impossible : on garde ce qui a pu être lu, sinon la courbe standard.
  }
  return { ...standardCurves(), ...stored };
}

/** Une courbe (voir `loadCtrCurves`). Ne lève jamais : erreur = courbe standard. */
export async function loadCtrCurve(siteId: string, device: CtrCurveDevice, now: Date = new Date()): Promise<LoadedCtrCurve> {
  return (await loadCtrCurves(siteId, now))[device];
}

/**
 * Courbes ENREGISTRÉES de plusieurs sites (une requête), sans recalcul ni contrôle d'âge : pour le bloc du tableau de bord, qui ne
 * doit pas déclencher de recalcul pour chaque site. Clé = Site.id. Ne lève jamais (erreur = aucune courbe, donc standard).
 */
export async function loadStoredCtrCurves(siteIds: readonly string[]): Promise<Map<string, Partial<Record<CtrCurveDevice, LoadedCtrCurve>>>> {
  const out = new Map<string, Partial<Record<CtrCurveDevice, LoadedCtrCurve>>>();
  if (siteIds.length === 0) return out;
  try {
    const rows = await prisma.seoCtrCurve.findMany({
      where: { siteId: { in: [...new Set(siteIds)] } },
      select: { siteId: true, device: true, points: true, sampleImpressions: true, computedAt: true },
    });
    for (const row of rows) {
      const curve = toLoaded(row);
      if (!curve) continue;
      const entry = out.get(row.siteId) ?? {};
      entry[curve.device] = curve;
      out.set(row.siteId, entry);
    }
  } catch {
    return new Map();
  }
  return out;
}
