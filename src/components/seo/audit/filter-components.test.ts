import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MAX_FILTER_CONDITIONS, type FilterGroup } from "@/lib/seo/audit/types-filter";
import { ColumnPicker } from "./column-picker";
import { DEFAULT_EXPLORER_COLUMNS, MAX_EXPLORER_COLUMNS } from "./columns-logic";
import { FilterBuilder } from "./filter-builder";
import { FILTER_AND, FILTER_NESTED, FILTER_SIMPLE } from "./fixtures-filter";

const noop = () => undefined;
const rendre = (props: Parameters<typeof FilterBuilder>[0]) => renderToStaticMarkup(createElement(FilterBuilder, props));

describe("FilterBuilder", () => {
  it("sans filtre : message et bouton d'ajout, pas d'Effacer", () => {
    const html = rendre({ value: null, onChange: noop, onApply: noop });
    expect(html).toContain("Aucun filtre");
    expect(html).toContain("Ajouter une condition");
    expect(html).not.toContain("Effacer");
    expect(html).not.toContain('role="alert"');
  });
  it("affiche libellés associés, options, boutons et résumé", () => {
    const html = rendre({ value: FILTER_AND, onChange: noop, onApply: noop });
    expect(html).toContain("Code HTTP");
    expect(html).toContain("est supérieur ou égal à");
    expect(html).toMatch(/<label[^>]*for="[^"]+-champ"[^>]*>Champ<\/label>/);
    expect(html).toContain("Opérateur");
    expect(html).toContain("Valeur");
    expect(html).toContain('aria-label="Retirer la condition"');
    expect(html).toContain("Ajouter une condition");
    expect(html).toContain("Ajouter un groupe");
    expect(html).toContain("Appliquer");
    expect(html).toContain("Effacer");
    expect(html).toContain("Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui");
    expect(html).not.toContain('role="alert"');
  });
  it("offre tous les champs ; booléen : Oui / Non sans opérateurs de comparaison", () => {
    const html = rendre({ value: FILTER_AND, onChange: noop });
    expect(html).toContain("Poids du JavaScript (octets)");
    expect(html).toContain("<option value=\"true\" selected=\"\">Oui</option>");
    expect(html).toContain("<option value=\"false\">Non</option>");
    expect(html).not.toContain("Appliquer");
  });
  it("opérateur sans valeur : pas de champ Valeur", () => {
    const html = rendre({ value: { combinator: "and", children: [{ field: "title", op: "isEmpty" }] }, onChange: noop });
    expect(html).toContain("est vide");
    expect(html).not.toContain(">Valeur<");
  });
  it("groupes imbriqués nommés, combinaison ET / OU exposée", () => {
    const html = rendre({ value: FILTER_NESTED, onChange: noop });
    expect(html).toContain('aria-label="Groupe principal, combiné par ET"');
    expect(html).toContain('aria-label="Sous-groupe 2, combiné par OU"');
    expect(html).toContain("Retirer le groupe");
    expect(html).toContain('aria-pressed="true"');
  });
  it("filtre invalide : erreur role=alert, résumé masqué, Appliquer désactivé", () => {
    const html = rendre({ value: { combinator: "and", children: [{ field: "statusCode", op: "gte" }] }, onChange: noop, onApply: noop });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Une valeur est attendue pour « Code HTTP ».");
    expect(html).not.toContain("Résumé");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Appliquer<\/button>/);
  });
  it("groupe vide : erreur affichée", () => {
    const html = rendre({ value: { combinator: "and", children: [] }, onChange: noop });
    expect(html).toContain("Un groupe de filtres ne peut pas être vide.");
  });
  it("20 conditions : ajouts désactivés", () => {
    const plein: FilterGroup = { combinator: "and", children: Array.from({ length: MAX_FILTER_CONDITIONS }, () => ({ field: "statusCode" as const, op: "gte" as const, value: 400 })) };
    const html = rendre({ value: plein, onChange: noop });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:<svg[^>]*><\/svg>|<svg[\s\S]*?<\/svg>)Ajouter une condition<\/button>/);
  });
  it("aide sur % et _ sous la valeur pour « contient », « commence par », « se termine par »", () => {
    for (const op of ["contains", "startsWith", "endsWith"] as const) {
      const html = rendre({ value: { combinator: "and", children: [{ field: "url", op, value: "/blog/" }] }, onChange: noop });
      expect(html).toContain("Les caractères % et _ ne sont pas acceptés dans cette recherche.");
      expect(html).toMatch(/aria-describedby="[^"]+-aide"/);
    }
    expect(rendre({ value: FILTER_AND, onChange: noop })).not.toContain("ne sont pas acceptés");
    const egal = rendre({ value: { combinator: "and", children: [{ field: "url", op: "eq", value: "a" }] }, onChange: noop });
    expect(egal).not.toContain("ne sont pas acceptés");
  });
  it("% saisi : erreur affichée et Appliquer désactivé", () => {
    const html = rendre({ value: { combinator: "and", children: [{ field: "url", op: "contains", value: "50%" }] }, onChange: noop, onApply: noop });
    expect(html).toContain('role="alert"');
    expect(html).toContain("« URL » : les caractères % et _ ne sont pas acceptés dans cette recherche.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Appliquer<\/button>/);
  });
  it("filtre trop long pour l'adresse : bloquant par défaut, avertissement avec allowLongFilter", () => {
    const long: FilterGroup = { combinator: "or", children: Array.from({ length: 12 }, (_, i) => ({ field: "url" as const, op: "contains" as const, value: `/chemin-${i}/${"a".repeat(150)}` })) };
    const bloque = rendre({ value: long, onChange: noop, onApply: noop });
    expect(bloque).toContain('role="alert"');
    expect(bloque).toMatch(/<button[^>]*disabled=""[^>]*>Appliquer<\/button>/);
    const libre = rendre({ value: long, onChange: noop, onApply: noop, allowLongFilter: true });
    expect(libre).not.toContain('role="alert"');
    expect(libre).toContain("sans partage d&#x27;adresse");
    expect(libre).not.toMatch(/<button[^>]*disabled=""[^>]*>Appliquer<\/button>/);
  });
  it("disabled : champs désactivés", () => {
    const html = rendre({ value: FILTER_SIMPLE, onChange: noop, disabled: true });
    expect(html).toMatch(/<select[^>]*disabled=""/);
  });
});

