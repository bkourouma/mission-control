import { describe, expect, it } from "vitest";
import { MAX_FILTER_CONDITIONS, MAX_FILTER_DEPTH, isFilterGroup, parsePageFilter, type FilterGroup } from "@/lib/seo/audit/types-filter";
import {
  addCondition,
  addGroup,
  canAddCondition,
  canAddGroup,
  coerceValue,
  countConditions,
  createDefaultCondition,
  createDefaultFilter,
  createEmptyGroup,
  WILDCARD_HELP,
  describeFilter,
  isWildcardRestricted,
  filterDepth,
  getNodeAt,
  removeNode,
  setCombinator,
  setConditionField,
  setConditionOperator,
  setConditionValue,
  toggleCombinator,
  validateFilter,
} from "./filter-builder-logic";
import { FILTER_AND, FILTER_INVALID, FILTER_NESTED, FILTER_SIMPLE, VALID_FILTERS } from "./fixtures-filter";

function ok(r: { ok: boolean; filter?: FilterGroup; error?: string }): FilterGroup {
  if (!r.ok || !r.filter) throw new Error(r.error ?? "échec");
  return r.filter;
}

describe("création", () => {
  it("la condition et le filtre par défaut sont valides", () => {
    expect(createDefaultCondition()).toEqual({ field: "statusCode", op: "gte", value: 400 });
    expect(parsePageFilter(createDefaultFilter()).ok).toBe(true);
  });
  it("un groupe vide est invalide (message français)", () => {
    const r = validateFilter(createEmptyGroup());
    expect(r).toEqual({ ok: false, error: "Un groupe de filtres ne peut pas être vide." });
  });
});

describe("ajout", () => {
  it("ajoute une condition sans modifier l'arbre d'origine", () => {
    const base = createDefaultFilter();
    const copie = JSON.stringify(base);
    const next = ok(addCondition(base, []));
    expect(next.children).toHaveLength(2);
    expect(JSON.stringify(base)).toBe(copie);
  });
  it("ajoute un sous-groupe valide à un chemin donné", () => {
    const next = ok(addGroup(createDefaultFilter(), []));
    expect(isFilterGroup(next.children[1])).toBe(true);
    expect(validateFilter(next).ok).toBe(true);
    expect(countConditions(next)).toBe(2);
  });
  it("refuse un chemin qui ne désigne pas un groupe", () => {
    expect(addCondition(createDefaultFilter(), [0]).ok).toBe(false);
    expect(addGroup(createDefaultFilter(), [5]).ok).toBe(false);
  });
  it("refuse de dépasser la profondeur maximale", () => {
    let f = createDefaultFilter();
    let path: number[] = [];
    for (let niveau = 1; niveau < MAX_FILTER_DEPTH; niveau++) {
      f = ok(addGroup(f, path));
      // le nouveau sous-groupe est le dernier enfant du groupe visé
      path = [...path, (getNodeAt(f, path) as FilterGroup).children.length - 1];
    }
    expect(filterDepth(f)).toBe(MAX_FILTER_DEPTH);
    const refus = addGroup(f, path);
    expect(refus.ok).toBe(false);
    if (!refus.ok) expect(refus.error).toContain("niveaux");
    expect(canAddGroup(f, path)).toBe(false);
    expect(canAddCondition(f)).toBe(true);
    expect(parsePageFilter(f).ok).toBe(true);
  });
  it("refuse de dépasser 20 conditions", () => {
    let f = createDefaultFilter();
    for (let i = 1; i < MAX_FILTER_CONDITIONS; i++) f = ok(addCondition(f, []));
    expect(countConditions(f)).toBe(MAX_FILTER_CONDITIONS);
    expect(canAddCondition(f)).toBe(false);
    const refus = addCondition(f, []);
    expect(refus.ok).toBe(false);
    expect(addGroup(f, []).ok).toBe(false);
    expect(parsePageFilter(f).ok).toBe(true);
  });
});

