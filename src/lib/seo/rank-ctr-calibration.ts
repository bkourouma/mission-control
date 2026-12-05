/**
 * Courbe de taux de clic CALIBRÉE sur les données Search Console d'un site (PUR : aucun import de Prisma ni de Node).
 * Lecture et écriture en base : `rank-ctr-store.ts`. Courbe standard (repli) : `rank-ctr.ts`.
 *
 * Méthode, pour un appareil (`all` = tous, tablettes comprises ; `desktop` ; `mobile`) :
 * 1. lignes Search Console des 90 derniers jours, position moyenne arrondie de 1 à 20 ; requêtes DE MARQUE exclues (requête qui
 *    contient un terme de `Site.brandTerms`, sans tenir compte de la casse ni des accents) : elles ont un taux de clic anormalement
 *    haut qui fausserait la courbe ;
 * 2. une position n'est calibrée que si elle cumule au moins `MIN_IMPRESSIONS_PER_POSITION` impressions ; sinon elle garde la
 *    valeur STANDARD ;
 * 3. taux observé légèrement ramené vers la courbe standard (`PRIOR_IMPRESSIONS` impressions « fictives » au taux standard : jamais
 *    0 % pour une position qui n'a eu aucun clic sur un petit échantillon) ;
 * 4. lissage : on lisse le RAPPORT au standard (taux observé ÷ taux standard) avec les positions calibrées voisines (±1), pondérées
 *    par leurs impressions (plafonnées), puis on le remultiplie par le standard : la forme de la courbe est gardée (on ne mélange
 *    pas les 30 % de la position 1 avec les 15 % de la position 2) ;
 * 5. décroissance garantie : régression isotone pondérée (jamais un taux qui remonte avec la position). Les positions standard y
 *    pèsent très peu (`STANDARD_WEIGHT`) : en cas de conflit au raccord, c'est la donnée mesurée qui l'emporte, sans remontée ;
 * 6. bornes 0..1, arrondi à 6 décimales.
 * Aucune position calibrée : courbe standard exacte, `sampleImpressions` = 0.
 */
import { CTR_CURVE_POSITIONS, isValidCurvePoints, standardCurvePoints } from "@/lib/seo/rank-ctr";

/** Appareils d'une courbe (`SeoCtrCurve.device`). */
export const CTR_CURVE_DEVICES = ["all", "desktop", "mobile"] as const;
export type CtrCurveDevice = (typeof CTR_CURVE_DEVICES)[number];

export function isCtrCurveDevice(value: unknown): value is CtrCurveDevice {
  return typeof value === "string" && (CTR_CURVE_DEVICES as readonly string[]).includes(value);
}

/** Fenêtre des données Search Console utilisées (jours, jusqu'au dernier jour disponible). */
export const CTR_CALIBRATION_DAYS = 90;

/**
 * Impressions minimales pour calibrer UNE position (cumul des 90 jours, hors marque). Choix prudent : 200. À 2 % de taux de clic
 * (positions 9-10), 100 impressions ne donnent que 2 clics attendus (erreur relative de l'ordre de 70 %) ; 200 la ramènent vers 50 %,
 * que le lissage entre positions voisines réduit encore. Plus bas, une poignée de clics suffirait à déformer la courbe.
 */
export const MIN_IMPRESSIONS_PER_POSITION = 200;

/** Impressions « fictives » au taux standard ajoutées à chaque position calibrée (léger retour vers la courbe standard). */
export const PRIOR_IMPRESSIONS = 50;

/** Plafond du poids d'une position dans le lissage : au-delà, une position voisine très vue n'écrase pas la position lissée. */
export const SMOOTHING_WEIGHT_CAP = 1000;

/** Poids relatif d'une position voisine (±1) dans le lissage (la position elle-même pèse 1). */
export const NEIGHBOUR_KERNEL = 0.25;

/** Poids (en impressions) d'une position restée standard dans la régression isotone : très faible face aux positions mesurées. */
export const STANDARD_WEIGHT = 10;

