/**
 * Analyse d'une réponse PageSpeed Insights v5 (runPagespeed) en données de lecture : CrUX, laboratoire, recommandations.
 *
 * À CONFIRMER au premier appel réel : la forme exacte de la réponse est écrite d'après la documentation de Google et des
 * fixtures faites à la main. L'analyse est volontairement défensive : aucun champ n'est supposé présent, aucune exception
 * ne sort, un champ inattendu donne `null`.
 */
import type { CruxData, LabData, SpeedRecommendation } from "../audit/types-speed";
import { localizeAudit } from "./recommendations-fr";
import type { ParsedPagespeed } from "./types";

/** Nombre maximal de recommandations conservées. */
export const MAX_RECOMMENDATIONS = 10;

/** Un diagnostic sans gain chiffré n'est retenu que s'il est sous ce score (0..1). */
const DIAGNOSTIC_SCORE_MAX = 0.9;
/** Longueur maximale du motif d'échec Lighthouse repris dans le message. */
const ERROR_DETAIL_MAX = 160;
const ERROR_INVALID = "La réponse de PageSpeed Insights est illisible ou ne contient aucune mesure exploitable.";
const NON_MEASURED_MODES = new Set(["notApplicable", "informative", "manual", "error"]);
const EXCLUDED_GROUPS = new Set(["metrics", "hidden", "budgets"]);

type Obj = Record<string, unknown>;

function asObj(v: unknown): Obj | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;
}

