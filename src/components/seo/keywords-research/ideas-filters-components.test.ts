import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { KeywordCluster, KeywordFilter } from "@/lib/seo/keywords-research/types";
import { ClusterTree } from "./cluster-tree";
import { IdeasFilters, IdeasFiltersView, type IdeasFiltersViewProps } from "./ideas-filters";
import { EMPTY_FORM } from "./ideas-filters-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const noop = vi.fn();
const viewProps = (patch: Partial<IdeasFiltersViewProps> = {}): IdeasFiltersViewProps => ({
  form: EMPTY_FORM,
  drafts: { include: "", exclude: "" },
  errors: {},
  activeCount: 0,
  open: false,
  onToggleOpen: noop,
  onField: noop,
  onIntent: noop,
  onFeature: noop,
  onMode: noop,
  onDraftChange: noop,
  onCommitWord: noop,
  onRemoveWord: noop,
  onSubmit: noop,
  onReset: noop,
  ...patch,
});

const kw = (keyword: string) => ({ keyword, volume: 100, difficulty: 30 });
const TREE: KeywordCluster[] = [
  {
    id: "t1",
    level: 1,
    label: "Audit",
    keywords: [kw("audit seo")],
    totalVolume: 12400,
    averageDifficulty: 38.4,
    children: [
      {
        id: "t1s1",
        level: 2,
        label: "Audit technique",
        keywords: [kw("audit technique")],
        totalVolume: 3000,
        averageDifficulty: 45,
        children: [{ id: "t1s1g1", level: 3, label: "Audit de vitesse", keywords: [kw("audit vitesse")], totalVolume: 800, averageDifficulty: 20, children: [] }],
      },
      { id: "t1s2", level: 2, label: "Audit gratuit", keywords: [kw("audit gratuit")], totalVolume: 900, averageDifficulty: null, children: [] },
    ],
  },
  { id: "t2", level: 1, label: "Tarifs", keywords: [kw("tarif seo")], totalVolume: 500, averageDifficulty: 60, children: [] },
];

describe("IdeasFilters", () => {
  it("vide : champs, légende des niveaux, panneau replié par défaut à toutes les largeurs", () => {
    const h = html(createElement(IdeasFilters, { value: {}, onChange: noop }));
    expect(h).toContain("Volume mensuel");
    expect(h).toContain("Difficulté (0 à 100)");
    expect(h).toContain("0-14 très facile");
    expect(h).toContain("85-100 extrême");
    expect(h).toContain("Coût par clic (en $)");
    expect(h).toContain("Nombre de mots");
    expect(h).toContain("Mots à inclure");
    expect(h).toContain("Mots à exclure");
    expect(h).toContain("Éléments de la page de résultats");
    expect(h).toContain("Tous les éléments");
    expect(h).toContain("Au moins un élément");
    expect(h).toContain("Appliquer");
    expect(h).toContain("Filtres (0)");
    expect(h).toContain("Aucun actif");
    expect(h).toContain('aria-expanded="false"');
    expect(h).toMatch(/aria-controls="[^"]+-panel"/);
    expect(h).not.toContain("Réinitialiser"); // rien à réinitialiser tant que rien n’est ouvert ni actif
    expect(h).toMatch(/<form[^>]*class="[^"]*\bhidden\b/);
    expect(h).not.toContain('role="alert"');
  });
  it("une case par intention et par élément de la page de résultats", () => {
    const h = html(createElement(IdeasFilters, { value: {}, onChange: noop }));
    expect(h).toContain("Informationnelle");
    expect(h.match(/type="checkbox"/g)).toHaveLength(4 + 7);
    expect(h).toContain("AI Overview");
  });
  it("filtres actifs : panneau ouvert à l'arrivée, compteur, valeurs, puces, cases cochées, réinitialisation active", () => {
    const value: KeywordFilter = {
      volumeMin: 100,
      cpcMax: 2.5,
      intents: ["commercial"],
      include: ["prix"],
      exclude: ["gratuit", "pdf"],
      serpFeatures: ["video"],
      serpFeaturesMode: "all",
    };
    const h = html(createElement(IdeasFilters, { value, onChange: noop }));
    expect(h).toContain("Filtres (6)");
    expect(h).toContain("6 actifs");
    expect(h).toContain('aria-expanded="true"');
    expect(h).not.toMatch(/<form[^>]*class="[^"]*\bhidden\b/);
    expect(h).toContain('value="100"');
    expect(h).toContain('value="2,5"');
    expect(h).toContain("Retirer le mot « prix »");
    expect(h).toContain("Retirer le mot « pdf »");
    expect(h.match(/checked=""/g)).toHaveLength(2);
    expect(h).not.toMatch(/<button[^>]*disabled=""[^>]*>Réinitialiser/);
  });
  it("un seul filtre actif : singulier", () => {
    expect(html(createElement(IdeasFilters, { value: { wordsMin: 2 }, onChange: noop }))).toContain("1 actif");
  });
});

