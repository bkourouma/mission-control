import { describe, expect, it } from "vitest";
import { filterRows, sortRows, toCsv } from "@/components/seo/ui/data-table-logic";
import type { OverviewRow } from "@/lib/seo/rank-metrics-types";
import { buildColumns } from "./keywords-table";
import { rowSuspectText } from "./logic";

const r = (id: string, position: number | null, checked = true): OverviewRow =>
  ({ keywordId: id, query: id, tags: [], position, checked, competitorPositions: {}, features: [], ownFeatures: [] }) as unknown as OverviewRow;

describe("colonnes du tableau des mots-clés", () => {
  const columns = buildColumns([], () => undefined, "mobile", "2026-11-18T10:00:00.000Z");
  const position = columns.find((c) => c.key === "position")!;

  it("Position n'est pas numérique : le premier tri va du meilleur au pire, non classés et non relevés en bas", () => {
    expect(position.numeric).toBeFalsy();
    // Direction du premier clic de DataTable : numeric ? "desc" : "asc".
    const sorted = sortRows([r("hors", null), r("cinq", 5), r("pasrel", null, false), r("un", 1)], columns, { key: "position", direction: "asc" });
    expect(sorted.map((x) => x.keywordId.slice(0, 3))).toEqual(["un", "cin", "hor", "pas"]);
  });
  it("colonnes « Dernier relevé » et « Autre appareil » présentes", () => {
    expect(columns.map((c) => c.key)).toEqual(expect.arrayContaining(["checkedAt", "otherDevice"]));
    expect(columns.find((c) => c.key === "checkedAt")!.csv!(r("a", 1))).toBeNull();
  });
  it("export CSV de la position : « Hors top 100 »", () => {
    expect(position.csv!(r("a", null))).toBe("Hors top 100");
    expect(position.csv!(r("a", null, false))).toBe("pas relevé");
  });
  it("Variation : infobulle explicite", () => {
    expect(columns.find((c) => c.key === "places")!.title).toBe("Places gagnées depuis le relevé précédent (positif = vous montez)");
  });
});

describe("même requête suivie dans deux lieux : lieu visible, exporté et cherchable", () => {
  const withPlace = (id: string, query: string, place: string | null): OverviewRow => ({ ...r(id, 3), query, ...(place ? { place } : {}) }) as OverviewRow;
  const rows = [withPlace("k1", "agence web", null), withPlace("k2", "agence web", "Abidjan, Côte d'Ivoire"), withPlace("k3", "agence seo", null)];
  const columns = buildColumns([], () => undefined, "mobile", "2026-11-18T10:00:00.000Z", "Côte d'Ivoire");

  it("colonne « Lieu » juste après « Mot-clé », masquée sur téléphone ; lieu propre, sinon le nom du pays du site", () => {
    expect(columns.slice(0, 2).map((c) => [c.key, c.header])).toEqual([
      ["query", "Mot-clé"],
      ["place", "Lieu"],
    ]);
    const place = columns.find((c) => c.key === "place")!;
    expect(place.hideOnMobile).toBe(true);
    expect(rows.map((row) => place.accessor(row))).toEqual(["Côte d'Ivoire", "Abidjan, Côte d'Ivoire", "Côte d'Ivoire"]);
    // Sans nom du lieu du site (ancien appel) : repli lisible, jamais vide.
    expect(buildColumns([], () => undefined).find((c) => c.key === "place")!.accessor(rows[0]!)).toBe("Lieu du site");
  });

  it("export CSV : colonne « Lieu » ; les deux lignes d'« agence web » se distinguent", () => {
    const csv = toCsv(columns, rows).split(/\r?\n/);
    expect(csv[0]!.split(";").slice(0, 2)).toEqual(["Mot-clé", "Lieu"]);
    expect(csv.slice(1, 3).map((line) => line.split(";").slice(0, 2).join(" | "))).toEqual(["agence web | Côte d'Ivoire", "agence web | Abidjan, Côte d'Ivoire"]);
  });

  it("recherche du tableau : trouve aussi par lieu (clés « query », « place », « tags »)", () => {
    const keys = ["query", "place", "tags"];
    expect(filterRows(rows, columns, "abidjan", keys).map((x) => x.keywordId)).toEqual(["k2"]);
    expect(filterRows(rows, columns, "agence web", keys).map((x) => x.keywordId)).toEqual(["k1", "k2"]);
  });

  it("tri par lieu possible et stable entre les deux lignes d'une requête", () => {
    const sorted = sortRows(rows, columns, { key: "place", direction: "asc" });
    expect(sorted.map((x) => x.keywordId)).toEqual(["k2", "k1", "k3"]);
  });

  it("mention textuelle « À confirmer » pour les relevés SUSPECT uniquement", () => {
    expect(rowSuspectText({ checked: true, status: "SUSPECT" })).toBe("À confirmer");
    expect(rowSuspectText({ checked: true, status: "OK" })).toBeNull();
    expect(rowSuspectText({ checked: false, status: "SUSPECT" })).toBeNull();
    expect(rowSuspectText({ checked: true })).toBeNull();
  });
});

describe("export CSV : intitulés et ordre figés", () => {
  it("en-tête du fichier", () => {
    const columns = buildColumns([{ domain: "concurrent.test", name: null }], () => undefined, "mobile", "2026-11-18T10:00:00.000Z");
    expect(toCsv(columns, []).trim()).toBe(
      "Mot-clé;Lieu;Position;Dernier relevé;Autre appareil;Variation;concurrent.test;Volume;Trafic estimé;Difficulté;Intention;CPC;Éléments SERP;Étiquettes;Page classée",
    );
  });
});