/** Une ligne Search Console déjà agrégée ou brute : requête (minuscules), appareil (DESKTOP | MOBILE | TABLET), position moyenne. */
export interface CtrSampleRow {
  query: string;
  device: string;
  position: number;
  clicks: number;
  impressions: number;
}

export interface CalibratedCurve {
  /** 20 taux de clic (fraction 0..1), indice 0 = position 1 ; décroissants. */
  points: number[];
  /** Impressions des positions calibrées (hors marque). 0 = courbe standard. */
  sampleImpressions: number;
  /** Nombre de positions (1 à 20) calibrées sur les données du site. */
  calibratedPositions: number;
}

// ─────────────────────────────────────────────────────────────
// Termes de marque
// ─────────────────────────────────────────────────────────────

/** Minuscules, sans accents, espaces repliés. */
export function foldBrandText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** `Site.brandTerms` (JSON, tableau de textes) : JSON illisible, autre chose qu'un tableau ou null = aucun terme. Termes repliés, sans vide ni doublon. */
export function parseBrandTerms(raw: string | null | undefined): string[] {
  if (typeof raw !== "string" || raw.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out = new Set<string>();
  for (const t of parsed) if (typeof t === "string" && foldBrandText(t) !== "") out.add(foldBrandText(t));
  return [...out];
}

/** La requête contient-elle un terme de marque (termes déjà repliés par `parseBrandTerms`) ? */
export function isBrandQuery(query: string, foldedTerms: readonly string[]): boolean {
  if (foldedTerms.length === 0) return false;
  const q = foldBrandText(query);
  return foldedTerms.some((t) => q.includes(t));
}

// ─────────────────────────────────────────────────────────────
// Agrégation par position
// ─────────────────────────────────────────────────────────────

export interface PositionBuckets {
  /** Indice 0 = position 1. */
  clicks: number[];
  impressions: number[];
}

/** Position arrondie de 1 à 20 ; null hors bornes (≥ 20,5 ou < 0,5) ou non numérique. */
export function curvePositionOf(position: number): number | null {
  if (!Number.isFinite(position)) return null;
  const p = Math.round(position);
  return p >= 1 && p <= CTR_CURVE_POSITIONS ? p : null;
}

function deviceMatches(device: CtrCurveDevice, rowDevice: string): boolean {
  if (device === "all") return true;
  return rowDevice.toUpperCase() === (device === "desktop" ? "DESKTOP" : "MOBILE");
}

/** Clics et impressions par position arrondie (1 à 20), pour un appareil, requêtes de marque exclues. */
export function bucketsByPosition(rows: readonly CtrSampleRow[], device: CtrCurveDevice, foldedBrandTerms: readonly string[] = []): PositionBuckets {
  const clicks = new Array<number>(CTR_CURVE_POSITIONS).fill(0);
  const impressions = new Array<number>(CTR_CURVE_POSITIONS).fill(0);
  const brandCache = new Map<string, boolean>();
  for (const r of rows) {
    if (!deviceMatches(device, r.device)) continue;
    const p = curvePositionOf(r.position);
    const imp = Number.isFinite(r.impressions) ? Math.max(0, r.impressions) : 0;
    if (p === null || imp <= 0) continue;
    let brand = brandCache.get(r.query);
    if (brand === undefined) {
      brand = isBrandQuery(r.query, foldedBrandTerms);
      brandCache.set(r.query, brand);
    }
    if (brand) continue;
    const clk = Number.isFinite(r.clicks) ? Math.min(Math.max(0, r.clicks), imp) : 0;
    clicks[p - 1] += clk;
    impressions[p - 1] += imp;
  }
  return { clicks, impressions };
}

// ─────────────────────────────────────────────────────────────
// Calibration
// ─────────────────────────────────────────────────────────────

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/**
 * Régression isotone pondérée, DÉCROISSANTE au sens large (algorithme « pool adjacent violators ») : la suite décroissante la plus
 * proche des valeurs au sens des moindres carrés pondérés. Poids nuls ou négatifs ramenés à un poids minime.
 */
export function isotonicDecreasing(values: readonly number[], weights: readonly number[]): number[] {
  const blocks: { sum: number; weight: number; count: number }[] = [];
  values.forEach((v, i) => {
    const w = weights[i] > 0 ? weights[i] : 1e-9;
    blocks.push({ sum: v * w, weight: w, count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const prev = blocks[blocks.length - 2];
      if (prev.sum / prev.weight >= last.sum / last.weight) break;
      prev.sum += last.sum;
      prev.weight += last.weight;
      prev.count += last.count;
      blocks.pop();
    }
  });
  const out: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.count; k++) out.push(b.sum / b.weight);
  return out;
}

/** Courbe calibrée à partir des clics et impressions par position (voir l'en-tête pour la méthode). */
export function calibrateCurve(buckets: PositionBuckets): CalibratedCurve {
  const standard = standardCurvePoints();
  const n = CTR_CURVE_POSITIONS;
  const calibrated = buckets.impressions.map((imp) => imp >= MIN_IMPRESSIONS_PER_POSITION);
  const calibratedPositions = calibrated.filter(Boolean).length;
  if (calibratedPositions === 0) return { points: standard, sampleImpressions: 0, calibratedPositions: 0 };

  // Rapport au standard, avec léger retour vers le standard.
  const ratio = standard.map((s, i) => {
    if (!calibrated[i]) return 1;
    const imp = buckets.impressions[i];
    const observed = (buckets.clicks[i] + PRIOR_IMPRESSIONS * s) / (imp + PRIOR_IMPRESSIONS);
    return observed / s;
  });
  const smoothWeight = (i: number): number => Math.min(buckets.impressions[i], SMOOTHING_WEIGHT_CAP);

  const values: number[] = [];
  const weights: number[] = [];
  let sampleImpressions = 0;
  for (let i = 0; i < n; i++) {
    if (!calibrated[i]) {
      values.push(standard[i]);
      weights.push(STANDARD_WEIGHT);
      continue;
    }
    let num = 0;
    let den = 0;
    for (let j = Math.max(0, i - 1); j <= Math.min(n - 1, i + 1); j++) {
      if (!calibrated[j]) continue;
      const w = (j === i ? 1 : NEIGHBOUR_KERNEL) * smoothWeight(j);
      num += w * ratio[j];
      den += w;
    }
    values.push(clamp01((den > 0 ? num / den : ratio[i]) * standard[i]));
    weights.push(buckets.impressions[i]);
    sampleImpressions += buckets.impressions[i];
  }

  const points = isotonicDecreasing(values, weights).map((v) => round6(clamp01(v)));
  return { points, sampleImpressions: Math.round(sampleImpressions), calibratedPositions };
}

/** Courbes des trois appareils à partir des mêmes lignes (`all` compte aussi les tablettes). `brandTerms` : déjà repliés (`parseBrandTerms`). */
export function calibrateCurves(rows: readonly CtrSampleRow[], foldedBrandTerms: readonly string[] = []): Record<CtrCurveDevice, CalibratedCurve> {
  return {
    all: calibrateCurve(bucketsByPosition(rows, "all", foldedBrandTerms)),
    desktop: calibrateCurve(bucketsByPosition(rows, "desktop", foldedBrandTerms)),
    mobile: calibrateCurve(bucketsByPosition(rows, "mobile", foldedBrandTerms)),
  };
}

/**
 * Courbe à utiliser pour une série de relevés (appareil `mobile` ou `desktop`) : celle de l'appareil si elle est calibrée, sinon
 * celle de tous les appareils si elle l'est, sinon null (= courbe standard).
 */
export function curveForRankDevice<T extends { calibrated: boolean }>(curves: Partial<Record<CtrCurveDevice, T>> | null | undefined, device: "mobile" | "desktop"): T | null {
  if (!curves) return null;
  const own = curves[device];
  if (own?.calibrated) return own;
  const all = curves.all;
  return all?.calibrated ? all : null;
}

/** `SeoCtrCurve.points` (JSON) : 20 nombres entre 0 et 1, sinon null (JSON illisible compris). */
export function parseCurvePoints(raw: string | null | undefined): number[] | null {
  if (typeof raw !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return isValidCurvePoints(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
