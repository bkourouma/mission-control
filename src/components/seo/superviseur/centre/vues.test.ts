import { describe, expect, it } from "vitest";
import { CENTRE_VUES, VUE_DESCRIPTIONS, VUE_LABELS, vueFromSearch, vueHref } from "./vues";

const p = (s: string) => new URLSearchParams(s);

describe("vueFromSearch", () => {
  it("défaut : pilotage si absente", () => expect(vueFromSearch(p(""))).toBe("pilotage"));
  it("valeur inconnue : pilotage", () => {
    expect(vueFromSearch(p("vue=nimporte"))).toBe("pilotage");
    expect(vueFromSearch(p("vue="))).toBe("pilotage");
  });
  it("reconnaît chaque vue", () => {
    for (const v of CENTRE_VUES) expect(vueFromSearch(p(`vue=${v}`))).toBe(v);
  });
  it("a un libellé par vue", () => {
    expect(CENTRE_VUES.map((v) => VUE_LABELS[v])).toEqual(["Pilotage", "Recommandations", "Automatisations", "Journal", "Discussion"]);
  });
});

describe("VUE_DESCRIPTIONS", () => {
  it("décrit chaque onglet par une phrase", () => {
    for (const v of CENTRE_VUES) expect(VUE_DESCRIPTIONS[v].endsWith(".")).toBe(true);
  });
});

describe("vueHref", () => {
  it("pilotage retire vue et garde les filtres", () => {
    expect(vueHref("pilotage", p("vue=journal&site=a&etape=x"))).toBe("/seo/superviseur?site=a&etape=x");
    expect(vueHref("pilotage", p("vue=journal"))).toBe("/seo/superviseur");
  });
  it("les autres vues posent vue et conservent les filtres", () => {
    expect(vueHref("recommandations", p("site=a&etape=x"))).toBe("/seo/superviseur?site=a&etape=x&vue=recommandations");
    expect(vueHref("journal", p("vue=pilotage"))).toBe("/seo/superviseur?vue=journal");
  });
  it("discussion pose vue et garde la conversation ; les autres vues la retirent", () => {
    expect(vueHref("discussion", p("c=abc"))).toBe("/seo/superviseur?c=abc&vue=discussion");
    expect(vueHref("journal", p("vue=discussion&c=abc"))).toBe("/seo/superviseur?vue=journal");
    expect(vueHref("pilotage", p("vue=discussion&c=abc&site=a"))).toBe("/seo/superviseur?site=a");
  });
  it("ne modifie pas les paramètres reçus", () => {
    const cur = p("site=a");
    vueHref("journal", cur);
    expect(cur.toString()).toBe("site=a");
  });
});
