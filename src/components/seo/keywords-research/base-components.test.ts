import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KeywordQuote } from "./api-types";
import { DifficultyBadge } from "./difficulty-badge";
import { IntentBadge } from "./intent-badge";
import { QuotePanel } from "./quote-panel";
import { SerpFeatureList } from "./serp-feature-list";
import { TrendMini, trendGeometry } from "./trend-mini";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const noop = () => {};
const DISABLED = / disabled=""/;

describe("DifficultyBadge", () => {
  const cases: [number, string, string][] = [
    [0, "Très facile", "text-ok"],
    [14, "Très facile", "text-ok"],
    [15, "Facile", "text-lime-300"],
    [29, "Facile", "text-lime-300"],
    [30, "Abordable", "text-yellow-300"],
    [49, "Abordable", "text-yellow-300"],
    [50, "Difficile", "text-orange-300"],
    [69, "Difficile", "text-orange-300"],
    [70, "Très difficile", "text-red-300"],
    [84, "Très difficile", "text-red-300"],
    [85, "Extrême", "text-fuchsia-300"],
    [100, "Extrême", "text-fuchsia-300"],
  ];
  it.each(cases)("KD %i : %s", (kd, label, tone) => {
    const h = html(createElement(DifficultyBadge, { value: kd }));
    expect(h).toContain(`${kd} · ${label}`);
    expect(h).toContain(tone);
    expect(h).toContain(`Difficulté ${kd} sur 100 : ${label.toLowerCase()}`);
  });
  it("sans libellé visible : le nombre seul, étiquette complète conservée", () => {
    const h = html(createElement(DifficultyBadge, { value: 42, showLabel: false }));
    expect(h).not.toContain("Abordable</span>");
    expect(h).toContain("Difficulté 42 sur 100 : abordable");
  });
  it("KD inconnu : tiret", () => {
    const h = html(createElement(DifficultyBadge, { value: null }));
    expect(h).toContain("—");
    expect(h).toContain("Difficulté inconnue");
    expect(h).not.toContain(" 0 ");
  });
});

describe("IntentBadge", () => {
  it("libellé de l'intention", () => {
    expect(html(createElement(IntentBadge, { intent: "commercial" }))).toContain("Commerciale");
  });
  it("intention inconnue : tiret", () => {
    const h = html(createElement(IntentBadge, { intent: null }));
    expect(h).toContain("—");
    expect(h).toContain("Intention inconnue");
  });
});

describe("SerpFeatureList", () => {
  it("pastilles et +N au-delà du maximum", () => {
    const h = html(createElement(SerpFeatureList, { features: ["ai_overview", "images", "video", "local_pack", "featured_snippet"], max: 2 }));
    expect(h).toContain("AI Overview");
    expect(h).toContain("Images");
    expect(h).not.toContain("Pack local</li>");
    expect(h).toContain("+3");
  });
  it("tout afficher sous le maximum, sans +N", () => {
    const h = html(createElement(SerpFeatureList, { features: ["video"] }));
    expect(h).toContain("Vidéos");
    expect(h).not.toContain("+");
  });
  it("aucune donnée : Aucun", () => {
    expect(html(createElement(SerpFeatureList, { features: [] }))).toContain("Aucun");
  });
});

describe("TrendMini", () => {
  const twelve = [1200, 1300, 1250, 1400, 1500, 1450, 1600, 1700, 1650, 1800, 1850, 1900];
  it("courbe accessible avec plage de valeurs", () => {
    const h = html(createElement(TrendMini, { values: twelve }));
    expect(h).toContain('role="img"');
    expect(h).toContain("Tendance sur 12 mois : de 1 200 à 1 900 recherches par mois");
    expect(h).toContain("<path");
  });
  it("mois inconnus : trou relié en pointillé et signalé", () => {
    const values = [100, 200, null, null, 300, 400, null, 500, 600, 700, 800, 900];
    const g = trendGeometry(values);
    expect(g?.segments).toHaveLength(3);
    expect(g?.gaps).toHaveLength(2);
    expect(g?.unknown).toBe(3);
    const h = html(createElement(TrendMini, { values }));
    expect(h).toContain("3 mois inconnus");
    expect(h).toContain("stroke-dasharray");
  });
  it("mois connu isolé : point", () => {
    const g = trendGeometry([100, null, 200, null, 300, 310]);
    expect(g?.dots).toHaveLength(2);
  });
  it("série constante : pas de division par zéro", () => {
    const h = html(createElement(TrendMini, { values: [5, 5, 5, 5] }));
    expect(h).not.toContain("NaN");
  });
  it("moins de 2 valeurs connues : indisponible", () => {
    for (const values of [[], [null], [100], [100, null, null], new Array(12).fill(null)]) {
      expect(html(createElement(TrendMini, { values }))).toContain("Tendance indisponible");
    }
  });
  it("libellé personnalisé", () => {
    expect(html(createElement(TrendMini, { values: [1, 2], label: "Tendance de seo" }))).toContain("Tendance de seo : de 1 à 2");
  });
});

