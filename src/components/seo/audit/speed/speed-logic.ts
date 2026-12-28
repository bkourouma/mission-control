/**
 * Logique pure du kit Vitesse : formatage, tons, répartition, gains, tri. Aucune dépendance React ni serveur.
 */
import {
  SPEED_DEVICES,
  VITAL_THRESHOLDS,
  rateVital,
  type CruxScope,
  type PageSpeedReading,
  type SpeedDevice,
  type SpeedRecommendation,
  type VitalMetric,
  type VitalRating,
} from "@/lib/seo/audit/types-speed";
import { DASH, formatCount, formatDecimal } from "@/components/seo/ui/format";
import type { Tone } from "../tones";

const NBSP = "\u00a0";

const isNum = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Valeur lisible d'une mesure : LCP « 2,4 s », INP et TBT « 180 ms », CLS « 0,08 », note « 87 ». Absente : « — ». */
export function formatVital(metric: VitalMetric, value: number | null | undefined): string {
  if (!isNum(value)) return DASH;
  switch (metric) {
    case "lcp":
      return `${formatDecimal(value / 1000, 1)}${NBSP}s`;
    case "inp":
    case "tbt":
      return `${formatCount(value)}${NBSP}ms`;
    case "cls":
      return formatDecimal(value, 2);
    case "labScore":
      return formatCount(value);
  }
}

export type VitalToneName = Extract<Tone, "good" | "warn" | "bad">;

/** Bon → good, à améliorer → warn, mauvais → bad. */
export function vitalTone(rating: VitalRating): VitalToneName {
  return rating === "good" ? "good" : rating === "needs-improvement" ? "warn" : "bad";
}

/** Couleurs de la note de laboratoire : les jetons du thème (mauvais 0-49, à améliorer 50-89, bon 90-100). */
export const LAB_SCORE_COLORS: Record<VitalRating, string> = {
  poor: "var(--urgent)",
  "needs-improvement": "var(--high)",
  good: "var(--ok)",
};

/** Tranche de la note labo (0-100), dérivée des seuils officiels. */
export function labScoreRating(score: number): VitalRating {
  return rateVital("labScore", Math.max(0, Math.min(100, score)));
}

/** Couleur de la note labo. */
export function labScoreColor(score: number): string {
  return LAB_SCORE_COLORS[labScoreRating(score)];
}

/** Noms en clair des mesures, partagés par la vue d'ensemble du site et l'audit. */
export const VITAL_PLAIN_NAMES: Record<VitalMetric, string> = {
  lcp: "Affichage",
  inp: "Réactivité",
  cls: "Stabilité",
  tbt: "Blocage",
  labScore: "Note labo",
};

const QUOTA_REACHED =
  "La limite de mesures gratuites de Google est atteinte : la série reprendra plus tard. Votre prestataire technique peut ajouter la clé PageSpeed pour l'élargir.";

/** Messages exacts de `lib/seo/speed/pagespeed-client.ts` qui parlent aux développeurs, et leur version en clair. */
const PLAIN_SPEED_MESSAGES: ReadonlyMap<string, string> = new Map([
  [
    "Le quota PageSpeed est atteint. Renseignez la variable d'environnement PAGESPEED_API_KEY du serveur pour obtenir un quota plus large ; la série reprendra plus tard.",
    QUOTA_REACHED,
  ],
  [
    "Aucune clé PageSpeed n'est renseignée : les mesures fonctionnent, mais avec un quota réduit. Pour l'élargir, renseignez la variable d'environnement PAGESPEED_API_KEY du serveur.",
    "Aucune clé PageSpeed n'est renseignée : les mesures fonctionnent, mais leur nombre est limité. Votre prestataire technique peut ajouter cette clé.",
  ],
  ["La réponse de PageSpeed est illisible (corps non JSON).", "La réponse de PageSpeed est illisible."],
]);

