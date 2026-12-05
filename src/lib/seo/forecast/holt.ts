/**
 * Lissage exponentiel de Holt à tendance amortie (logique PURE, sans Prisma).
 *
 *   prévision à un pas : ŷ(t) = l(t-1) + φ·b(t-1)
 *   niveau : l(t) = α·y(t) + (1-α)·(l(t-1) + φ·b(t-1))
 *   tendance : b(t) = β·(l(t) - l(t-1)) + (1-β)·φ·b(t-1)
 *   prévision à h pas : l + (φ + φ² + ... + φ^h)·b   (la tendance s'amortit, la courbe se stabilise)
 *
 * Initialisation : l(0) = y(0), b(0) = pente moyenne des 4 premiers écarts.
 * Paramètres : recherche exhaustive et déterministe sur une petite grille (α, β, φ) qui minimise la somme des carrés
 * des erreurs de prévision à un pas ; à égalité, la première combinaison de la grille l'emporte.
 * Intervalle ~80 % : écart-type quadratique σ des erreurs à un pas × 1,2816 × sqrt(h) (il s'élargit avec l'horizon).
 * Aucune valeur négative : valeur centrale et bornes sont ramenées à 0.
 */

export const MIN_WEEKS = 12;
export const HORIZON = 12;
/** Quantile 90 % de la loi normale : bande centrale à 80 %. */
export const Z80 = 1.2815515655446004;

export const ALPHAS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9] as const;
export const BETAS = [0.05, 0.1, 0.2, 0.3] as const;
export const PHIS = [0.8, 0.9, 0.95, 0.98] as const;

export interface HoltParams {
  alpha: number;
  beta: number;
  phi: number;
}

export interface HoltState {
  level: number;
  trend: number;
  /** Erreurs de prévision à un pas (y - ŷ), à partir de la 2e observation. */
  errors: number[];
  sse: number;
}

export interface HoltPoint {
  /** Nombre de pas depuis la dernière semaine observée (1 à `horizon`). */
  h: number;
  value: number;
  low: number;
  high: number;
}

export interface HoltResult {
  params: HoltParams;
  /** Écart-type quadratique des erreurs à un pas. */
  sigma: number;
  points: HoltPoint[];
}

/** Parcourt la série et renvoie l'état final et les erreurs à un pas. */
export function holtFit(values: readonly number[], p: HoltParams): HoltState {
  const k = Math.min(4, values.length - 1);
  let level = values[0];
  let trend = k > 0 ? (values[k] - values[0]) / k : 0;
  const errors: number[] = [];
  let sse = 0;
  for (let t = 1; t < values.length; t++) {
    const fc = level + p.phi * trend;
    const e = values[t] - fc;
    errors.push(e);
    sse += e * e;
    const prev = level;
    level = p.alpha * values[t] + (1 - p.alpha) * fc;
    trend = p.beta * (level - prev) + (1 - p.beta) * p.phi * trend;
  }
  return { level, trend, errors, sse };
}

/** Meilleurs paramètres de la grille (SSE minimale à un pas). */
export function chooseParams(values: readonly number[]): HoltParams {
  let best: HoltParams = { alpha: ALPHAS[0], beta: BETAS[0], phi: PHIS[0] };
  let bestSse = Infinity;
  for (const alpha of ALPHAS)
    for (const beta of BETAS)
      for (const phi of PHIS) {
        const { sse } = holtFit(values, { alpha, beta, phi });
        if (sse < bestSse - 1e-12) {
          bestSse = sse;
          best = { alpha, beta, phi };
        }
      }
  return best;
}

/** Prévision sur `horizon` semaines ; `null` sous 12 semaines d'historique ou si une valeur n'est pas finie. */
export function holtForecast(values: readonly number[], horizon: number = HORIZON): HoltResult | null {
  if (values.length < MIN_WEEKS || values.some((v) => !Number.isFinite(v))) return null;
  const params = chooseParams(values);
  const { level, trend, errors } = holtFit(values, params);
  const sigma = Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / Math.max(1, errors.length));
  const points: HoltPoint[] = [];
  let damp = 0;
  let pow = 1;
  for (let h = 1; h <= horizon; h++) {
    pow *= params.phi;
    damp += pow;
    const value = Math.max(0, level + damp * trend);
    const half = Z80 * sigma * Math.sqrt(h);
    points.push({ h, value, low: Math.max(0, value - half), high: value + half });
  }
  return { params, sigma, points };
}
