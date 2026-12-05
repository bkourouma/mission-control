import { describe, expect, it } from "vitest";
import { parseInventoryQuery } from "@/lib/seo/content-inventory/list";
import { ariaSort, inventoryCsvHref, inventoryHref, noSource, pageLabel, sortHref, sourceNotices, windowsSentence } from "./logic";

const q = (s: string) => parseInventoryQuery(new URLSearchParams(s));

describe("inventoryHref", () => {
  it("omet les valeurs par défaut", () => {
    expect(inventoryHref("a", q(""))).toBe("/seo/a/contenus");
  });
  it("garde filtres et tri, remet la page à 1", () => {
    expect(inventoryHref("a", q("statut=performant&q=riz&tri=path:asc&page=3"), { status: "a-fusionner" })).toBe("/seo/a/contenus?statut=a-fusionner&q=riz&tri=path%3Aasc");
  });
  it("applique la page demandée", () => {
    expect(inventoryHref("a", q("statut=performant"), { page: 4 })).toBe("/seo/a/contenus?statut=performant&page=4");
  });
  it("encode l'identifiant du site", () => {
    expect(inventoryHref("a b", q(""))).toBe("/seo/a%20b/contenus");
  });
});

describe("inventoryCsvHref", () => {
  it("mêmes filtres et tri, sans page ni taille", () => {
    expect(inventoryCsvHref("a", q("statut=performant&q=é&tri=path:asc&page=3&taille=20"))).toBe("/api/seo/a/contenus?statut=performant&q=%C3%A9&tri=path%3Aasc&format=csv");
  });
});

describe("tri", () => {
  it("premier clic : sens par défaut ; second clic : inverse", () => {
    expect(sortHref("a", q(""), "path")).toBe("/seo/a/contenus?tri=path%3Aasc");
    expect(sortHref("a", q(""), "impressions90")).toBe("/seo/a/contenus?tri=impressions90%3Adesc");
    expect(sortHref("a", q("tri=path:asc"), "path")).toBe("/seo/a/contenus?tri=path%3Adesc");
    expect(sortHref("a", q(""), "clicks90")).toBe("/seo/a/contenus?tri=clicks90%3Aasc");
  });
  it("aria-sort", () => {
    expect(ariaSort(q(""), "clicks90")).toBe("descending");
    expect(ariaSort(q("tri=path:asc"), "path")).toBe("ascending");
    expect(ariaSort(q(""), "path")).toBe("none");
  });
});

describe("sourceNotices", () => {
  const full = { hasAudit: true, hasGsc: true, hasGa4: true, gscProperty: true, ga4Property: true };
  it("aucun message quand tout est présent", () => {
    expect(sourceNotices("a", full)).toEqual([]);
  });
  it("Search Console non reliée : lien vers les paramètres", () => {
    const [n] = sourceNotices("a", { ...full, hasGsc: false, gscProperty: false });
    expect(n.key).toBe("gsc");
    expect(n.link?.href).toBe("/seo/a/parametres");
  });
  it("Search Console reliée sans données : lien vers l'écran Search Console", () => {
    const [n] = sourceNotices("a", { ...full, hasGsc: false });
    expect(n.link?.href).toBe("/seo/a/search-console");
  });
  it("sans audit : lien vers l'audit ; sans GA4 : message dédié", () => {
    const notices = sourceNotices("a", { ...full, hasAudit: false, hasGa4: false, ga4Property: false });
    expect(notices.map((n) => n.key)).toEqual(["audit", "ga4"]);
    expect(notices[0].link?.href).toBe("/seo/a/audit");
    expect(notices[1].text).toContain("n'est pas relié");
  });
  it("noSource", () => {
    expect(noSource({ hasAudit: false, hasGsc: false, hasGa4: false })).toBe(true);
    expect(noSource({ hasAudit: false, hasGsc: true, hasGa4: false })).toBe(false);
  });
});

describe("textes", () => {
  it("pageLabel", () => expect(pageLabel(2, 5)).toBe("Page 2 sur 5"));
  it("windowsSentence", () => {
    const r = (from: string, to: string) => ({ from, to });
    const s = windowsSentence({ gsc90: r("2026-08-31", "2026-11-28"), gscPrevious90: r("2026-06-02", "2026-08-30"), gsc28: r("2026-11-01", "2026-11-28"), ga4: r("2026-08-06", "2026-11-03") }, null);
    expect(s).toContain("Search Console");
    expect(s).toContain("Google Analytics 4");
    expect(windowsSentence(null, null)).toBe("");
    expect(windowsSentence(null, r("2026-08-06", "2026-11-03"))).toContain("Google Analytics 4");
  });
});