describe("suppression", () => {
  it("retire une condition", () => {
    const next = removeNode(FILTER_AND, [0]);
    expect(next.children).toEqual([{ field: "indexable", op: "eq", value: true }]);
  });
  it("retire un sous-groupe devenu vide", () => {
    let f = removeNode(FILTER_NESTED, [1, 0]);
    expect((f.children[1] as FilterGroup).children).toHaveLength(1);
    f = removeNode(f, [1, 0]);
    expect(f.children).toHaveLength(1);
    expect(isFilterGroup(f.children[0])).toBe(false);
  });
  it("ne retire jamais la racine ; chemin invalide : inchangé", () => {
    expect(removeNode(FILTER_AND, [])).toBe(FILTER_AND);
    expect(removeNode(FILTER_AND, [9])).toBe(FILTER_AND);
  });
});

describe("changement de champ", () => {
  it("conserve opérateur et valeur si compatibles (nombre -> nombre)", () => {
    const f = setConditionField(FILTER_SIMPLE, [0], "depth");
    expect(f.children[0]).toEqual({ field: "depth", op: "gte", value: 400 });
  });
  it("réinitialise l'opérateur et la valeur si incompatibles (nombre -> booléen)", () => {
    const f = setConditionField(FILTER_SIMPLE, [0], "indexable");
    expect(f.children[0]).toEqual({ field: "indexable", op: "eq", value: true });
    expect(validateFilter(f).ok).toBe(true);
  });
  it("nombre -> texte : opérateur remis au premier permis, valeur texte vide", () => {
    const f = setConditionField(FILTER_SIMPLE, [0], "title");
    expect(f.children[0]).toEqual({ field: "title", op: "eq", value: "" });
  });
  it("conserve « est vide » (sans valeur) entre champs qui le permettent", () => {
    const f = setConditionField(FILTER_NESTED, [1, 0], "h1");
    expect((f.children[1] as FilterGroup).children[0]).toEqual({ field: "h1", op: "isEmpty" });
  });
  it("champ inconnu : arbre inchangé", () => {
    expect(setConditionField(FILTER_SIMPLE, [0], "nimporte" as never)).toBe(FILTER_SIMPLE);
  });
});

describe("changement d'opérateur", () => {
  it("supprime la valeur pour est vide / n'est pas vide", () => {
    const f = setConditionOperator(FILTER_SIMPLE, [0], "isEmpty");
    expect(f.children[0]).toEqual({ field: "statusCode", op: "isEmpty" });
    expect("value" in f.children[0]).toBe(false);
    expect(validateFilter(f).ok).toBe(true);
  });
  it("redonne une valeur en quittant est vide", () => {
    const vide = setConditionOperator(FILTER_SIMPLE, [0], "isNotEmpty");
    const f = setConditionOperator(vide, [0], "lt");
    expect(f.children[0]).toEqual({ field: "statusCode", op: "lt", value: 0 });
  });
  it("refuse un opérateur non permis pour le type", () => {
    expect(setConditionOperator(FILTER_SIMPLE, [0], "contains")).toEqual(FILTER_SIMPLE);
  });
});

describe("conversion de valeur", () => {
  it("nombre : virgule décimale, vide et texte refusés", () => {
    expect(coerceValue("number", "12,5")).toBe(12.5);
    expect(coerceValue("number", " 7 ")).toBe(7);
    expect(coerceValue("number", "")).toBeUndefined();
    expect(coerceValue("number", "abc")).toBeUndefined();
    expect(coerceValue("number", Number.NaN)).toBeUndefined();
  });
  it("booléen : oui / non / true / false", () => {
    expect(coerceValue("boolean", "oui")).toBe(true);
    expect(coerceValue("boolean", "Non")).toBe(false);
    expect(coerceValue("boolean", "false")).toBe(false);
    expect(coerceValue("boolean", "peut-être")).toBeUndefined();
  });
  it("texte : converti en chaîne et borné à 500 caractères", () => {
    expect(coerceValue("text", 42)).toBe("42");
    expect(coerceValue("text", "x".repeat(900))).toHaveLength(500);
  });
  it("setConditionValue convertit selon le champ et supprime la valeur si illisible", () => {
    const f = setConditionValue(FILTER_SIMPLE, [0], "301");
    expect(f.children[0]).toEqual({ field: "statusCode", op: "gte", value: 301 });
    const vide = setConditionValue(FILTER_SIMPLE, [0], "");
    expect(vide.children[0]).toEqual({ field: "statusCode", op: "gte" });
    const r = validateFilter(vide);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("Code HTTP");
  });
  it("sans effet quand l'opérateur n'attend pas de valeur", () => {
    expect(setConditionValue(FILTER_NESTED, [1, 0], "x")).toEqual(FILTER_NESTED);
  });
});

