import { describe, expect, it } from "vitest";
import type { IdeaRationale, SeoIdeaDto } from "@/lib/seo/actions/types";
import { computeOpportunity, ctrAtPosition } from "@/lib/seo/actions/opportunity";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { IdeaCard } from "./ideas-tab";
import { noComputableGainReason, opportunityBreakdownText, opportunityScoreText, rationaleRows, sortIdeas } from "./ideas-logic";

const GAIN_KEYS = ["gain_clics_estime", "clics_manquants"];

const norm = (s: string) => s.replace(/[  ]/g, " ");

function makeIdea(rule: string, rationale: IdeaRationale, curve: readonly number[] | null, over: Partial<SeoIdeaDto> = {}): SeoIdeaDto {
  const o = computeOpportunity({ rule, page: "/p", rationale }, { goals: [], curve });
  return {
    id: "i", siteId: "s", type: "content", source: "gsc", page: "/p", keyword: "k", title: "T", rationale,
    priority: "medium", status: "NEW", createdAt: "2026-10-10T10:00:00.000Z", updatedAt: "2026-10-10T10:00:00.000Z", lastSeenAt: "2026-10-10T10:00:00.000Z",
    opportunityScore: o.score, opportunity: o, rule, pageUrl: null, ...over,
  };
}

// Courbe de site décroissante de 20 points : 0,6 en position 1, puis 0,03 en position 3 (sous 5,52 %).
const SITE_CURVE = [0.3, 0.1, 0.03, 0.025, 0.02, 0.018, 0.016, 0.014, 0.012, 0.01, 0.009, 0.008, 0.007, 0.006, 0.005, 0.004, 0.003, 0.002, 0.0015, 0.001];
const STRIKING = { position_moyenne: 5.4, impressions: 1500, clics: 83, ctr_pct: 5.52, gain_clics_estime: 82.1, position_visee: 3, periode_jours: 28 };

describe("striking-distance : le texte ne contredit plus le calcul", () => {
  const i = makeIdea("striking-distance", STRIKING, SITE_CURVE);
  it("gain commun nul, score nul", () => {
    expect(i.opportunity?.gainClicks).toBe(0);
    expect(i.opportunityScore).toBe(0);
  });
  it("score, décomposition, justification", () => {
    const t = opportunityScoreText(i);
    expect(t).toContain("Gain non chiffré (d'après la courbe de clics, le taux de clics actuel atteint déjà");
    expect(t).not.toContain(": 0");
    const b = opportunityBreakdownText(i) ?? "";
    expect(b).not.toContain("Aucun gain");
    expect(b).toContain("Gain non chiffré : d'après la courbe de clics, le taux de clics actuel atteint déjà");
    expect(b).toContain("Pour mémoire");
    expect(rationaleRows(i.rationale, i.opportunity).map((r) => r.label)).not.toContain("Gain de clics estimé");
    expect(rationaleRows(i.rationale).map((r) => r.label)).toContain("Gain de clics estimé");
  });
  it("rendu de la carte", () => {
    const h = norm(renderToStaticMarkup(createElement(IdeaCard, { idea: i })));
    expect(h).toContain("Gain non chiffré (d&#x27;après la courbe de clics, le taux de clics actuel");
    expect(h).not.toContain("Gain de clics estimé");
  });
  it("gain positif : la ligne reprend le chiffre de la décomposition", () => {
    const g = makeIdea("striking-distance", { ...STRIKING, clics: 20, ctr_pct: 1.3 }, null);
    expect(g.opportunity?.gainClicks).toBeGreaterThan(0);
    const clicks = Math.round(g.opportunity?.gainClicks ?? 0);
    const row = rationaleRows(g.rationale, g.opportunity).find((r) => r.key === "gain_clics_estime");
    expect(row?.value).toBe(`≈ ${clicks} clics par mois`);
    expect(opportunityBreakdownText(g)).toContain(`≈ ${clicks} clics par mois gagnables`);
  });
});

