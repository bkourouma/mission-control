import { describe, expect, it } from "vitest";
import { aggregateGscRows, auditReferenceDate, gscUrlKey, isGscStale, metricsForPage, shiftDay } from "./gsc-impact";

describe("gscUrlKey", () => {
  it("ignore le protocole, le www., la barre finale et le fragment", () => {
    expect(gscUrlKey("https://www.exemple.com/a/")).toBe("exemple.com/a");
    expect(gscUrlKey("http://exemple.com/a#x")).toBe("exemple.com/a");
    expect(gscUrlKey("https://exemple.com/a")).toBe(gscUrlKey("http://www.exemple.com/a/#haut"));
  });
  it("donne la même clé pour la racine avec ou sans barre", () => {
    expect(gscUrlKey("https://exemple.com/")).toBe("exemple.com");
    expect(gscUrlKey("https://exemple.com")).toBe("exemple.com");
  });
  it("ignore la casse de l'hôte mais garde celle du chemin", () => {
    expect(gscUrlKey("https://EXEMPLE.com/Page")).toBe("exemple.com/Page");
    expect(gscUrlKey("https://exemple.com/Page")).not.toBe(gscUrlKey("https://exemple.com/page"));
  });
  it("conserve la requête (deux paramètres = deux pages)", () => {
    expect(gscUrlKey("https://exemple.com/a?p=1")).toBe("exemple.com/a?p=1");
    expect(gscUrlKey("https://exemple.com/a?p=1")).not.toBe(gscUrlKey("https://exemple.com/a?p=2"));
  });
  it("renvoie une chaîne vide pour une URL invalide ou non http", () => {
    for (const v of ["", "   ", "pas une url", "/chemin", "ftp://exemple.com/a", "mailto:a@b.c", null, undefined]) expect(gscUrlKey(v)).toBe("");
  });
});

describe("shiftDay", () => {
  it("décale d'un nombre de jours, mois et années compris", () => {
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDay("2026-01-05", -27)).toBe("2025-12-09");
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-05-10", 0)).toBe("2026-05-10");
  });
});

describe("aggregateGscRows", () => {
  it("additionne les variantes d'une même page et garde l'URL la plus visible", () => {
    const { byKey, urlByKey } = aggregateGscRows([
      { page: "https://www.exemple.com/a/", impressions: 10, clicks: 1 },
      { page: "http://exemple.com/a", impressions: 30, clicks: 4 },
      { page: "https://exemple.com/b", impressions: 5, clicks: 0 },
    ]);
    expect(byKey.get("exemple.com/a")).toEqual({ impressions: 40, clicks: 5 });
    expect(byKey.get("exemple.com/b")).toEqual({ impressions: 5, clicks: 0 });
    expect(urlByKey.get("exemple.com/a")).toBe("http://exemple.com/a");
  });
  it("ignore les lignes sans clé exploitable et les valeurs non finies", () => {
    const { byKey } = aggregateGscRows([
      { page: "n'importe quoi", impressions: 9, clicks: 9 },
      { page: "https://exemple.com/x", impressions: Number.NaN, clicks: 2 },
    ]);
    expect(byKey.size).toBe(1);
    expect(byKey.get("exemple.com/x")).toEqual({ impressions: 0, clicks: 2 });
  });
});

describe("metricsForPage", () => {
  const byKey = new Map([
    ["exemple.com/a", { impressions: 10, clicks: 1 }],
    ["exemple.com/final", { impressions: 7, clicks: 2 }],
  ]);
  it("cherche d'abord l'URL explorée", () => {
    expect(metricsForPage({ url: "https://exemple.com/a/", finalUrl: "https://exemple.com/final" }, byKey)).toEqual({ impressions: 10, clicks: 1 });
  });
  it("se rabat sur l'URL finale", () => {
    expect(metricsForPage({ url: "https://exemple.com/ancienne", finalUrl: "https://www.exemple.com/final/" }, byKey)).toEqual({ impressions: 7, clicks: 2 });
  });
  it("renvoie null pour une page inconnue ou sans URL finale", () => {
    expect(metricsForPage({ url: "https://exemple.com/inconnue", finalUrl: null }, byKey)).toBeNull();
    expect(metricsForPage({ url: "https://exemple.com/inconnue" }, byKey)).toBeNull();
    expect(metricsForPage({ url: "invalide", finalUrl: "aussi invalide" }, byKey)).toBeNull();
  });
});

describe("isGscStale", () => {
  const ref = new Date("2026-07-11T08:00:00Z");
  it("pile 10 jours de retard : non périmé ; 11 jours : périmé", () => {
    expect(isGscStale("2026-07-01", ref)).toBe(false);
    expect(isGscStale("2026-06-30", ref)).toBe(true);
    expect(isGscStale("2026-07-10", ref)).toBe(false);
  });
  it("sans date de référence (ou invalide) : jamais périmé ; dernier jour invalide : non périmé", () => {
    expect(isGscStale("2020-01-01", null)).toBe(false);
    expect(isGscStale("2020-01-01", undefined)).toBe(false);
    expect(isGscStale("2020-01-01", new Date("n'importe quoi"))).toBe(false);
    expect(isGscStale("pas un jour", ref)).toBe(false);
  });
});

describe("auditReferenceDate", () => {
  it("fin, sinon début, sinon mise en file, sinon null", () => {
    const a = new Date("2026-01-01T00:00:00Z");
    const b = new Date("2026-01-02T00:00:00Z");
    const c = new Date("2026-01-03T00:00:00Z");
    expect(auditReferenceDate({ finishedAt: a, startedAt: b, queuedAt: c })).toBe(a);
    expect(auditReferenceDate({ finishedAt: null, startedAt: b, queuedAt: c })).toBe(b);
    expect(auditReferenceDate({ finishedAt: null, startedAt: null, queuedAt: c })).toBe(c);
    expect(auditReferenceDate({})).toBeNull();
  });
});
