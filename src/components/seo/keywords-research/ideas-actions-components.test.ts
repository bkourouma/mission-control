import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import type { KeywordIdea, KeywordListSummary } from "@/lib/seo/keywords-research/types";
import { AddToListDialog, AddToListForm, type AddToListFormProps } from "./add-to-list-dialog";
import { createDemoKeywordsApi } from "./keywords-demo";
import { ExportDialog, ExportForm, type ExportFormProps } from "./export-dialog";
import { ActionFeedback, IdeasActionBar } from "./ideas-actions";
import type { IdeasActionSource } from "./ideas-actions-logic";
import { summarizeHandoffs } from "./ideas-actions-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const off = (tag: string | undefined): boolean => /\sdisabled=""/.test(tag ?? "");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const api = createDemoKeywordsApi({ latencyMs: 0 });
const context = { siteId: "site-1", locationCode: 2250, languageCode: "fr" };
const source: IdeasActionSource = { mode: "broad", seed: "vélo", locationCode: 2250, languageCode: "fr", filter: {} };

function idea(keyword: string): KeywordIdea {
  return { keyword, volume: 100, difficulty: 30, difficultyLevel: "easy", intent: null, cpc: null, competition: null, wordCount: 1, serpFeatures: [] };
}

function bar(selected: KeywordIdea[], filteredCount = 40) {
  return html(createElement(IdeasActionBar, { api, context, selected, source, filteredCount }));
}

describe("IdeasActionBar", () => {
  it("api factice en démonstration", () => {
    expect(api.demo).toBe(true);
  });

  it("sans sélection : boutons dépendants désactivés avec explication, export disponible", () => {
    const h = bar([]);
    expect(h).toContain("Aucun mot-clé sélectionné");
    expect(h).toContain("Cochez des lignes du tableau");
    for (const label of ["Ajouter à une liste", "Suivre les positions", "Rédiger un contenu"]) {
      const m = new RegExp(`<button[^>]*>(?:(?!</button>).)*${label}`, "s").exec(h);
      expect(off(m?.[0])).toBe(true);
    }
    const exportBtn = /<button[^>]*>(?:(?!<\/button>).)*Exporter/s.exec(h);
    expect(off(exportBtn?.[0])).toBe(false);
  });

  it("avec sélection : compteur, boutons actifs, pas d'explication", () => {
    const h = bar([idea("a"), idea("b")]);
    expect(h).toContain("2 mots-clés sélectionnés");
    expect(h).not.toContain("Cochez des lignes");
    expect(h).not.toMatch(/\sdisabled=""/);
    expect(h).toContain('aria-label="Actions sur les mots-clés"');
    expect(h).toContain('role="status"');
  });

  it("au-delà de 20 : envois désactivés avec message, ajout à une liste possible", () => {
    const h = bar(Array.from({ length: 21 }, (_, i) => idea(`m${i}`)));
    expect(h).toContain("limité à 20");
    const add = /<button[^>]*>(?:(?!<\/button>).)*Ajouter à une liste/s.exec(h);
    expect(off(add?.[0])).toBe(false);
    const track = /<button[^>]*>(?:(?!<\/button>).)*Suivre les positions/s.exec(h);
    expect(off(track?.[0])).toBe(true);
  });

  it("aucun résultat filtré : export désactivé et expliqué", () => {
    const h = bar([], 0);
    expect(h).toContain("Aucun résultat à exporter");
  });

  it("dialogues fermés : aucun contenu de dialogue", () => {
    const h = bar([idea("a")]);
    expect(h).not.toContain("Exporter les mots-clés");
    expect(h).not.toContain("Nom de la liste");
  });

  it("les dialogues fermés ne rendent rien", () => {
    expect(html(createElement(AddToListDialog, { api, items: [], open: false, onClose: () => {}, onDone: () => {} }))).toBe("");
    expect(html(createElement(ExportDialog, { api, source: { type: "ideas", ...source }, selectedKeywords: [], filteredCount: 3, open: false, onClose: () => {} }))).toBe("");
  });
});

