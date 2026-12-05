import { describe, expect, it } from "vitest";
import { computeGscUnseen, gscDataNewerThanAudit, GSC_UNSEEN_MAX_URLS, parseGscCrawlSettings } from "./checks-logic-gsc";
import { createScopeMatcher } from "./crawl-url";
import { aggregateGscRows, gscUrlKey } from "./gsc-impact";

const metricsOf = (rows: { page: string; impressions: number; clicks?: number }[], hasData = true, stale = false) => ({
  hasData,
  stale,
  lastDay: hasData ? "2026-01-28" : null,
  windowStart: "2026-01-01",
  windowEnd: "2026-01-28",
  ...aggregateGscRows(rows.map((r) => ({ clicks: 0, ...r }))),
});
const matcher = createScopeMatcher({ id: "s", domain: "exemple.com", scope: "DOMAIN", scopeValue: "exemple.com" });
const keys = (...urls: string[]) => new Set(urls.map(gscUrlKey));

describe("computeGscUnseen", () => {
  it("rapporte les adresses absentes de l'audit, triées par impressions, avec la fenêtre", () => {
    const m = metricsOf([
      { page: "https://exemple.com/connue", impressions: 500 },
      { page: "https://exemple.com/b", impressions: 10, clicks: 1 },
      { page: "https://exemple.com/a", impressions: 90, clicks: 4 },
    ]);
    const r = computeGscUnseen(m, keys("https://exemple.com/connue"), matcher.inScope);
    expect(r).toEqual({ count: 2, windowStart: "2026-01-01", windowEnd: "2026-01-28", urls: [{ url: "https://exemple.com/a", impressions: 90, clicks: 4 }, { url: "https://exemple.com/b", impressions: 10, clicks: 1 }] });
  });
  it("rapproche par clé : www, barre finale, http/https n'en font pas des adresses absentes", () => {
    const m = metricsOf([{ page: "https://www.exemple.com/page/", impressions: 20 }]);
    expect(computeGscUnseen(m, keys("http://exemple.com/page"), matcher.inScope)).toBeNull();
  });
  it("silence sans données Search Console, ou sans impressions", () => {
    expect(computeGscUnseen(metricsOf([], false), new Set(), matcher.inScope)).toBeNull();
    expect(computeGscUnseen(metricsOf([{ page: "https://exemple.com/z", impressions: 0 }]), new Set(), matcher.inScope)).toBeNull();
  });
  it("écarte les fichiers évidents et les adresses hors portée", () => {
    const m = metricsOf([
      { page: "https://exemple.com/doc.pdf", impressions: 50 },
      { page: "https://exemple.com/img/photo.JPG", impressions: 50 },
      { page: "https://autre-site.org/page", impressions: 50 },
      { page: "https://exemple.com/page-vraie", impressions: 5 },
    ]);
    expect(computeGscUnseen(m, new Set(), matcher.inScope)?.urls.map((u) => u.url)).toEqual(["https://exemple.com/page-vraie"]);
  });
  it("respecte une portée en sous-dossier", () => {
    const sub = createScopeMatcher({ id: "s", domain: "exemple.com", scope: "SUBFOLDER", scopeValue: "exemple.com/blog" });
    const m = metricsOf([{ page: "https://exemple.com/blog/a", impressions: 5 }, { page: "https://exemple.com/boutique/b", impressions: 50 }]);
    expect(computeGscUnseen(m, new Set(), sub.inScope)?.urls.map((u) => u.url)).toEqual(["https://exemple.com/blog/a"]);
  });
  it("silence si les données Search Console sont périmées (stale)", () => {
    const m = metricsOf([{ page: "https://exemple.com/a", impressions: 50 }], false, true);
    expect(computeGscUnseen(m, new Set(), matcher.inScope)).toBeNull();
    expect(computeGscUnseen({ ...metricsOf([{ page: "https://exemple.com/a", impressions: 50 }]), stale: true }, new Set(), matcher.inScope)).toBeNull();
  });
  it("silence si la source « site » est désactivée (exploration par liste d'adresses seule)", () => {
    const m = metricsOf([{ page: "https://exemple.com/a", impressions: 50 }]);
    expect(computeGscUnseen(m, new Set(), matcher.inScope, { sourceSite: false })).toBeNull();
    expect(computeGscUnseen(m, new Set(), matcher.inScope, { sourceSite: true })).not.toBeNull();
  });
  it("écarte une adresse exclue par une règle d'exclusion", () => {
    const m = metricsOf([{ page: "https://exemple.com/admin/page", impressions: 50 }, { page: "https://exemple.com/blog/a", impressions: 5 }]);
    expect(computeGscUnseen(m, new Set(), matcher.inScope, { excludeRules: ["/admin/"] })?.urls.map((u) => u.url)).toEqual(["https://exemple.com/blog/a"]);
  });
  it("écarte une adresse hors des règles d'inclusion", () => {
    const m = metricsOf([{ page: "https://exemple.com/boutique/x", impressions: 50 }, { page: "https://exemple.com/blog/a", impressions: 5 }]);
    expect(computeGscUnseen(m, new Set(), matcher.inScope, { includeRules: ["/blog/"] })?.urls.map((u) => u.url)).toEqual(["https://exemple.com/blog/a"]);
    expect(computeGscUnseen(metricsOf([{ page: "https://exemple.com/boutique/x", impressions: 50 }]), new Set(), matcher.inScope, { includeRules: ["/blog/"] })).toBeNull();
  });
  it("retire les paramètres de suivi avant le rapprochement : l'adresse explorée sans paramètre correspond", () => {
    const m = metricsOf([{ page: "https://exemple.com/page?utm_source=news&id=2", impressions: 30 }]);
    const audit = keys("https://exemple.com/page?id=2");
    expect(computeGscUnseen(m, audit, matcher.inScope)?.count).toBe(1);
    expect(computeGscUnseen(m, audit, matcher.inScope, { stripParams: ["utm_*"] })).toBeNull();
  });
  it("additionne les variantes qui n'en font plus qu'une après retrait des paramètres", () => {
    const m = metricsOf([
      { page: "https://exemple.com/p?utm_source=a", impressions: 30, clicks: 1 },
      { page: "https://exemple.com/p?utm_source=b", impressions: 20, clicks: 2 },
    ]);
    expect(computeGscUnseen(m, new Set(), matcher.inScope, { stripParams: ["utm_source"] })).toEqual({
      count: 1, windowStart: "2026-01-01", windowEnd: "2026-01-28", urls: [{ url: "https://exemple.com/p", impressions: 50, clicks: 3 }],
    });
  });
  it("plafonne la liste à 50 adresses mais compte toutes les adresses", () => {
    const m = metricsOf(Array.from({ length: 120 }, (_, i) => ({ page: `https://exemple.com/u${i}`, impressions: 1000 - i })));
    const r = computeGscUnseen(m, new Set(), matcher.inScope)!;
    expect(r.count).toBe(120);
    expect(r.urls).toHaveLength(GSC_UNSEEN_MAX_URLS);
    expect(r.urls[0].impressions).toBe(1000);
  });
});