describe("combinateur", () => {
  it("bascule ET <-> OU sur le groupe adressé seulement", () => {
    const f = toggleCombinator(FILTER_NESTED, [1]);
    expect((f.children[1] as FilterGroup).combinator).toBe("and");
    expect(f.combinator).toBe("and");
    expect(toggleCombinator(FILTER_AND, []).combinator).toBe("or");
  });
  it("setCombinator est idempotent", () => {
    expect(setCombinator(FILTER_AND, [], "and")).toBe(FILTER_AND);
  });
});

describe("comptage et lecture", () => {
  it("compte les conditions et la profondeur", () => {
    expect(countConditions(FILTER_NESTED)).toBe(3);
    expect(filterDepth(FILTER_NESTED)).toBe(2);
    expect(filterDepth(FILTER_SIMPLE)).toBe(1);
  });
  it("getNodeAt", () => {
    expect(getNodeAt(FILTER_NESTED, [])).toBe(FILTER_NESTED);
    expect(getNodeAt(FILTER_NESTED, [1, 1])).toEqual({ field: "metaDescription", op: "isEmpty" });
    expect(getNodeAt(FILTER_NESTED, [0, 0])).toBeUndefined();
  });
});

describe("validation", () => {
  it("les maquettes valides passent", () => {
    for (const f of VALID_FILTERS) expect(validateFilter(f).ok).toBe(true);
  });
  it("renvoie le message d'erreur français tel quel", () => {
    const r = parsePageFilter(FILTER_INVALID);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("n'est pas permis");
  });
});

describe("phrase lisible", () => {
  it("décrit un filtre ET", () => {
    expect(describeFilter(FILTER_AND)).toBe("Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui");
  });
  it("met les sous-groupes entre parenthèses et gère les opérateurs sans valeur", () => {
    expect(describeFilter(FILTER_NESTED)).toBe("Indexable est égal à oui ET (Titre est vide OU Méta description est vide)");
  });
  it("guillemets pour le texte, groupe vide", () => {
    const f: FilterGroup = { combinator: "or", children: [{ field: "url", op: "contains", value: "/blog/" }] };
    expect(describeFilter(f)).toBe("URL contient « /blog/ »");
    expect(describeFilter(createEmptyGroup())).toBe("(aucune condition)");
  });
});

describe("caractères % et _ refusés dans les recherches de texte", () => {
  const texte = (op: "contains" | "notContains" | "startsWith" | "endsWith", value: string): FilterGroup => ({ combinator: "and", children: [{ field: "url", op, value }] });
  it("refuse % et _ pour contient, ne contient pas, commence par, se termine par", () => {
    for (const op of ["contains", "notContains", "startsWith", "endsWith"] as const) {
      for (const v of ["50%", "a_b"]) {
        const r = validateFilter(texte(op, v));
        expect(r.ok).toBe(false);
        if (!r.ok) expect(r.error).toBe("« URL » : les caractères % et _ ne sont pas acceptés dans cette recherche.");
      }
    }
  });
  it("refuse aussi dans un sous-groupe et pour un champ liste", () => {
    const imbrique: FilterGroup = { combinator: "and", children: [FILTER_SIMPLE.children[0], texte("contains", "x_y")] };
    expect(validateFilter(imbrique).ok).toBe(false);
    const liste: FilterGroup = { combinator: "and", children: [{ field: "schemaTypes", op: "contains", value: "Local_Business" }] };
    const r = validateFilter(liste);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("Types de données structurées");
  });
  it("accepte % et _ avec « est égal à » et les textes sans joker", () => {
    expect(validateFilter(texte("contains", "/blog/")).ok).toBe(true);
    expect(validateFilter({ combinator: "and", children: [{ field: "url", op: "eq", value: "a_b%" }] }).ok).toBe(true);
  });
  it("expose l'aide et la liste des opérateurs concernés", () => {
    expect(WILDCARD_HELP).toBe("Les caractères % et _ ne sont pas acceptés dans cette recherche.");
    expect(isWildcardRestricted("contains")).toBe(true);
    expect(isWildcardRestricted("eq")).toBe(false);
  });
});
