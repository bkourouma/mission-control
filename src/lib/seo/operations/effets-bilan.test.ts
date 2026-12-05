import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildActionBilan,
  buildEffectsBilan,
  decideVerdict,
  horizonResult,
  median,
  safeParseObject,
  type ActionOutcomesInput,
  type OutcomeRowInput,
} from "./effets-bilan";

const measured = (
  horizonDays: number,
  state: string,
  extra: { clickChange?: number | null; control?: number | null; before?: number; after?: number } = {},
): OutcomeRowInput => ({
  horizonDays,
  state,
  dueAt: "2026-11-20T00:00:00.000Z",
  measuredAt: "2026-11-21T00:00:00.000Z",
  assessment: JSON.stringify({
    state,
    baseline: { clicks: extra.before ?? 100, impressions: 1000, position: 8.4 },
    observed: { clicks: extra.after ?? 130, impressions: 1200, position: 6.1 },
    clickChange: extra.clickChange === undefined ? 0.3 : extra.clickChange,
    controlClickChange: extra.control === undefined ? 0.05 : extra.control,
  }),
});
const waiting = (horizonDays: number): OutcomeRowInput => ({
  horizonDays,
  state: "WAITING",
  dueAt: "2026-12-30T00:00:00.000Z",
  measuredAt: null,
  assessment: null,
});
const action = (outcomes: OutcomeRowInput[], over: Partial<ActionOutcomesInput> = {}): ActionOutcomesInput => ({
  recommendationId: "r1",
  title: "Réécrire le titre",
  kind: "CODE",
  pageUrl: "https://a.com/x",
  outcomes,
  ...over,
});
const verdict = (outcomes: OutcomeRowInput[]) => buildActionBilan(action(outcomes))!.verdict;

describe("verdict", () => {
  it("positif : amélioration à J+28 qui dépasse la série témoin d'au moins 10 points", () => {
    expect(verdict([measured(7, "BENEFIT"), measured(28, "BENEFIT", { clickChange: 0.3, control: 0.05 })])).toBe("POSITIVE");
    expect(verdict([measured(28, "BENEFIT", { clickChange: 0.3, control: 0.2 })])).toBe("POSITIVE");
  });
  it("neutre : amélioration trop proche de la série témoin (le site entier progresse)", () => {
    expect(verdict([measured(28, "BENEFIT", { clickChange: 0.3, control: 0.25 })])).toBe("NEUTRAL");
  });
  it("sans série témoin, l'amélioration mesurée suffit", () => {
    expect(verdict([measured(28, "BENEFIT", { control: null })])).toBe("POSITIVE");
    expect(verdict([measured(28, "DEGRADATION", { clickChange: -0.4, control: null })])).toBe("NEGATIVE");
  });
  it("série témoin connue mais variation des clics inconnue : neutre", () => {
    expect(verdict([measured(28, "BENEFIT", { clickChange: null, control: 0.05 })])).toBe("NEUTRAL");
  });
  it("négatif : dégradation d'au moins 10 points sous la série témoin", () => {
    expect(verdict([measured(56, "DEGRADATION", { clickChange: -0.35, control: -0.05 })])).toBe("NEGATIVE");
  });
  it("neutre : dégradation qui suit celle du reste du site", () => {
    expect(verdict([measured(28, "DEGRADATION", { clickChange: -0.3, control: -0.25 })])).toBe("NEUTRAL");
  });
  it("neutre : aucun effet observé à J+28", () => {
    expect(verdict([measured(28, "NO_OBSERVED_EFFECT", { clickChange: 0.02, control: 0 })])).toBe("NEUTRAL");
  });
  it("prend l'horizon mesuré le plus long", () => {
    const rows = [measured(28, "BENEFIT", { clickChange: 0.4, control: 0 }), measured(56, "NO_OBSERVED_EFFECT", { clickChange: 0.01 })];
    const bilan = buildActionBilan(action(rows))!;
    expect(bilan.verdict).toBe("NEUTRAL");
    expect(bilan.verdictHorizon).toBe(56);
  });
  it("trop tôt : rien de mesuré, ou seulement des mesures en attente", () => {
    expect(verdict([waiting(7), waiting(28), waiting(56)])).toBe("TOO_EARLY");
  });
  it("trop tôt : un seul horizon J+7 mesuré, même très favorable ou très défavorable", () => {
    expect(verdict([measured(7, "BENEFIT", { clickChange: 0.9, control: 0 }), waiting(28)])).toBe("TOO_EARLY");
    expect(verdict([measured(7, "DEGRADATION", { clickChange: -0.9, control: 0 })])).toBe("TOO_EARLY");
    expect(verdict([measured(7, "NO_OBSERVED_EFFECT")])).toBe("TOO_EARLY");
  });
  it("trop tôt : données insuffisantes, y compris au plus long horizon", () => {
    expect(verdict([measured(28, "INSUFFICIENT_DATA", { clickChange: null, control: null })])).toBe("TOO_EARLY");
  });
  it("une mesure insuffisante tardive n'efface pas un horizon exploitable plus court", () => {
    const rows = [measured(28, "BENEFIT", { clickChange: 0.3, control: 0 }), measured(56, "INSUFFICIENT_DATA")];
    expect(buildActionBilan(action(rows))!.verdict).toBe("POSITIVE");
  });
  it("libellés prudents", () => {
    const labels = [
      buildActionBilan(action([measured(28, "BENEFIT", { control: 0 })]))!.verdictLabel,
      buildActionBilan(action([measured(28, "NO_OBSERVED_EFFECT")]))!.verdictLabel,
      buildActionBilan(action([measured(28, "DEGRADATION", { clickChange: -0.5, control: 0 })]))!.verdictLabel,
      buildActionBilan(action([waiting(7)]))!.verdictLabel,
    ];
    expect(labels).toEqual(["Effet positif probable", "Neutre", "Effet négatif probable", "Trop tôt pour le dire"]);
  });
});

