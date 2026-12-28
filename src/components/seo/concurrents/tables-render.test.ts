import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { VariationRow } from "@/lib/seo/competitors-types";
import { STICKY_ACTION_WIDE } from "../search-console/sticky-action";
import { VariationsTable } from "./variations-table";

const row = (change: number): VariationRow => ({
  keywordId: `k${change}`,
  query: `mot ${change}`,
  volume: 10,
  before: 10,
  after: 10 - change,
  change,
  kind: change > 0 ? "up" : "down",
  url: null,
});
const html = (change: number) => renderToStaticMarkup(createElement(VariationsTable, { rows: [row(change)], depth: 100, fileName: "v" }));

describe("VariationsTable : accord de « place »", () => {
  it("une place au singulier, plusieurs au pluriel, dans les deux sens", () => {
    expect(html(1)).toMatch(/ de 1 place</);
    expect(html(-1)).toMatch(/ de 1 place</);
    expect(html(4)).toMatch(/ de 4 places</);
    expect(html(-4)).toMatch(/ de 4 places</);
    expect(html(4)).not.toContain("(s)");
  });
});

describe("colonne d'action des tableaux de concurrents", () => {
  it("ne se colle qu'à partir de « xl » : en dessous, elle cacherait les données", () => {
    for (const cls of STICKY_ACTION_WIDE.split(" ")) expect(cls).toMatch(/^xl:/);
  });
});