describe("ActionFeedback", () => {
  it("rien sans retour", () => {
    expect(html(createElement(ActionFeedback, { feedback: null }))).toBe("");
  });
  it("ajout : role=status", () => {
    const h = html(createElement(ActionFeedback, { feedback: { kind: "added", message: "18 ajoutés, 2 déjà dans la liste" } }));
    expect(h).toContain('role="status"');
    expect(h).toContain("18 ajoutés");
  });
  it("refus : role=alert", () => {
    expect(html(createElement(ActionFeedback, { feedback: { kind: "refused", message: "Trop de mots." } }))).toContain('role="alert"');
  });
  it("envoi : bilan, lien interne, échecs en alerte", () => {
    const summary = summarizeHandoffs("tracking", [
      { keyword: "a", result: { message: "ok", href: "/seo/site-1/positions", created: true } },
      { keyword: "b", error: new ApiError(409, "Refusé.") },
    ]);
    const h = html(createElement(ActionFeedback, { feedback: { kind: "handoff", to: "tracking", summary } }));
    expect(h).toContain('role="status"');
    expect(h).toContain("1 envoyé, 1 en échec");
    expect(h).toContain('href="/seo/site-1/positions"');
    expect(h).toContain("Ouvrir le suivi des positions");
    expect(h).toContain('role="alert"');
    expect(h).toContain("« b » : Refusé.");
  });
  it("envoi vers supervisor_blog : lien vers le superviseur SEO", () => {
    const summary = summarizeHandoffs("supervisor_blog", [
      { keyword: "audit seo", result: { message: "ok", href: "/seo/superviseur?site=site-1&etape=tout", created: true } },
    ]);
    const h = html(createElement(ActionFeedback, { feedback: { kind: "handoff", to: "supervisor_blog", summary } }));
    expect(h).toContain("Ajouter au blog (Superviseur) : 1 envoyé.");
    expect(h).toContain('href="/seo/superviseur?site=site-1&amp;etape=tout"');
    expect(h).toContain("Ouvrir le superviseur SEO");
  });
});

const lists: KeywordListSummary[] = [
  { id: "l1", name: "Blog", tags: [], itemCount: 12, updatedAt: "2026-10-01T00:00:00.000Z" },
  { id: "l2", name: "Boutique", tags: ["b"], itemCount: 0, updatedAt: "2026-10-02T00:00:00.000Z" },
];

function addProps(over: Partial<AddToListFormProps> = {}): AddToListFormProps {
  return {
    loading: false,
    loadError: null,
    lists,
    mode: "existing",
    listId: "",
    name: "",
    tagsText: "",
    nameError: null,
    tagsError: null,
    busy: false,
    error: null,
    result: null,
    onModeChange: () => {},
    onListChange: () => {},
    onNameChange: () => {},
    onTagsChange: () => {},
    onSubmit: () => {},
    onClose: () => {},
    ...over,
  };
}

describe("AddToListForm", () => {
  const render = (props: Partial<AddToListFormProps> = {}) => html(createElement(AddToListForm, addProps(props)));

  it("liste existante : sélecteur natif lié à son label, options avec effectifs", () => {
    const h = render();
    expect(h).toContain("<select");
    expect(h).toMatch(/<label[^>]*for="[^"]+-list"[^>]*>Liste[<][/]label>/);
    expect(h).toContain("Blog (12)");
    expect(h).toContain("Boutique (0)");
    expect(h).toContain("Une liste existante");
    expect(h).toContain("Une nouvelle liste");
    // Rien de choisi : l'ajout est désactivé.
    expect(off(/<button[^>]*type="submit"[^>]*>/.exec(h)?.[0])).toBe(true);
  });

  it("liste choisie : l'ajout est possible", () => {
    const h = render({ listId: "l1" });
    expect(off(/<button[^>]*type="submit"[^>]*>/.exec(h)?.[0])).toBe(false);
  });

  it("chargement : état annoncé, pas de formulaire de choix", () => {
    const h = render({ loading: true, lists: [] });
    expect(h).toContain("Chargement de vos listes");
    expect(h).not.toContain("<select");
  });

  it("aucune liste : message vide et création directe", () => {
    const h = render({ lists: [], mode: "existing" });
    expect(h).toContain("Vous n’avez pas encore de liste : créez-en une.");
    expect(h).toContain("Nom de la liste");
    expect(h).toContain("Étiquettes (facultatif)");
    expect(h).toContain("Séparez les étiquettes par des virgules");
    expect(h).not.toContain("<select");
  });

  it("nouvelle liste : erreurs de champ en role=alert, champ marqué invalide", () => {
    const h = render({ mode: "new", name: "", nameError: "Indiquez le nom de la liste.", tagsError: "Au plus 20 étiquettes." });
    expect(h).toContain("Indiquez le nom de la liste.");
    expect(h).toContain("Au plus 20 étiquettes.");
    expect(h).toContain('aria-invalid="true"');
    expect(h.match(/role="alert"/g)).toHaveLength(2);
  });

  it("erreur 409 lisible, 402 via l'encart de service", () => {
    expect(render({ error: new ApiError(409, "Une liste porte déjà ce nom.") })).toContain("Une liste porte déjà ce nom");
    const h = render({ error: new ApiError(402, "Plafond atteint.") });
    expect(h).toContain("Plafond de dépense des recherches atteint");
    expect(h).toContain('role="alert"');
  });

  it("occupé : tout est désactivé et le bouton l'annonce", () => {
    const h = render({ busy: true, listId: "l1" });
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Ajout en cours…");
    expect(h).toMatch(/<fieldset[^>]*disabled=""/);
    expect(off(/<button[^>]*type="submit"[^>]*>/.exec(h)?.[0])).toBe(true);
  });

  it("terminé : bilan en role=status et bouton Fermer", () => {
    const h = render({ listId: "l1", result: "18 ajoutés, 2 déjà dans la liste — liste « Blog »." });
    expect(h).toContain('role="status"');
    expect(h).toContain("18 ajoutés, 2 déjà dans la liste");
    expect(h).toContain("Fermer");
    expect(h).not.toContain('type="submit"');
  });
});