describe("parseGscCrawlSettings", () => {
  const DEFAULTS = { sourceSite: true, includeRules: [], excludeRules: [], stripParams: [] };
  it("lit les réglages du snapshot", () => {
    const raw = JSON.stringify({ sourceSite: false, includeRules: ["/blog/"], excludeRules: ["/admin/"], stripParams: ["utm_*"] });
    expect(parseGscCrawlSettings(raw)).toEqual({ sourceSite: false, includeRules: ["/blog/"], excludeRules: ["/admin/"], stripParams: ["utm_*"] });
  });
  it("snapshot illisible, vide, ancien ou mal typé : valeurs par défaut du robot, sans exception", () => {
    for (const raw of ["", "pas du json", "null", "[]", "{}", null, undefined]) expect(parseGscCrawlSettings(raw), String(raw)).toEqual(DEFAULTS);
    expect(parseGscCrawlSettings(JSON.stringify({ sourceSite: "non", includeRules: "x", stripParams: [1, "a"] }))).toEqual({ ...DEFAULTS, stripParams: ["a"] });
  });
});

describe("données Search Console plus récentes que l'audit", () => {
  const m = metricsOf([{ page: "https://exemple.com/a", impressions: 50 }]); // windowEnd 2026-01-28
  it("gscDataNewerThanAudit : strictement postérieur au jour UTC de la fin de l'audit", () => {
    expect(gscDataNewerThanAudit("2026-01-28", new Date("2026-01-27T23:59:59Z"))).toBe(true);
    expect(gscDataNewerThanAudit("2026-01-28", new Date("2026-01-28T00:00:00Z"))).toBe(false);
    expect(gscDataNewerThanAudit("2026-01-28", new Date("2026-02-10T08:00:00Z"))).toBe(false);
    expect(gscDataNewerThanAudit(null, new Date())).toBe(false);
    expect(gscDataNewerThanAudit("2026-01-28", null)).toBe(false);
    expect(gscDataNewerThanAudit("2026-01-28", undefined)).toBe(false);
  });
  it("muet quand la fin des données est postérieure à la fin de l'audit", () => {
    expect(computeGscUnseen(m, new Set(), matcher.inScope, undefined, new Date("2026-01-20T10:00:00Z"))).toBeNull();
  });
  it("inchangé quand les données sont antérieures ou égales à la fin de l'audit, ou sans date", () => {
    expect(computeGscUnseen(m, new Set(), matcher.inScope, undefined, new Date("2026-01-28T10:00:00Z"))?.count).toBe(1);
    expect(computeGscUnseen(m, new Set(), matcher.inScope, undefined, new Date("2026-03-01T00:00:00Z"))?.count).toBe(1);
    expect(computeGscUnseen(m, new Set(), matcher.inScope)?.count).toBe(1);
  });
});