/** Message de mesure lisible par un non-spécialiste. Seuls les messages reconnus en entier sont reformulés (origine en console). */
export function plainSpeedMessage(message: string): string {
  const plain = PLAIN_SPEED_MESSAGES.get(message);
  if (plain === undefined) return message;
  console.warn("[vitesse] message d'origine :", message);
  return plain;
}

/** Portée des données CrUX en clair. */
export function scopeLabel(scope: CruxScope): string {
  return scope === "URL" ? "Page" : "Site entier (origine)";
}

export type SpeedDistribution = {
  good: number;
  needsImprovement: number;
  poor: number;
  /** Pages sans donnée exploitable : ni données CrUX ni note de laboratoire. */
  none: number;
  total: number;
};

const SEVERITY: Record<VitalRating, number> = { good: 0, "needs-improvement": 1, poor: 2 };

/** Pire des trois mesures CrUX disponibles d'une page ; null sans aucune donnée. */
export function worstCruxRating(reading: PageSpeedReading): VitalRating | null {
  const crux = reading.crux;
  if (!crux) return null;
  const ratings: VitalRating[] = [];
  if (isNum(crux.lcpMs)) ratings.push(rateVital("lcp", crux.lcpMs));
  if (isNum(crux.inpMs)) ratings.push(rateVital("inp", crux.inpMs));
  if (isNum(crux.cls)) ratings.push(rateVital("cls", crux.cls));
  if (ratings.length === 0) return null;
  return ratings.reduce((worst, r) => (SEVERITY[r] > SEVERITY[worst] ? r : worst));
}

export type PageRating = { rating: VitalRating | null; source: "crux" | "lab" | null };

/**
 * Règle unique de notation d'une page : la pire des notes CrUX disponibles (LCP, INP, CLS) ; à défaut, la note de
 * laboratoire (note de performance) ; à défaut, aucune note. Même règle que `rateReading` côté serveur.
 */
export function ratePageReading(reading: PageSpeedReading): PageRating {
  const crux = worstCruxRating(reading);
  if (crux !== null) return { rating: crux, source: "crux" };
  const score = reading.lab?.score;
  if (isNum(score)) return { rating: labScoreRating(score), source: "lab" };
  return { rating: null, source: null };
}

/** Combien de pages sont bonnes, à améliorer, mauvaises, ou sans donnée (ni visiteurs réels ni laboratoire). */
export function distributionOf(readings: PageSpeedReading[]): SpeedDistribution {
  const out: SpeedDistribution = { good: 0, needsImprovement: 0, poor: 0, none: 0, total: readings.length };
  for (const reading of readings) {
    const { rating } = ratePageReading(reading);
    if (rating === null) out.none += 1;
    else if (rating === "good") out.good += 1;
    else if (rating === "needs-improvement") out.needsImprovement += 1;
    else out.poor += 1;
  }
  return out;
}

/** Part de bonnes pages (0..1) = bonnes ÷ pages notées ; null sans page notée. */
export function goodShareOf(d: SpeedDistribution): number | null {
  const rated = d.good + d.needsImprovement + d.poor;
  return rated > 0 ? d.good / rated : null;
}

/** Échelle visuelle d'une mesure : l'axe va jusqu'à 1,5 fois le seuil « mauvais ». Note labo : 0-100. */
export function scaleMax(metric: VitalMetric): number {
  return metric === "labScore" ? 100 : VITAL_THRESHOLDS[metric].poor * 1.5;
}

/** Largeurs (en %) des trois segments bon / à améliorer / mauvais de l'échelle. */
export function scaleSegments(metric: Exclude<VitalMetric, "labScore">): { good: number; mid: number; poor: number } {
  const { good, poor } = VITAL_THRESHOLDS[metric];
  const max = scaleMax(metric);
  const g = (good / max) * 100;
  const m = ((poor - good) / max) * 100;
  return { good: g, mid: m, poor: 100 - g - m };
}

