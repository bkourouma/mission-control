import { describe, expect, it } from "vitest";
import {
  CSV_BOM,
  csvBlob,
  csvCell,
  filterRows,
  neutralizeFormula,
  normalizeText,
  paginate,
  sortRows,
  toCsv,
  type LogicColumn,
} from "./data-table-logic";

interface Row {
  id: number;
  nom: string | null;
  clics: number | null;
}

const columns: LogicColumn<Row>[] = [
  { key: "nom", header: "Mot-clé", accessor: (r) => r.nom },
  { key: "clics", header: "Clics", accessor: (r) => r.clics },
];

const rows: Row[] = [
  { id: 1, nom: "zèbre", clics: 5 },
  { id: 2, nom: "Écureuil", clics: null },
  { id: 3, nom: "abeille", clics: 12 },
  { id: 4, nom: null, clics: 5 },
  { id: 5, nom: "Énergie", clics: 100 },
];
const ids = (list: Row[]) => list.map((r) => r.id);

describe("sortRows", () => {
  it("trie les nombres en croissant et décroissant, nulles en dernier dans les deux sens", () => {
    expect(ids(sortRows(rows, columns, { key: "clics", direction: "asc" }))).toEqual([1, 4, 3, 5, 2]);
    expect(ids(sortRows(rows, columns, { key: "clics", direction: "desc" }))).toEqual([5, 3, 1, 4, 2]);
  });
  it("trie les textes en collation française (É entre e et f)", () => {
    expect(sortRows(rows, columns, { key: "nom", direction: "asc" }).map((r) => r.nom)).toEqual(["abeille", "Écureuil", "Énergie", "zèbre", null]);
    expect(sortRows(rows, columns, { key: "nom", direction: "desc" }).map((r) => r.nom)).toEqual(["zèbre", "Énergie", "Écureuil", "abeille", null]);
  });
  it("est stable, même en descendant", () => {
    // ids 1 et 4 ont 5 clics : ils gardent leur ordre d'origine
    expect(ids(sortRows(rows, columns, { key: "clics", direction: "desc" })).slice(2, 4)).toEqual([1, 4]);
  });
  it("ne modifie pas l'original et ignore une clé inconnue", () => {
    const copy = [...rows];
    sortRows(rows, columns, { key: "clics", direction: "asc" });
    expect(rows).toEqual(copy);
    expect(ids(sortRows(rows, columns, { key: "inconnue", direction: "asc" }))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(sortRows(rows, columns, null))).toEqual([1, 2, 3, 4, 5]);
  });
  it("gère un tableau vide et les NaN comme des valeurs nulles", () => {
    expect(sortRows([], columns, { key: "clics", direction: "asc" })).toEqual([]);
    const withNan: Row[] = [{ id: 1, nom: "a", clics: Number.NaN }, { id: 2, nom: "b", clics: 1 }];
    expect(ids(sortRows(withNan, columns, { key: "clics", direction: "desc" }))).toEqual([2, 1]);
  });
  it("trie des textes mixtes avec nombres : nombres avant textes", () => {
    const mixed = [{ v: "b" }, { v: 3 }, { v: "a" }, { v: 1 }];
    const cols: LogicColumn<{ v: string | number }>[] = [{ key: "v", header: "V", accessor: (r) => r.v }];
    expect(sortRows(mixed, cols, { key: "v", direction: "asc" }).map((r) => r.v)).toEqual([1, 3, "a", "b"]);
  });
});

describe("filterRows", () => {
  it("ignore la casse et les accents", () => {
    expect(ids(filterRows(rows, columns, "ENERGIE"))).toEqual([5]);
    expect(ids(filterRows(rows, columns, "ecureuil"))).toEqual([2]);
    expect(ids(filterRows(rows, columns, "énergie"))).toEqual([5]);
  });
  it("exige tous les mots, sur les colonnes déclarées", () => {
    expect(ids(filterRows(rows, columns, "abeille 12"))).toEqual([3]);
    expect(ids(filterRows(rows, columns, "abeille 12", ["nom"]))).toEqual([]);
    expect(ids(filterRows(rows, columns, "100", ["nom"]))).toEqual([]);
  });
  it("renvoie tout pour une recherche vide, rien si rien ne correspond", () => {
    expect(filterRows(rows, columns, "   ")).toHaveLength(5);
    expect(filterRows(rows, columns, "introuvable")).toEqual([]);
    expect(filterRows([], columns, "a")).toEqual([]);
  });
  it("normalise les accents", () => {
    expect(normalizeText("Éléphant À")).toBe("elephant a");
  });
});

