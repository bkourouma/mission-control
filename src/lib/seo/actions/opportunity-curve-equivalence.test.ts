/**
 * Équivalence : la lecture de la courbe de CTR par les fonctions partagées de `rank-ctr.ts` ne change aucun gain des Actions.
 * Les « anciennes » implémentations ci-dessous sont des COPIES FIGÉES du code d'avant le changement de courbe (référence indépendante),
 * sauf la branche du mot-clé suivi, qui recopie désormais les paliers de cible : ce test prouve la LECTURE DE LA COURBE ; la preuve des
 * paliers est dans `opportunity.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { computeOpportunity, ctrAtPosition, estimateGainClicks, parseCtrCurve } from "./opportunity";

const LEN = 20;
const OLD_DEFAULT: readonly number[] = Array.from({ length: LEN }, (_, i) => ctrAt(i + 1));

function oldParse(raw: string | null | undefined): number[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length < LEN) return null;
    const points = parsed.slice(0, LEN);
    if (!points.every((p) => typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= 1)) return null;
    return points as number[];
  } catch {
    return null;
  }
}

function oldCtrAt(curve: readonly number[] | null, position: number): number {
  if (!Number.isFinite(position)) return 0;
  const p = Math.round(position);
  if (p < 1) return 0;
  if (p <= LEN) {
    const c = curve && curve.length >= LEN ? curve : OLD_DEFAULT;
    return c[p - 1];
  }
  return ctrAt(p);
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Ancien gain des règles qui lisent la courbe (mêmes formules, ancienne lecture de la courbe). */
function oldGain(rule: string, r: Record<string, number | null>, curve: readonly number[] | null): number | null {
  const f = 30 / (num(r.periode_jours) ?? 28);
  const cur = (imp: number) => {
    const clicks = num(r.clics);
    if (clicks !== null && imp > 0) return Math.min(1, Math.max(0, clicks / imp));
    const pct = num(r.ctr_pct);
    return pct !== null ? Math.min(1, Math.max(0, pct / 100)) : 0;
  };
  const imp = num(r.impressions);
  const pos = num(r.position_moyenne);
  let g: number | null = null;
  if (rule === "striking-distance") {
    if (imp === null) return null;
    g = imp * (oldCtrAt(curve, num(r.position_visee) ?? 3) - cur(imp)) * f;
  } else if (rule === "low-ctr") {
    if (imp === null || pos === null) return null;
    g = imp * (oldCtrAt(curve, pos) - cur(imp)) * f;
  } else if (rule === "cannibalization") {
    if (imp === null || pos === null) return null;
    g = imp * (oldCtrAt(curve, Math.max(1, Math.round(pos) - 2)) - oldCtrAt(curve, pos)) * f;
  } else if (rule === "tracked-keyword-without-document") {
    const vol = num(r.volume_mensuel);
    if (vol === null) return null;
    const now = num(r.position_actuelle);
    // Cible par paliers sur la position arrondie (voir `trackedKeywordTargetPosition`) ; la courbe, elle, reste celle d'avant.
    const rounded = now === null ? null : Math.round(now);
    const target = rounded === null || rounded < 1 || rounded > 10 ? 10 : rounded >= 4 ? 3 : rounded >= 2 ? 1 : null;
    g = target === null ? 0 : vol * (oldCtrAt(curve, target) - (now === null ? 0 : oldCtrAt(curve, now)));
  } else return null;
  return Number.isFinite(g) && g > 0 ? g : 0;
}