function asNum(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function round(v: number, decimals = 0): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

function percentileOf(metrics: Obj, ...ids: string[]): number | null {
  for (const id of ids) {
    const p = asNum(asObj(metrics[id])?.percentile);
    if (p !== null && p >= 0) return p;
  }
  return null;
}

/** Extrait les trois métriques d'un bloc `loadingExperience`. Retourne null si aucune n'est exploitable. */
function readCrux(block: unknown, scope: CruxData["scope"]): CruxData | null {
  const metrics = asObj(asObj(block)?.metrics);
  if (!metrics) return null;
  const lcp = percentileOf(metrics, "LARGEST_CONTENTFUL_PAINT_MS");
  const inp = percentileOf(metrics, "INTERACTION_TO_NEXT_PAINT", "EXPERIMENTAL_INTERACTION_TO_NEXT_PAINT");
  const clsRaw = percentileOf(metrics, "CUMULATIVE_LAYOUT_SHIFT_SCORE");
  if (lcp === null && inp === null && clsRaw === null) return null;
  return {
    lcpMs: lcp === null ? null : round(lcp),
    inpMs: inp === null ? null : round(inp),
    cls: clsRaw === null ? null : round(clsRaw / 100, 3), // Google renvoie le CLS multiplié par 100
    scope,
  };
}

function auditNumeric(audits: Obj, id: string): number | null {
  return asNum(asObj(audits[id])?.numericValue);
}

/** Message français sans secret à partir de `runtimeError` : code en majuscules et message nettoyé, tronqué. */
function runtimeErrorMessage(runtimeError: Obj | null): string {
  const base = "Lighthouse n'a pas pu mesurer cette page";
  if (!runtimeError) return `${base}.`;
  const code = typeof runtimeError.code === "string" && /^[A-Z0-9_]{1,60}$/.test(runtimeError.code) ? runtimeError.code : null;
  let msg = typeof runtimeError.message === "string" ? runtimeError.message : "";
  msg = msg
    .replace(/https?:\/\/\S+/gi, "[adresse]")
    .replace(/\b(key|api_?key|token|secret)=\S+/gi, "$1=[masqué]")
    .replace(/\s+/g, " ")
    .trim();
  if (msg.length > ERROR_DETAIL_MAX) msg = `${msg.slice(0, ERROR_DETAIL_MAX - 1).trimEnd()}…`;
  const detail = [code, msg].filter(Boolean).join(" : ");
  return detail ? `${base} : ${detail}` : `${base}.`;
}

function readLab(lighthouse: Obj | null): { lab: LabData | null; error: string | null } {
  if (!lighthouse) return { lab: null, error: "Lighthouse n'a pas pu mesurer cette page : aucun résultat de laboratoire n'a été renvoyé." };
  const runtimeError = asObj(lighthouse.runtimeError);
  if (runtimeError) return { lab: null, error: runtimeErrorMessage(runtimeError) };
  const audits = asObj(lighthouse.audits) ?? {};
  const rawScore = asNum(asObj(asObj(asObj(lighthouse.categories)?.performance))?.score);
  if (rawScore === null) return { lab: null, error: runtimeErrorMessage(null) };
  const lcp = auditNumeric(audits, "largest-contentful-paint");
  const cls = auditNumeric(audits, "cumulative-layout-shift");
  const tbt = auditNumeric(audits, "total-blocking-time");
  return {
    lab: {
      score: round(rawScore * 100),
      lcpMs: lcp === null ? null : round(lcp),
      cls: cls === null ? null : round(cls, 3),
      tbtMs: tbt === null ? null : round(tbt),
    },
    error: null,
  };
}

type Candidate = { rec: SpeedRecommendation; hasGain: boolean; score: number };

function readRecommendations(lighthouse: Obj | null): SpeedRecommendation[] {
  const audits = asObj(lighthouse?.audits);
  if (!audits) return [];
  // Audits de performance : ceux référencés par la catégorie (hors métriques, masqués et budgets), si elle est présente.
  const refs = asObj(asObj(lighthouse?.categories)?.performance)?.auditRefs;
  let allowed: Set<string> | null = null;
  if (Array.isArray(refs)) {
    allowed = new Set();
    for (const r of refs) {
      const ref = asObj(r);
      if (!ref || typeof ref.id !== "string") continue;
      if (typeof ref.group === "string" && EXCLUDED_GROUPS.has(ref.group)) continue;
      allowed.add(ref.id);
    }
  }
  const candidates: Candidate[] = [];
  for (const [id, raw] of Object.entries(audits)) {
    const audit = asObj(raw);
    if (!audit || (allowed && !allowed.has(id))) continue;
    const score = asNum(audit.score);
    if (score === 1) continue;
    const mode = typeof audit.scoreDisplayMode === "string" ? audit.scoreDisplayMode : "";
    const details = asObj(audit.details);
    let ms = asNum(details?.overallSavingsMs);
    const bytes = asNum(details?.overallSavingsBytes);
    if (!(ms !== null && ms > 0)) {
      // Repli : gain estimé sur les métriques (LCP / TBT) donné par Google.
      const savings = asObj(audit.metricSavings);
      const fromMetrics = [asNum(savings?.LCP), asNum(savings?.TBT)].filter((n): n is number => n !== null && n > 0);
      ms = fromMetrics.length > 0 ? Math.max(...fromMetrics) : null;
    }
    const msOk = ms !== null && ms > 0;
    const bytesOk = bytes !== null && bytes > 0;
    const hasGain = msOk || bytesOk;
    if (!hasGain) {
      // Diagnostic sans gain chiffré : seulement s'il est mesuré et mal noté ; une « opportunité » sans gain n'en est pas une.
      if (NON_MEASURED_MODES.has(mode) || details?.type === "opportunity") continue;
      if (score === null || score >= DIAGNOSTIC_SCORE_MAX) continue;
    }
    const title = typeof audit.title === "string" ? audit.title : null;
    const localized = localizeAudit(id, title);
    candidates.push({
      hasGain,
      score: score ?? 0,
      rec: {
        id,
        title: localized.title,
        description: localized.description,
        estimatedGain: { ms: msOk ? round(ms as number) : null, bytes: bytesOk ? round(bytes as number) : null },
      },
    });
  }
  candidates.sort((a, b) => {
    if (a.hasGain !== b.hasGain) return a.hasGain ? -1 : 1;
    if (a.hasGain) {
      const dm = (b.rec.estimatedGain.ms ?? -1) - (a.rec.estimatedGain.ms ?? -1);
      if (dm !== 0) return dm;
      const db = (b.rec.estimatedGain.bytes ?? -1) - (a.rec.estimatedGain.bytes ?? -1);
      if (db !== 0) return db;
    } else if (a.score !== b.score) {
      return a.score - b.score;
    }
    return a.rec.id < b.rec.id ? -1 : a.rec.id > b.rec.id ? 1 : 0;
  });
  return candidates.slice(0, MAX_RECOMMENDATIONS).map((c) => c.rec);
}

/** Analyse le corps JSON d'une réponse PageSpeed Insights v5. Ne lève jamais d'exception. */
export function parsePagespeedResponse(body: unknown): ParsedPagespeed {
  const empty: ParsedPagespeed = { crux: null, lab: null, recommendations: [], error: ERROR_INVALID };
  try {
    const root = asObj(body);
    if (!root || !("lighthouseResult" in root || "loadingExperience" in root || "originLoadingExperience" in root)) return empty;
    // Quand Google manque de données pour l'URL, `loadingExperience` contient déjà les métriques de
    // l'origine, avec `origin_fallback: true` : la portée est alors « ORIGINE ». Pas de mélange.
    const fallback = asObj(root.loadingExperience)?.origin_fallback === true;
    const crux =
      readCrux(root.loadingExperience, fallback ? "ORIGINE" : "URL") ?? readCrux(root.originLoadingExperience, "ORIGINE");
    const lighthouse = asObj(root.lighthouseResult);
    const { lab, error } = readLab(lighthouse);
    return { crux, lab, recommendations: lab ? readRecommendations(lighthouse) : [], error };
  } catch {
    return empty;
  }
}