function exportProps(over: Partial<ExportFormProps> = {}): ExportFormProps {
  return {
    format: "csv",
    scope: "selection",
    columns: ["keyword", "volume"],
    selectedCount: 3,
    filteredCount: 120,
    busy: false,
    error: null,
    done: null,
    onFormatChange: () => {},
    onScopeChange: () => {},
    onColumnChange: () => {},
    onSubmit: () => {},
    onClose: () => {},
    ...over,
  };
}

describe("ExportForm", () => {
  const render = (props: Partial<ExportFormProps> = {}) => html(createElement(ExportForm, exportProps(props)));

  it("formats, portées avec effectifs, colonnes et mention de sécurité", () => {
    const h = render();
    expect(h).toContain("CSV (tableur, texte)");
    expect(h).toContain("XLSX (Excel)");
    expect(h).toContain("La sélection (3)");
    expect(h).toContain("Tous les résultats filtrés (120)");
    expect(h).toContain("Les cellules qui commencent par = + - @ sont neutralisées pour éviter l’exécution de formules dans Excel.");
    expect(h.match(/type="checkbox"/g)).toHaveLength(17);
    expect(h).toContain("Mot-clé");
    expect(h).toContain("Éléments de la page de résultats");
    expect(h).toContain("CSV · 3 mots-clés sélectionnés · 2 colonnes");
    expect(h).toContain("Colonnes (2)");
  });

  it("formats en boutons radio, le format courant coché", () => {
    const h = render({ format: "xlsx" });
    expect(h.match(/type="radio"/g)).toHaveLength(4);
    expect(h).toMatch(/checked=""[^>]*value="xlsx"/);
  });

  it("sélection vide : la première portée est désactivée, les résultats filtrés servent", () => {
    const h = render({ selectedCount: 0, scope: "selection" });
    expect(h).toContain("La sélection (0)");
    expect(off(/<input[^>]*value="selection"[^>]*>/.exec(h)?.[0])).toBe(true);
    expect(/<input[^>]*value="filtered"[^>]*>/.exec(h)?.[0]).toContain("checked");
    expect(h).toContain("Aucune ligne n’est cochée");
    expect(h).toContain("120 résultats filtrés");
  });

  it("une seule colonne : elle ne peut pas être décochée", () => {
    const h = render({ columns: ["keyword"] });
    const boxes = h.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [];
    expect(boxes.filter((b) => off(b))).toHaveLength(1);
    expect(h).toContain("Au moins une colonne doit rester cochée.");
  });

  it("erreur du serveur affichée telle quelle en role=alert", () => {
    const h = render({ error: "L'export Excel n'est pas disponible avec les données de démonstration." });
    expect(h).toContain('role="alert"');
    expect(h).toContain("L&#x27;export Excel n&#x27;est pas disponible avec les données de démonstration.");
  });

  it("occupé : champs et boutons désactivés", () => {
    const h = render({ busy: true });
    expect(h).toContain("Préparation du fichier…");
    expect((h.match(/<fieldset[^>]*disabled=""/g) ?? []).length).toBe(3);
    expect(off(/<button[^>]*type="submit"[^>]*>/.exec(h)?.[0])).toBe(true);
  });

  it("aucun résultat filtré : téléchargement désactivé", () => {
    const h = render({ selectedCount: 0, filteredCount: 0 });
    expect(off(/<button[^>]*type="submit"[^>]*>/.exec(h)?.[0])).toBe(true);
  });

  it("terminé : confirmation en role=status", () => {
    const h = render({ done: "Fichier « mots-cles.csv » téléchargé." });
    expect(h).toContain('role="status"');
    expect(h).toContain("téléchargé");
  });
});