const quote = (over: Partial<KeywordQuote> = {}): KeywordQuote => ({
  estimate: {
    usd: 0.096,
    parts: [
      { label: "Fiche de mots-clés", usd: 0.0121 },
      { label: "Dix premiers résultats", usd: 0.008 },
    ],
  },
  fromCache: false,
  cachedAt: null,
  spentUsd: 3.5,
  capUsd: 50,
  exceedsCap: false,
  ...over,
});
const panel = (q: KeywordQuote, props: Partial<Parameters<typeof QuotePanel>[0]> = {}) =>
  html(createElement(QuotePanel, { quote: q, confirmLabel: "Lancer la recherche", onConfirm: noop, ...props }));

describe("QuotePanel", () => {
  it("devis payant : coût, détail par appel, dépense du mois et boutons", () => {
    const h = panel(quote(), { onCancel: noop });
    expect(h).toContain("0,0960 $");
    expect(h).toContain("Fiche de mots-clés");
    expect(h).toContain("Dix premiers résultats");
    expect(h).toContain("0,0121 $");
    expect(h).toContain("Dépense du mois : 3,50 $ sur 50,00 $");
    expect(h).toContain("Lancer la recherche");
    expect(h).toContain("Annuler");
    expect(h).not.toContain("Actualiser quand même");
    expect(h).not.toContain('role="alert"');
    expect(h).not.toMatch(DISABLED);
  });
  it("copie en mémoire : gratuit, date, et bouton d'actualisation si demandé", () => {
    const q = quote({ fromCache: true, cachedAt: "2026-10-22T08:00:00.000Z" });
    const h = panel(q, { onForce: noop });
    expect(h).toContain("déjà en mémoire (données du 22/10/2026) : l’afficher ne coûte rien.");
    expect(h).toContain("Actualiser quand même (≈ 0,0960 $)");
    expect(panel(q)).not.toContain("Actualiser quand même");
  });
  it("plafond dépassé : alerte, confirmation désactivée, annulation active", () => {
    const h = panel(quote({ exceedsCap: true, spentUsd: 49.99, capUsd: 50 }), { onCancel: noop });
    expect(h).toContain('role="alert"');
    expect(h).toContain("plafond mensuel");
    const buttons = h.match(/<button[^>]*>.*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toMatch(DISABLED);
    expect(buttons[0]).toContain("Lancer la recherche");
    expect(buttons[1]).not.toMatch(DISABLED);
    expect(buttons[1]).toContain("Annuler");
  });
  it("plafond dépassé mais copie en mémoire : l'affichage reste possible, l'actualisation non", () => {
    const h = panel(quote({ exceedsCap: true, fromCache: true, cachedAt: "2026-10-01" }), { onForce: noop });
    const buttons = h.match(/<button[^>]*>.*?<\/button>/g) ?? [];
    expect(buttons[0]).not.toMatch(DISABLED);
    expect(buttons[1]).toContain("Actualiser quand même");
    expect(buttons[1]).toMatch(DISABLED);
  });
  it("coût changé : l'explication est annoncée au-dessus du nouveau devis", () => {
    const h = panel(quote(), { notice: "Le coût de cette recherche a changé (0,2000 $ au lieu de 0,0960 $ annoncés)." });
    expect(h).toContain('role="alert"');
    expect(h).toContain("a changé");
    expect(h).toContain("0,0960 $");
  });
  it("coût maximal possible (stratégie) : affiché quand il dépasse le devis", () => {
    expect(panel(quote({ worstCaseUsd: 1.5 }))).toContain("Jusqu’à");
    expect(panel(quote({ worstCaseUsd: null }))).not.toContain("Jusqu’à");
  });
  it("occupé : tout est désactivé et l'état est annoncé", () => {
    const h = panel(quote(), { busy: true, onCancel: noop });
    expect(h).toContain("Recherche en cours…");
    expect(h).toContain('role="status"');
    const buttons = h.match(/<button[^>]*>.*?<\/button>/g) ?? [];
    expect(buttons.every((b) => DISABLED.test(b))).toBe(true);
  });
  it("plafond nul ou dépense nulle : aucun plantage", () => {
    const h = panel(quote({ capUsd: 0, spentUsd: 0, estimate: { usd: 0, parts: [] } }));
    expect(h).not.toContain("NaN");
    expect(h).toContain("0,0000 $");
  });
});