describe("horizons", () => {
  it("expose clics, impressions, position avant / après, variations et état de mesure", () => {
    const h = horizonResult(28, measured(28, "BENEFIT"));
    expect(h).toMatchObject({
      status: "MEASURED",
      assessmentState: "BENEFIT",
      clicksBefore: 100,
      clicksAfter: 130,
      impressionsBefore: 1000,
      impressionsAfter: 1200,
      positionBefore: 8.4,
      positionAfter: 6.1,
      clickChange: 0.3,
      controlClickChange: 0.05,
    });
  });
  it("mesure attendue : date prévue conservée, aucune valeur", () => {
    expect(horizonResult(7, waiting(7))).toMatchObject({ status: "WAITING", dueAt: "2026-12-30T00:00:00.000Z", clicksBefore: null });
  });
  it("horizon sans ligne : attendu, sans date", () => {
    expect(horizonResult(56, undefined)).toMatchObject({ status: "WAITING", dueAt: null });
  });
  it("données insuffisantes : état dédié", () => {
    expect(horizonResult(28, measured(28, "INSUFFICIENT_DATA")).status).toBe("INSUFFICIENT");
  });
  it("JSON illisible : mesure vide, jamais d'exception", () => {
    const row: OutcomeRowInput = { horizonDays: 28, state: "BENEFIT", dueAt: null, measuredAt: null, assessment: "{pas du json" };
    const h = horizonResult(28, row);
    expect(h.clicksBefore).toBeNull();
    expect(h.clickChange).toBeNull();
    expect(h.status).toBe("INSUFFICIENT");
    expect(buildActionBilan(action([row]))!.verdict).toBe("TOO_EARLY");
    expect(buildActionBilan(action([row]))).not.toBeNull();
    expect(safeParseObject("[1]")).toEqual({});
    expect(safeParseObject(null)).toEqual({});
    expect(safeParseObject("null")).toEqual({});
  });
  it("valeurs non numériques ignorées", () => {
    const row: OutcomeRowInput = {
      ...measured(28, "BENEFIT"),
      assessment: JSON.stringify({ state: "BENEFIT", baseline: { clicks: "x" }, observed: null, clickChange: "NaN" }),
    };
    expect(horizonResult(28, row)).toMatchObject({ clicksBefore: null, clicksAfter: null, clickChange: null });
  });
});

describe("bilan et synthèse", () => {
  it("une recommandation avec la seule référence (non appliquée) est ignorée", () => {
    const baseline: OutcomeRowInput = { horizonDays: 0, state: "BASELINE", dueAt: null, measuredAt: null, assessment: null };
    expect(buildActionBilan(action([baseline]))).toBeNull();
    expect(buildEffectsBilan([action([baseline])])).toEqual({ actions: [], summary: [] });
  });
  it("les trois horizons sont toujours présents, dans l'ordre", () => {
    expect(buildActionBilan(action([measured(28, "BENEFIT")]))!.horizons.map((h) => h.horizonDays)).toEqual([7, 28, 56]);
  });
  it("synthèse par type : comptes et variation médiane des clics", () => {
    const bilan = buildEffectsBilan([
      action([measured(28, "BENEFIT", { clickChange: 0.3, control: 0 })], { recommendationId: "a" }),
      action([measured(56, "BENEFIT", { clickChange: 0.5, control: 0 })], { recommendationId: "b" }),
      action([measured(28, "DEGRADATION", { clickChange: -0.4, control: 0 })], { recommendationId: "c" }),
      action([measured(28, "NO_OBSERVED_EFFECT", { clickChange: 0.0 })], { recommendationId: "d" }),
      action([waiting(7)], { recommendationId: "e" }),
      action([measured(28, "BENEFIT", { clickChange: 0.2, control: 0 })], { recommendationId: "f", kind: "WORDPRESS_DRAFT" }),
    ]);
    expect(bilan.actions).toHaveLength(6);
    const code = bilan.summary.find((s) => s.kind === "CODE")!;
    expect(code).toMatchObject({ actions: 5, positive: 2, neutral: 1, negative: 1, tooEarly: 1, kindLabel: "Correction du site" });
    // variations mesurées : 0,3 ; 0,5 ; -0,4 ; 0 -> médiane (0 + 0,3) / 2
    expect(code.medianClickChange).toBeCloseTo(0.15);
    const wp = bilan.summary.find((s) => s.kind === "WORDPRESS_DRAFT")!;
    expect(wp).toMatchObject({ actions: 1, positive: 1, medianClickChange: 0.2 });
    expect(bilan.summary[0]!.kind).toBe("CODE");
  });
  it("médiane nulle sans mesure", () => {
    expect(median([])).toBeNull();
    expect(buildEffectsBilan([action([waiting(7)])]).summary[0]!.medianClickChange).toBeNull();
    expect(decideVerdict([]).verdict).toBe("TOO_EARLY");
  });
  it("reste pur : aucun import Prisma ni Node", () => {
    const src = readFileSync("src/lib/seo/operations/effets-bilan.ts", "utf8");
    expect(src).not.toMatch(/from "(@\/lib\/db|node:|@prisma)/);
  });
});
