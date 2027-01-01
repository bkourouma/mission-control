import { describe, expect, it } from "vitest";
import type { VariationRow, VisibilitySeries } from "@/lib/seo/competitors-types";
import { competitorsSentence, diff, filterVariations, formatPointsChange, formatRankChange, formatVisibility, positionGain, topCompetitorDomains, toTrendSeries, comparisonStraddlesRankBreak } from "./format";

const series = (domain: string, isSite: boolean, values: Array<number | null>): VisibilitySeries => ({
  domain,
  isSite,
  points: values.map((value, i) => ({ week: `2026-09-${String(7 + i * 7).padStart(2, "0")}`, value })),
});

describe("competitorsSentence", () => {
  it("occupants connus ou non", () => {
    expect(competitorsSentence(null, 3)).toBe("occupants des concurrents : n/d");
    expect(competitorsSentence(0, 3)).toBe("aucun concurrent suivi ne l'occupe");
    expect(competitorsSentence(1, 3)).toBe("occupé par 1 concurrent sur 3");
    expect(competitorsSentence(2, 3)).toBe("occupé par 2 concurrents sur 3");
  });
});

describe("positionGain (même convention que « Position moy. » de l'écran Positions)", () => {
  it("une position qui diminue = places gagnées positives (amélioration, « en hausse »)", () => {
    expect(positionGain(7.2, 8)).toBe(0.8);
    expect(positionGain(9, 8)).toBe(-1);
    expect(positionGain(8, 8)).toBe(0);
  });
  it("null si l'une des moyennes manque (aucun mot-clé classé)", () => {
    expect(positionGain(null, 8)).toBeNull();
    expect(positionGain(8, null)).toBeNull();
    expect(positionGain(undefined, undefined)).toBeNull();
  });
});

describe("formats", () => {
  it("visibilité", () => {
    expect(formatVisibility(12.34)).toBe("12,3 %");
    expect(formatVisibility(null)).toBe("—");
  });
  it("points et positions", () => {
    expect(formatPointsChange(1.2)).toBe("+1,2 pt");
    expect(formatPointsChange(-3.4)).toBe("−3,4 pts");
    expect(formatRankChange(3)).toBe("+3");
    expect(formatRankChange(-2)).toBe("−2");
    expect(formatRankChange(null)).toBe("—");
  });
  it("diff", () => {
    expect(diff(5, 3)).toBe(2);
    expect(diff(null, 3)).toBeNull();
  });
});

describe("filterVariations", () => {
  const rows = [{ kind: "gained" }, { kind: "up" }, { kind: "up" }] as VariationRow[];
  it("filtre", () => {
    expect(filterVariations(rows, "all")).toHaveLength(3);
    expect(filterVariations(rows, "up")).toHaveLength(2);
    expect(filterVariations(rows, "lost")).toHaveLength(0);
  });
});

describe("séries du graphique", () => {
  const all = [series("site.com", true, [5, 6]), series("a.com", false, [10, 20]), series("b.com", false, [30, null]), series("c.com", false, [1, 2]), series("d.com", false, [50, 40])];
  it("retient les 3 meilleurs concurrents par visibilité récente", () => {
    expect(topCompetitorDomains(all)).toEqual(["d.com", "b.com", "a.com"]);
  });
  it("met le site en premier, écarte les points nuls, limite à 4 séries", () => {
    const t = toTrendSeries(all, ["b.com", "a.com", "c.com", "d.com"]);
    expect(t.map((s) => s.id)).toEqual(["site.com", "a.com", "b.com", "c.com"]);
    expect(t.find((s) => s.id === "b.com")?.points).toHaveLength(1);
  });
});

describe("comparisonStraddlesRankBreak (rupture de méthode du 28/12/2026)", () => {
  const report = (previousWeek: string, latestWeek: string) => ({ previousWeek, latestWeek, series: [{ domain: "a.com", isSite: true, points: [previousWeek, latestWeek].map((week) => ({ week, value: 10 })) }] });
  it("à cheval : avertit", () => {
    expect(comparisonStraddlesRankBreak(report("2026-12-21", "2026-12-28"))).toBe(true);
  });
  it("après la rupture : rien", () => {
    expect(comparisonStraddlesRankBreak(report("2027-01-04", "2027-01-11"))).toBe(false);
  });
});