/** Position (0-100 %) du repère de la valeur sur l'échelle, bornée. */
export function scalePosition(metric: VitalMetric, value: number): number {
  return Math.max(0, Math.min(100, (value / scaleMax(metric)) * 100));
}

/** Gain estimé en clair : « gain estimé : 1,2 s », « gain estimé : 340 Ko », les deux, ou « — ». */
export function formatGain(gain: { ms: number | null; bytes: number | null }): string {
  const parts: string[] = [];
  if (isNum(gain.ms) && gain.ms > 0) {
    parts.push(gain.ms >= 1000 ? `${formatDecimal(gain.ms / 1000, 1)}${NBSP}s` : `${formatCount(gain.ms)}${NBSP}ms`);
  }
  if (isNum(gain.bytes) && gain.bytes > 0) {
    const ko = gain.bytes / 1024;
    parts.push(ko >= 1024 ? `${formatDecimal(ko / 1024, 1)}${NBSP}Mo` : `${formatCount(Math.max(1, Math.round(ko)))}${NBSP}Ko`);
  }
  return parts.length === 0 ? DASH : `gain estimé : ${parts.join(" et ")}`;
}

const gainOf = (v: number | null): number => (isNum(v) ? v : 0);

/** Tri par gain décroissant (millisecondes, puis octets). Ne modifie pas la liste reçue ; stable. */
export function sortRecommendations(list: SpeedRecommendation[]): SpeedRecommendation[] {
  return list
    .map((rec, index) => ({ rec, index }))
    .sort(
      (a, b) =>
        gainOf(b.rec.estimatedGain.ms) - gainOf(a.rec.estimatedGain.ms) ||
        gainOf(b.rec.estimatedGain.bytes) - gainOf(a.rec.estimatedGain.bytes) ||
        a.index - b.index,
    )
    .map((x) => x.rec);
}

/** Coupe un conseil long à la limite d'un mot : { head, tail }, tail vide si le texte tient. */
export function splitDescription(text: string, max = 160): { head: string; tail: string } {
  const clean = text.trim();
  if (clean.length <= max) return { head: clean, tail: "" };
  const cut = clean.lastIndexOf(" ", max);
  const at = cut > max / 2 ? cut : max;
  return { head: clean.slice(0, at).trimEnd(), tail: clean.slice(at).trimStart() };
}

/** Chemin court d'une adresse : « /blog/article?p=2 » ; « / » pour l'accueil. */
export function shortUrlPath(url: string): string {
  try {
    const u = new URL(url);
    const path = `${u.pathname}${u.search}`;
    return path === "" ? "/" : path;
  } catch {
    const trimmed = url.trim();
    if (trimmed === "") return "/";
    return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  }
}

/** Appareil voisin selon la touche clavier (flèches, Début, Fin) ; null pour toute autre touche. */
export function deviceAfterKey(current: SpeedDevice, key: string): SpeedDevice | null {
  const index = SPEED_DEVICES.indexOf(current);
  const n = SPEED_DEVICES.length;
  if (key === "ArrowRight" || key === "ArrowDown") return SPEED_DEVICES[(index + 1) % n];
  if (key === "ArrowLeft" || key === "ArrowUp") return SPEED_DEVICES[(index - 1 + n) % n];
  if (key === "Home") return SPEED_DEVICES[0];
  if (key === "End") return SPEED_DEVICES[n - 1];
  return null;
}

const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"] as const;

/**
 * Date de mesure AAAA-MM-JJ au format français long (« 21 octobre 2026 », « 1er mars 2026 »).
 * Calcul sans fuseau horaire ; une valeur illisible (ou une date inexistante) est renvoyée telle quelle.
 */
export function formatMeasureDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (month < 1 || month > 12 || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return iso;
  return `${day === 1 ? "1er" : day} ${MOIS_FR[month - 1]} ${year}`;
}
