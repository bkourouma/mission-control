import { describe, expect, it } from "vitest";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { checkTrend, competitorStats, ctrOf, isOwnDomain, normalizeQuery, ownResult, visibility, visibilitySeries, weekOf, type SerpResult, type Snapshot } from "@/lib/serp";

const r = (position: number, url: string): SerpResult => ({ position, domain: new URL(url).hostname.replace(/^www\./, ""), url, title: "" });

describe("lecture d'une page de résultats", () => {
  it("reconnaît le site, avec ou sans www, et ses sous-domaines", () => {
    expect(isOwnDomain("blog.exemple.com", "exemple.com")).toBe(true);
    expect(isOwnDomain("exemple.com", "www.exemple.com")).toBe(true);
    expect(isOwnDomain("autreexemple.com", "exemple.com")).toBe(false);
    expect(ownResult([r(1, "https://a.com/"), r(4, "https://www.exemple.com/p")], "exemple.com")?.position).toBe(4);
    expect(ownResult([r(1, "https://a.com/")], "exemple.com")).toBeNull();
  });

  it("une même recherche s'écrit d'une seule façon", () => {
    expect(normalizeQuery("  Logiciel   Gestion  IMMOBILIÈRE ")).toBe("logiciel gestion immobilière");
  });
});

describe("part de visibilité et concurrents", () => {
  it("100 % = 1er partout, 0 = absent ; la 1re place pèse bien plus que la 8e", () => {
    expect(visibility([1, 1], 2)).toBe(100);
    expect(visibility([null, null], 2)).toBe(0);
    expect(visibility([], 0)).toBe(0);
    expect(ctrOf(1)).toBeGreaterThan(ctrOf(8) * 5);
    expect(ctrOf(null)).toBe(0);
    // une seule courbe de taux de clic dans l'application : celle de seo/rank-ctr.ts
    for (const p of [1, 2, 3, 8, 10, 11, 50]) expect(ctrOf(p)).toBe(ctrAt(p));
    expect(visibility([3], 1)).toBe(Math.round((ctrAt(3) / ctrAt(1)) * 1000) / 10);
  });

  const site = "exemple.com";
  const latest: Snapshot[] = [
    { query: "q1", checkedAt: "2026-10-12T00:00:00Z", results: [r(1, "https://lead.com/a"), r(2, "https://lead.com/b"), r(3, "https://exemple.com/x")] },
    { query: "q2", checkedAt: "2026-10-12T00:00:00Z", results: [r(1, "https://lead.com/c"), r(2, "https://riser.com/")] },
  ];
  const previous: Snapshot[] = [{ query: "q1", checkedAt: "2026-10-05T00:00:00Z", results: [r(1, "https://lead.com/a"), r(5, "https://exemple.com/x"), r(6, "https://riser.com/")] }];

  it("classe les domaines, compte un domaine une fois par recherche, et met le site dans la liste même s'il est loin", () => {
    const stats = competitorStats(latest, previous, site);
    expect(stats.map((s) => s.domain)).toEqual(["lead.com", "riser.com", "exemple.com"]);
    const lead = stats[0];
    expect(lead).toMatchObject({ keywords: 2, top3: 2, avgPosition: 1, visibility: 100, self: false, bestUrl: "https://lead.com/a" });
    expect(stats.find((s) => s.self)).toMatchObject({ keywords: 1, avgPosition: 3 });
  });

  it("la tendance compare les mêmes mots-clés (q2 n'a pas de relevé précédent)", () => {
    const stats = competitorStats(latest, previous, site);
    const mine = stats.find((s) => s.self)!;
    // q1 seul : 3e (0,10) contre 5e (0,05) → +16,6 points (33,3 % contre 16,7 %, arrondis) sur une base de 0,30.
    expect(mine.change).toBeCloseTo(16.6, 1);
    expect(stats.find((s) => s.domain === "lead.com")!.change).toBe(0);
    expect(competitorStats(latest, [], site)[0].change).toBeNull();
  });

  it("le site absent de toutes les 1res pages apparaît quand même, à 0 %", () => {
    const stats = competitorStats([latest[1]], [], site);
    expect(stats.find((s) => s.self)).toMatchObject({ visibility: 0, keywords: 0, avgPosition: null });
  });

  it("courbe semaine par semaine (dernier relevé de la semaine pour chaque mot-clé)", () => {
    const series = visibilitySeries([...previous, ...latest, { ...latest[0], checkedAt: "2026-10-11T08:00:00Z", results: [] }], ["exemple.com", "lead.com"], site);
    expect(series.map((p) => [p.week, p.keywords])).toEqual([
      ["2026-10-05", 1], // q1 relevé deux fois cette semaine-là : seul le dernier (le 11, vide) compte
      ["2026-10-12", 2],
    ]);
    expect(series[0].values["lead.com"]).toBe(0);
    expect(series[1].values["lead.com"]).toBe(100);
    expect(weekOf("2026-10-18T23:00:00Z")).toBe("2026-10-12"); // dimanche → lundi précédent
  });
});

describe("relevés", () => {
  it("tendance d'une position entre deux relevés", () => {
    expect(checkTrend(3, 5)).toBe("up");
    expect(checkTrend(7, 5)).toBe("down");
    expect(checkTrend(5, 5)).toBe("same");
    expect(checkTrend(4, null)).toBe("entered");
    expect(checkTrend(null, 4)).toBe("left");
    expect(checkTrend(4, undefined)).toBeNull();
  });
});