describe("tracked-keyword-without-document avec page", () => {
  const tk = (position_actuelle: number | null, volume_mensuel = 1900) => makeIdea("tracked-keyword-without-document", { volume_mensuel, position_actuelle }, null);
  it.each([[3, 900], [5, 400], [7, 1900], [10, 90]])("position %i : score non nul, carte chiffrée", (position, volume) => {
    const i = tk(position, volume);
    expect(i.opportunity?.gainClicks).toBeGreaterThan(0);
    expect(i.opportunityScore).toBeGreaterThan(0);
    expect(opportunityScoreText(i)).toMatch(/^Score d'opportunité : /);
    expect(opportunityScoreText(i)).not.toContain("Gain non chiffré");
    expect(opportunityScoreText(i)).not.toContain("10 premiers");
  });
  it("position 7, volume 1 900 : cible 3", () => {
    const i = tk(7);
    const expected = Math.round(1900 * (ctrAtPosition(null, 3) - ctrAtPosition(null, 7)) * 10) / 10;
    expect(i.opportunity?.gainClicks).toBe(expected);
    expect(i.opportunityScore).toBe(Math.round((expected / 2) * 10) / 10);
    const h = norm(renderToStaticMarkup(createElement(IdeaCard, { idea: i })));
    expect(h).toContain("Score d&#x27;opportunité : ");
    expect(h).not.toContain("Gain non chiffré");
  });
  it("position 1 : déjà en première position", () => {
    const i = tk(1);
    expect(i.opportunityScore).toBe(0);
    expect(opportunityScoreText(i)).toBe("Gain non chiffré (la page est déjà en première position)");
    expect(opportunityBreakdownText(i)).not.toContain("Aucun gain");
    expect(opportunityBreakdownText(i)).toContain("la page est déjà en première position");
    expect(norm(renderToStaticMarkup(createElement(IdeaCard, { idea: i })))).toContain("Gain non chiffré (la page est déjà en première position)");
  });
  it("position 1,4 (lue 1) : aucun gain, première position", () => {
    expect(opportunityScoreText(tk(1.4))).toBe("Gain non chiffré (la page est déjà en première position)");
  });
  it("position 15 : cible 10, valeur identique à l'ancienne formule ; position inconnue inchangée", () => {
    expect(tk(15).opportunity?.gainClicks).toBe(Math.round(1900 * (ctrAtPosition(null, 10) - ctrAtPosition(null, 15)) * 10) / 10);
    expect(tk(null).opportunity?.gainClicks).toBe(Math.round(1900 * ctrAtPosition(null, 10) * 10) / 10);
  });
  it.each([11, 41])("position %i : score non nul conservé", (position_actuelle) => {
    const i = makeIdea("tracked-keyword-without-document", { volume_mensuel: 1000, position_actuelle }, null);
    expect(opportunityScoreText(i)).toMatch(/^Score d'opportunité : /);
    expect(opportunityScoreText(i)).not.toContain("Gain non chiffré");
  });
  it("volume nul et repli générique", () => {
    expect(noComputableGainReason({ rule: "tracked-keyword-without-document", rationale: { volume_mensuel: 0 }, opportunityScore: 0 })).toBe(
      "aucune recherche mensuelle connue pour ce mot-clé",
    );
    expect(noComputableGainReason({ rule: "striking-distance", rationale: {}, opportunityScore: 0 })).toBe(
      "aucun gain de clics chiffrable avec les chiffres disponibles",
    );
    expect(noComputableGainReason({ rule: "audit-issue", rationale: {}, opportunityScore: 0 })).toBeNull();
    expect(noComputableGainReason({ rule: "low-engagement", rationale: { taux_conversion_page_pct: 3, taux_conversion_site_pct: 2 }, opportunityScore: 0 })).toContain("convertit déjà");
    expect(noComputableGainReason({ rule: "cannibalization", rationale: { position_moyenne: 1, impressions: 5 }, opportunityScore: 0 })).toBe("la page est déjà en première position");
    expect(noComputableGainReason({ rule: "cannibalization", rationale: { position_moyenne: 3, impressions: 5 }, opportunityScore: 0 })).toBe(
      "monter de deux places n'augmente pas le taux de clics attendu",
    );
  });
  it("score 0 mais gain positif : « moins de 0,1 »", () => {
    const o = { score: 0, gainClicks: 0.1, valuePerResult: 1, valueSource: "default" as const, currency: null, effort: "large" as const, effortDivisor: 4 };
    expect(opportunityScoreText({ rule: "low-ctr", opportunityScore: 0, opportunity: o })).toBe("Score d'opportunité : moins de 0,1");
  });
});

describe("gain réel positif arrondi à 0", () => {
  const volume = 0.03 / ctrAtPosition(null, 10);
  const i = makeIdea("tracked-keyword-without-document", { volume_mensuel: volume, position_actuelle: null }, null);
  it("carte et décomposition", () => {
    expect(i.opportunity?.gainClicks).toBeGreaterThan(0);
    expect(i.opportunityScore).toBe(0);
    expect(opportunityScoreText(i)).toBe("Score d'opportunité : moins de 0,1");
    const b = opportunityBreakdownText(i) ?? "";
    expect(b).toContain("< 1 clic par mois gagnable");
    expect(b).not.toContain("≈ 0");
    expect(b).not.toContain("atteint déjà");
    expect(noComputableGainReason(i)).toBeNull();
    const h = norm(renderToStaticMarkup(createElement(IdeaCard, { idea: i })));
    expect(h).toContain("Score d&#x27;opportunité : moins de 0,1");
    expect(h).not.toContain("atteint déjà");
  });
  it("ligne « Gain de clics estimé »", () => {
    const row = rationaleRows({ ...i.rationale, gain_clics_estime: 0.03 }, i.opportunity).find((r) => r.key === "gain_clics_estime");
    expect(row?.value).toBe("< 1 clic par mois");
  });
});

describe("tri et objet inchangés", () => {
  it("sortIdeas : priorité puis score, sans score en dernier ; aucune mutation", () => {
    const mk = (id: string, priority: SeoIdeaDto["priority"], opportunityScore: number | null) => makeIdea("low-ctr", {}, null, { id, priority, opportunityScore });
    const list = [mk("a", "low", 50), mk("b", "high", 0), mk("c", "high", 12), mk("d", "medium", null), mk("e", "high", null), mk("f", "medium", 3)];
    const before = structuredClone(list);
    expect(sortIdeas(list).map((x) => x.id)).toEqual(["c", "b", "e", "f", "d", "a"]);
    for (const x of list) {
      opportunityScoreText(x);
      opportunityBreakdownText(x);
      rationaleRows(x.rationale, x.opportunity);
    }
    expect(list).toEqual(before);
  });
});

// Courbe de site où la position 3 ne rapporte pas plus que la position 5 : le gain du mot-clé suivi est nul.
describe("mot-clé suivi : gain nul dû à la courbe", () => {
  const flat = Array.from({ length: 20 }, () => 0.01);
  it("volume > 0, position 7, courbe plate : raison précise", () => {
    const i = makeIdea("tracked-keyword-without-document", { volume_mensuel: 1000, position_actuelle: 7 }, flat);
    expect(i.opportunity?.gainClicks).toBe(0);
    expect(opportunityScoreText(i)).toBe("Gain non chiffré (d'après la courbe de clics, la position visée ne rapporte pas plus de clics que la position actuelle)");
    expect(opportunityBreakdownText(i)).not.toContain("de votre site");
  });
});

// Position 5, 1 000 impressions : le marché attend environ 5 % ; la courbe du site (2 % en position 5) est plus basse.
describe("low-ctr : une seule vérité de gain sur la carte", () => {
  const base = { position_moyenne: 5, impressions: 1000, periode_jours: 28 };
  const gen = (clics: number) => ({
    ...base, clics, ctr_pct: clics / 10, ctr_attendu_pct: ctrAtPosition(null, 5) * 100, ratio_pct: (clics / 1000 / ctrAtPosition(null, 5)) * 100,
    clics_manquants: 1000 * ctrAtPosition(null, 5) - clics,
  });
  const gainRows = (i: SeoIdeaDto) => rationaleRows(i.rationale, i.opportunity).filter((r) => GAIN_KEYS.includes(r.key) || r.label.includes("Gain de clics") || r.label.includes("manquants"));

  it("gain positif (15 clics) : une ligne, le chiffre de la décomposition, libellé marché", () => {
    const i = makeIdea("low-ctr", gen(15), SITE_CURVE);
    const clicks = Math.round(i.opportunity?.gainClicks ?? 0);
    expect(clicks).toBe(5);
    const rows = rationaleRows(i.rationale, i.opportunity);
    const gains = gainRows(i);
    expect(gains).toHaveLength(1);
    expect(gains[0].label).toBe("Gain de clics estimé");
    expect(gains[0].value).toBe("≈ 5 clics par mois");
    expect(rows.map((r) => r.label)).not.toContain("Clics manquants");
    expect(rows.map((r) => r.label)).not.toContain("Taux de clic attendu");
    expect(rows.map((r) => r.label)).toContain("Taux de clic moyen du marché à cette position");
    expect(rows.map((r) => r.label)).toContain("Taux de clic actuel, en % du taux moyen du marché");
    expect(rows.map((r) => r.value).join("|")).not.toContain("35 clics");
    expect(opportunityBreakdownText(i)).toContain("≈ 5 clics par mois gagnables");
  });

  it("gain nul (25 clics) : aucune ligne de gain, raison préfixée, libellé marché", () => {
    const i = makeIdea("low-ctr", gen(25), SITE_CURVE);
    expect(i.opportunity?.gainClicks).toBe(0);
    const rows = rationaleRows(i.rationale, i.opportunity);
    expect(gainRows(i)).toHaveLength(0);
    expect(rows.map((r) => r.label)).not.toContain("Taux de clic attendu");
    expect(rows.map((r) => r.label)).toContain("Taux de clic moyen du marché à cette position");
    expect(opportunityScoreText(i)).toBe("Gain non chiffré (d'après la courbe de clics de votre site, le taux de clics actuel atteint déjà celui attendu à cette position)");
  });

  it("sans opportunité : justification inchangée", () => {
    const labels = rationaleRows(gen(15)).map((r) => r.label);
    expect(labels).toContain("Taux de clic attendu");
    expect(labels).toContain("Clics manquants");
  });

  it("les deux clés de gain ensemble : une seule ligne", () => {
    const rows = rationaleRows({ gain_clics_estime: 9, clics_manquants: 35 }, { ...computeOpportunity({ rule: "low-ctr", page: null, rationale: gen(15) }, { goals: [], curve: SITE_CURVE }) });
    expect(rows).toHaveLength(1);
  });
});

describe("toute règle avec chiffres de trafic : jamais deux lignes de gain", () => {
  const both = { gain_clics_estime: 80, clics_manquants: 35, impressions: 1000, clics: 10, position_moyenne: 6, periode_jours: 28 };
  it.each(["striking-distance", "low-ctr", "cannibalization", "serp-feature-gap", "tracked-keyword-without-document", "low-engagement"])("%s", (rule) => {
    for (const curve of [null, SITE_CURVE]) {
      const i = makeIdea(rule, { ...both, volume_cumule: 900, volume_mensuel: 900, position_actuelle: 6, sessions: 100, taux_conversion_page_pct: 1, taux_conversion_site_pct: 3 }, curve);
      const gains = rationaleRows(i.rationale, i.opportunity).filter((r) => r.label === "Gain de clics estimé" || r.label === "Clics manquants");
      expect(gains.length).toBeLessThanOrEqual(1);
      for (const g of gains) expect(g.value).toBe(`≈ ${Math.round(i.opportunity?.gainClicks ?? 0)} clics par mois`.replace("≈ 1 clics", "≈ 1 clic"));
    }
  });
});