describe("ColumnPicker", () => {
  const rendreMenu = (props: Partial<Parameters<typeof ColumnPicker>[0]> = {}) =>
    renderToStaticMarkup(createElement(ColumnPicker, { value: DEFAULT_EXPLORER_COLUMNS, onChange: noop, ...props }));

  it("fermé : seulement le bouton avec le nombre de colonnes", () => {
    const html = rendreMenu();
    expect(html).toContain(`Colonnes (${DEFAULT_EXPLORER_COLUMNS.length})`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Réinitialiser");
  });
  it("ouvert : cases à cocher, réinitialisation, déplacement nommé", () => {
    const html = rendreMenu({ defaultOpen: true });
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Colonnes affichées"');
    expect(html).toContain("Réinitialiser");
    expect(html).toContain("Code HTTP");
    expect(html).toContain("Empreinte du contenu");
    expect(html).toContain('aria-label="Monter la colonne Code HTTP"');
    // 41 colonnes : les 39 d'origine + « Images au format ancien » et « Images sans largeur ou sans hauteur » (chantier seo-rivaliser).
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(41);
    expect(html).toContain("Images au format ancien");
    expect(html).toContain("Images sans largeur ou sans hauteur");
    expect((html.match(/<input type="checkbox"[^>]*checked=""/g) ?? []).length).toBe(DEFAULT_EXPLORER_COLUMNS.length);
  });
  it("la colonne URL ne peut pas être décochée", () => {
    const html = rendreMenu({ defaultOpen: true });
    expect(html).toMatch(/<input type="checkbox" disabled=""[^>]*checked=""\/><span[^>]*>URL<\/span>/);
  });
  it("limite atteinte : cases restantes désactivées et message", () => {
    const douze = ["url", "statusCode", "depth", "responseMs", "title", "h1", "indexable", "inlinks", "wordCount", "lang", "canonical", "h1Count"] as const;
    expect(douze).toHaveLength(MAX_EXPLORER_COLUMNS);
    const html = rendreMenu({ value: douze, defaultOpen: true });
    expect(html).toContain("Limite atteinte");
    expect(html).toContain(`Colonnes (${MAX_EXPLORER_COLUMNS})`);
  });
});
