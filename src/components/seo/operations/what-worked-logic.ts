/** Logique pure de la vue « Ce qui a marché » : textes des cellules, jeu de démonstration (testés, sans React). */
import { buildEffectsBilan, type EffectsBilan, type HorizonResult, type OutcomeRowInput, type Verdict } from "@/lib/seo/operations/effets-bilan";
import { formatCount, formatLongDate, formatPosition, formatSignedPercent } from "@/components/seo/ui/format";

export const CAUTION_TEXT = "Ces comparaisons avant / après ne prouvent pas à elles seules qu'une action est la cause du changement.";
export const EMPTY_TEXT = "Aucune mesure d'effet pour le moment. Les effets sont mesurés 7, 28 et 56 jours après l'application d'une action.";

const ARROW = " → ";
const DASH = "—";

/** « avant → après », ou un tiret tant que l'une des deux valeurs manque. */
export function beforeAfter(before: number | null, after: number | null, fmt: (v: number | null) => string): string {
  if (before === null || after === null) return DASH;
  return `${fmt(before)}${ARROW}${fmt(after)}`;
}

const dayOf = (iso: string | null): string => (iso ? formatLongDate(iso.slice(0, 10)) : DASH);

/** Libellé de l'état de la mesure d'un horizon. */
export function horizonStatusText(h: HorizonResult): string {
  if (h.status === "MEASURED") return h.measuredAt ? `Mesurée le ${dayOf(h.measuredAt)}` : "Mesurée";
  if (h.status === "INSUFFICIENT") return "Données insuffisantes";
  return h.dueAt ? `Attendue le ${dayOf(h.dueAt)}` : "Pas encore programmée";
}

export interface HorizonCells {
  horizon: string;
  status: string;
  clicks: string;
  impressions: string;
  position: string;
  clickChange: string;
  control: string;
}

export function horizonCells(h: HorizonResult): HorizonCells {
  const hasData = h.status === "MEASURED" || h.status === "INSUFFICIENT";
  return {
    horizon: `J+${h.horizonDays}`,
    status: horizonStatusText(h),
    clicks: hasData ? beforeAfter(h.clicksBefore, h.clicksAfter, formatCount) : DASH,
    impressions: hasData ? beforeAfter(h.impressionsBefore, h.impressionsAfter, formatCount) : DASH,
    position: hasData ? beforeAfter(h.positionBefore, h.positionAfter, formatPosition) : DASH,
    clickChange: hasData && h.clickChange !== null ? formatSignedPercent(h.clickChange, 0) : DASH,
    control: hasData && h.controlClickChange !== null ? formatSignedPercent(h.controlClickChange, 0) : DASH,
  };
}

export const VERDICT_TONE: Record<Verdict, string> = {
  POSITIVE: "border-emerald-600/40 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
  NEUTRAL: "border-border bg-muted text-foreground",
  NEGATIVE: "border-red-600/40 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200",
  TOO_EARLY: "border-amber-600/40 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
};

export function medianText(value: number | null): string {
  return value === null ? "Aucune mesure exploitable" : formatSignedPercent(value, 0);
}

/** Phrase lue par les lecteurs d'écran en tête de la synthèse. */
export function summarySentence(bilan: EffectsBilan): string {
  const n = bilan.actions.length;
  const count = (v: Verdict) => bilan.actions.filter((a) => a.verdict === v).length;
  return `${n} action${n > 1 ? "s" : ""} appliquée${n > 1 ? "s" : ""} : ${count("POSITIVE")} à effet positif probable, ${count("NEUTRAL")} neutre${count("NEUTRAL") > 1 ? "s" : ""}, ${count("NEGATIVE")} à effet négatif probable, ${count("TOO_EARLY")} trop tôt pour le dire.`;
}

const row = (horizonDays: number, state: string, a: Record<string, unknown>): OutcomeRowInput => ({
  horizonDays,
  state,
  dueAt: "2026-11-20T00:00:00.000Z",
  measuredAt: "2026-11-21T00:00:00.000Z",
  assessment: JSON.stringify({ state, ...a }),
});
const waiting = (horizonDays: number, dueAt: string): OutcomeRowInput => ({ horizonDays, state: "WAITING", dueAt, measuredAt: null, assessment: null });

/** Jeu de démonstration cohérent (fictif) : un effet positif, un neutre, un négatif, une action trop récente. */
export function demoBilan(): EffectsBilan {
  const rows: Array<[string, string, string, string | null, OutcomeRowInput[]]> = [
    ["d1", "Réécrire le titre et la description de la page Tarifs", "CODE", "https://exemple.fr/tarifs", [
      row(7, "NO_OBSERVED_EFFECT", { baseline: { clicks: 40, impressions: 900, position: 9.2 }, observed: { clicks: 43, impressions: 950, position: 8.8 }, clickChange: 0.07, controlClickChange: 0.02 }),
      row(28, "BENEFIT", { baseline: { clicks: 160, impressions: 3600, position: 9.2 }, observed: { clicks: 214, impressions: 4300, position: 6.9 }, clickChange: 0.34, controlClickChange: 0.04 }),
      waiting(56, "2026-12-30T00:00:00.000Z"),
    ]],
    ["d2", "Ajouter des liens internes vers la page Contact", "CODE", "https://exemple.fr/contact", [
      row(7, "NO_OBSERVED_EFFECT", { baseline: { clicks: 30, impressions: 400, position: 12 }, observed: { clicks: 31, impressions: 410, position: 11.8 }, clickChange: 0.03, controlClickChange: 0.01 }),
      row(28, "NO_OBSERVED_EFFECT", { baseline: { clicks: 120, impressions: 1700, position: 12 }, observed: { clicks: 126, impressions: 1760, position: 11.5 }, clickChange: 0.05, controlClickChange: 0.03 }),
      waiting(56, "2026-12-30T00:00:00.000Z"),
    ]],
    ["d3", "Fusionner deux articles proches du blog", "CODE", "https://exemple.fr/blog/guide", [
      row(7, "DEGRADATION", { baseline: { clicks: 50, impressions: 800, position: 7 }, observed: { clicks: 30, impressions: 700, position: 9 }, clickChange: -0.4, controlClickChange: 0.0 }),
      row(28, "DEGRADATION", { baseline: { clicks: 200, impressions: 3200, position: 7 }, observed: { clicks: 130, impressions: 2800, position: 9.4 }, clickChange: -0.35, controlClickChange: 0.02 }),
      waiting(56, "2026-12-30T00:00:00.000Z"),
    ]],
    ["d4", "Publier un brouillon d'article sur la facturation", "WORDPRESS_DRAFT", "https://exemple.fr/blog/facturation", [
      waiting(7, "2026-12-10T00:00:00.000Z"), waiting(28, "2026-12-31T00:00:00.000Z"), waiting(56, "2027-01-28T00:00:00.000Z"),
    ]],
  ];
  return buildEffectsBilan(
    rows.map(([recommendationId, title, kind, pageUrl, outcomes]) => ({ recommendationId, title, kind, pageUrl, outcomes })),
  );
}
