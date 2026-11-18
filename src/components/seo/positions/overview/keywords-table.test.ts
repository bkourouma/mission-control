import { describe, expect, it } from "vitest";
import { sortRows } from "@/components/seo/ui/data-table-logic";
import type { OverviewRow } from "@/lib/seo/rank-metrics-types";
import { buildColumns } from "./keywords-table";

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