describe("paginate", () => {
  it("découpe en pages", () => {
    expect(paginate(312, 1, 25)).toEqual({ page: 1, pageSize: 25, pageCount: 13, total: 312, start: 0, end: 25 });
    expect(paginate(312, 13, 25)).toMatchObject({ page: 13, start: 300, end: 312 });
  });
  it("ramène une page hors bornes à la plus proche", () => {
    expect(paginate(50, 99, 25)).toMatchObject({ page: 2, start: 25, end: 50 });
    expect(paginate(50, 0, 25)).toMatchObject({ page: 1, start: 0 });
    expect(paginate(50, -4, 25).page).toBe(1);
    expect(paginate(50, Number.NaN, 25).page).toBe(1);
  });
  it("gère zéro ligne, taille invalide, dernière page pleine", () => {
    expect(paginate(0, 3, 25)).toEqual({ page: 1, pageSize: 25, pageCount: 1, total: 0, start: 0, end: 0 });
    expect(paginate(10, 1, 0).pageSize).toBe(25);
    expect(paginate(50, 2, 25).pageCount).toBe(2);
    expect(paginate(51, 1, 25).pageCount).toBe(3);
  });
});

describe("export CSV", () => {
  it("écrit les en-têtes, séparateur ;, CRLF, virgule décimale", () => {
    const data: Row[] = [{ id: 1, nom: "alpha", clics: 1.5 }, { id: 2, nom: "beta", clics: 3 }];
    expect(toCsv(columns, data)).toBe("Mot-clé;Clics\r\nalpha;1,5\r\nbeta;3\r\n");
  });
  it("gère le tableau vide (en-têtes seuls)", () => {
    expect(toCsv(columns, [])).toBe("Mot-clé;Clics\r\n");
  });
  it("protège « ; », guillemets et retours à la ligne", () => {
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell('dit "oui"')).toBe('"dit ""oui"""');
    expect(csvCell("ligne1\nligne2")).toBe('"ligne1\nligne2"');
    expect(csvCell("l1\r\nl2")).toBe('"l1\r\nl2"');
  });
  it("neutralise l'injection de formule", () => {
    for (const bad of ["=SOMME(A1)", "+1", "-1+2", "@cmd", "\tx", "  =1+1", " +33", " -2", " @a", " \t=1"]) {
      expect(neutralizeFormula(bad)).toBe(`'${bad}`);
    }
    expect(csvCell("=1;2")).toBe("\"'=1;2\"");
    expect(csvCell("normal")).toBe("normal");
  });
  it("ne neutralise pas les nombres négatifs (ce sont des nombres)", () => {
    expect(csvCell(-2.5)).toBe("-2,5");
  });
  it("laisse vides les valeurs nulles ou non finies", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
    expect(csvCell(Number.POSITIVE_INFINITY)).toBe("");
  });
  it("utilise csv() quand il est fourni", () => {
    const cols: LogicColumn<Row>[] = [{ key: "c", header: "Taux", accessor: () => "12 %", csv: () => 0.12 }];
    expect(toCsv(cols, [rows[0]])).toBe("Taux\r\n0,12\r\n");
  });
  it("le téléchargement ajoute le BOM UTF-8", async () => {
    const blob = csvBlob("é;1\r\n");
    expect(blob.type).toContain("text/csv");
    const bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
    expect(bytes.slice(0, 3)).toEqual([0xef, 0xbb, 0xbf]);
    expect(CSV_BOM).toBe("\uFEFF");
  });
});