const STANDARD = Array.from({ length: LEN }, (_, i) => ctrAt(i + 1));
// Courbes du site : point 20 volontairement BAS (0,0001) pour que le plafond de `ctrFromCurve` se verrait au-delà de 20.
const LOW_TAIL = Array.from({ length: LEN }, (_, i) => (i === LEN - 1 ? 0.0001 : 0.5 / (i + 1)));
const VALID = Array.from({ length: LEN }, (_, i) => 0.4 / (i + 1));
const LONG = [...VALID, 0.9, 0.9, 0.9]; // plus de 20 points
const INVALID_VALUE = [...VALID.slice(0, 19), 2];
const SHORT = VALID.slice(0, 19);
const RAW: Record<string, string | null> = {
  absente: null,
  vide: "",
  "json cassé": "pas du json",
  "objet": '{"a":1}',
  valide: JSON.stringify(VALID),
  "queue basse": JSON.stringify(LOW_TAIL),
  standard: JSON.stringify(STANDARD),
  "plus de 20 points": JSON.stringify(LONG),
  "plus de 20 points dont le 21e est invalide": JSON.stringify([...VALID, "x"]),
  "20 points dont un hors bornes": JSON.stringify(INVALID_VALUE),
  "20 points dont un texte": JSON.stringify([...VALID.slice(0, 19), "a"]),
  "19 points": JSON.stringify(SHORT),
  "20 points dont un null": JSON.stringify([...VALID.slice(0, 19), null]),
  "bornes 0 et 1": JSON.stringify([1, ...Array.from({ length: 19 }, () => 0)]),
};

const POSITIONS: (number | null)[] = [
  ...Array.from({ length: 20 }, (_, i) => i + 1),
  0, -3, 0.4, 0.5, 1.5, 2.49, 20.4, 20.5, 21, 30, 50, 50.6, 51, 100, 100.4, 101, 500, null, Number.NaN, Infinity, -Infinity,
];

describe("équivalence de la lecture de la courbe avec l'ancienne implémentation", () => {
  for (const [name, raw] of Object.entries(RAW)) {
    describe(`courbe ${name}`, () => {
      it("parseCtrCurve identique", () => {
        expect(parseCtrCurve(raw)).toEqual(oldParse(raw));
      });
      it("ctrAtPosition identique aux positions 1 à 20, au-delà, nulles et non finies", () => {
        const curve = parseCtrCurve(raw);
        for (const p of POSITIONS) {
          if (p === null) continue; // l'ancien code n'accepte qu'un nombre
          expect(ctrAtPosition(curve, p), `position ${p}`).toBe(oldCtrAt(oldParse(raw), p));
        }
      });
      it("gains identiques (estimateGainClicks et computeOpportunity), positions 1 à 20 et au-delà", () => {
        const curve = parseCtrCurve(raw);
        const oldCurve = oldParse(raw);
        for (const p of POSITIONS) {
          if (p === null) continue;
          const cases: [string, Record<string, number | null>][] = [
            ["striking-distance", { impressions: 4000, clics: 40, position_visee: p, periode_jours: 28 }],
            ["low-ctr", { impressions: 5000, clics: 10, position_moyenne: p, periode_jours: 30 }],
            ["cannibalization", { impressions: 3000, clics: 60, position_moyenne: p }],
            ["tracked-keyword-without-document", { volume_mensuel: 1200, position_actuelle: p }],
            ["tracked-keyword-without-document", { volume_mensuel: 1200, position_actuelle: null }],
          ];
          for (const [rule, r] of cases) {
            const expected = oldGain(rule, r, oldCurve);
            expect(estimateGainClicks(rule, r, curve), `${rule} position ${p}`).toBe(expected);
            const o = computeOpportunity({ rule, page: "/p", rationale: r }, { goals: [], curve });
            expect(o.gainClicks).toBe(expected === null ? null : Math.round(expected * 10) / 10);
          }
        }
      });
    });
  }

  it("ctrAtPosition avec une courbe passée à la main : de 20 points ou plus, invalide, trop courte, absente", () => {
    for (const curve of [null, SHORT, VALID, LOW_TAIL, LONG, INVALID_VALUE, [...VALID.slice(0, 19), Number.NaN]] as (number[] | null)[]) {
      for (const p of POSITIONS) {
        if (p === null) continue;
        const a = ctrAtPosition(curve, p);
        const b = oldCtrAt(curve, p);
        expect(Object.is(a, b) || (Number.isNaN(a) && Number.isNaN(b)), `position ${p}`).toBe(true);
      }
    }
  });

  it("garde le comportement des Actions au-delà de 20 : pas de plafond par le point 20 du site", () => {
    const curve = parseCtrCurve(JSON.stringify(LOW_TAIL));
    expect(curve?.[19]).toBe(0.0001);
    expect(ctrAtPosition(curve, 30)).toBe(0.003);
    expect(ctrAtPosition(curve, 60)).toBe(0.001);
    expect(ctrAtPosition(curve, 101)).toBe(0);
  });
});