describe("IdeasFiltersView", () => {
  it("avec erreur : message sous le champ, aria-invalid, aria-describedby, role alert", () => {
    const h = html(
      createElement(
        IdeasFiltersView,
        viewProps({
          form: { ...EMPTY_FORM, volumeMin: "abc" },
          errors: { volumeMin: "Le volume minimal est invalide." },
        }),
      ),
    );
    expect(h).toContain("Le volume minimal est invalide.");
    expect(h).toContain('role="alert"');
    expect(h).toContain('aria-invalid="true"');
    const describedBy = /aria-describedby="([^"]*-volumeMin-error)"/.exec(h)?.[1] ?? "";
    expect(describedBy).toMatch(/-volumeMin-error$/);
    expect(h).toContain(`id="${describedBy}"`);
    expect(h).toContain("Corrigez les champs signalés");
  });
  it("sans erreur : pas d'aria-invalid sur les champs", () => {
    expect(html(createElement(IdeasFiltersView, viewProps()))).not.toContain(`aria-invalid="`);
  });
  it("ouvert : bouton aria-expanded vrai et panneau affiché", () => {
    const h = html(createElement(IdeasFiltersView, viewProps({ open: true, activeCount: 2 })));
    expect(h).toContain('aria-expanded="true"');
    expect(h).toContain("Filtres (2)");
    expect(h).toMatch(/<form[^>]*class="[^"]*\bblock\b/);
    expect(h).not.toMatch(/<form[^>]*class="[^"]*\bhidden\b/);
  });
  it("replié : panneau masqué à toutes les largeurs, bouton toujours affiché", () => {
    const h = html(createElement(IdeasFiltersView, viewProps({ open: false })));
    expect(h).toMatch(/<form[^>]*class="[^"]*\bhidden\b/);
    expect(h).not.toMatch(/lg:(block|hidden)/);
    expect(h).toMatch(/<button[^>]*aria-expanded="false"/);
  });
  it("ouvert sans filtre actif : réinitialisation présente mais désactivée", () => {
    expect(html(createElement(IdeasFiltersView, viewProps({ open: true })))).toMatch(/<button[^>]*disabled=""[^>]*>Réinitialiser/);
  });
  it("limite de 20 mots atteinte : champ désactivé", () => {
    const words = Array.from({ length: 20 }, (_, i) => `mot${i}`);
    const h = html(createElement(IdeasFiltersView, viewProps({ form: { ...EMPTY_FORM, include: words } })));
    expect(h).toContain("20 sur 20");
    expect(h).toContain("Limite atteinte");
  });
});

describe("ClusterTree", () => {
  it("trois niveaux : rôles ARIA, niveaux, déplié au premier niveau", () => {
    const h = html(createElement(ClusterTree, { clusters: TREE, selectedId: null, onSelect: noop }));
    expect(h).toContain('role="tree"');
    expect(h).toContain('aria-label="Groupes de mots-clés"');
    expect(h.match(/role="treeitem"/g)).toHaveLength(5); // Tous, Audit, 2 sous-thèmes, Tarifs
    expect(h).toContain("Tous les mots-clés");
    expect(h).toContain('aria-level="1"');
    expect(h).toContain('aria-level="2"');
    expect(h).not.toContain('aria-level="3"'); // le sous-thème « Audit technique » est replié
    expect(h).toMatch(/aria-expanded="true"[^>]*data-cluster-id="t1"/);
    expect(h).toMatch(/aria-expanded="false"[^>]*data-cluster-id="t1s1"/);
    expect(h).toContain("max-h-96");
    expect(h).toContain("overflow-y-auto");
  });
  it("statistiques : libellé, nombre de mots-clés, volume total et KD moyen", () => {
    const h = html(createElement(ClusterTree, { clusters: TREE, selectedId: null, onSelect: noop }));
    expect(h).toContain("Audit technique");
    expect(h).toContain("Volume 12 400");
    expect(h).toContain("KD moyen");
    expect(h).toContain("Difficulté 38 sur 100");
    expect(h).toMatch(/>4<span class="sr-only"> mots-clés/);
  });
  it("sans sélection : « Tous » est sélectionné ; un seul élément aria-selected vrai", () => {
    const h = html(createElement(ClusterTree, { clusters: TREE, selectedId: null, onSelect: noop }));
    expect(h.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(h).toMatch(/aria-selected="true"[^>]*data-cluster-id="__all__"/);
  });
  it("groupe sélectionné : seul ce groupe l'est, et « Tous » ne l'est plus", () => {
    const h = html(createElement(ClusterTree, { clusters: TREE, selectedId: "t2", onSelect: noop }));
    expect(h.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(h).toMatch(/aria-selected="true"[^>]*data-cluster-id="t2"/);
    expect(h).toMatch(/aria-selected="false"[^>]*data-cluster-id="__all__"/);
  });
  it("un seul arrêt de tabulation (tabindex itinérant)", () => {
    const h = html(createElement(ClusterTree, { clusters: TREE, selectedId: null, onSelect: noop }));
    expect(h.match(/tabindex="0"/g)).toHaveLength(1);
    expect(h.match(/tabindex="-1"/g)).toHaveLength(4);
  });
  it("liste vide : « Aucun groupe » sans arbre", () => {
    const h = html(createElement(ClusterTree, { clusters: [], selectedId: null, onSelect: noop }));
    expect(h).toContain("Aucun groupe");
    expect(h).not.toContain('role="tree"');
  });
  it("difficulté moyenne inconnue : « Difficulté inconnue »", () => {
    const h = html(createElement(ClusterTree, { clusters: [{ ...TREE[1], averageDifficulty: null }], selectedId: null, onSelect: noop }));
    expect(h).toContain("Difficulté inconnue");
  });
});
