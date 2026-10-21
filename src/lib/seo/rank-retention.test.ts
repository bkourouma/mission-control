import { describe, expect, it } from "vitest";
import type { RankResult } from "@/lib/seo/rank-types";
import { reduceRankResults, retentionCutoffWeek } from "@/lib/seo/rank-retention";

function top100(): RankResult[] {
  return Array.from({ length: 100 }, (_, i) => [i + 1, `site${i + 1}.com`] as RankResult);
}

describe("retentionCutoffWeek", () => {
  it("lundi de la semaine précédente", () => {
    // 21 octobre 2026 = mercredi -> lundi courant 19 octobre -> seuil 12 octobre
    expect(retentionCutoffWeek(new Date("2026-10-21T10:00:00Z"))).toBe("2026-10-12");
  });
  it("un lundi est dans sa propre semaine", () => {
    expect(retentionCutoffWeek(new Date("2026-10-19T00:00:00Z"))).toBe("2026-10-12");
  });
  it("un dimanche appartient à la semaine qui finit", () => {
    expect(retentionCutoffWeek(new Date("2026-10-18T23:59:59Z"))).toBe("2026-10-05");
  });
  it("passe le changement d'année", () => {
    expect(retentionCutoffWeek(new Date("2027-01-05T00:00:00Z"))).toBe("2026-12-28");
  });
});

describe("reduceRankResults", () => {
  it("garde le top 20 et l'ordre", () => {
    const out = reduceRankResults(top100(), []);
    expect(out).toHaveLength(20);
    expect(out.map((r) => r[0])).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it("garde les concurrents et leurs sous-domaines, quel que soit le rang, pas les faux amis", () => {
    const input: RankResult[] = [
      ...top100().slice(0, 20),
      [35, "concurrent.com", "https://concurrent.com/a"],
      [60, "blog.concurrent.com"],
      [70, "autreconcurrent.com"],
      [90, "autre.fr"],
    ];
    const out = reduceRankResults(input, ["Concurrent.com", "https://www.autre.fr/"]);
    expect(out.slice(20)).toEqual([
      [35, "concurrent.com", "https://concurrent.com/a"],
      [60, "blog.concurrent.com"],
      [90, "autre.fr"],
    ]);
  });

  it("idempotente et ne touche pas une liste déjà courte", () => {
    const once = reduceRankResults(top100(), ["site50.com"]);
    expect(once).toHaveLength(21);
    expect(reduceRankResults(once, ["site50.com"])).toEqual(once);
    const short: RankResult[] = [[1, "a.com", "https://a.com"]];
    expect(reduceRankResults(short, [])).toEqual(short);
  });

  it("écarte les entrées mal formées", () => {
    const bad = [[1, "a.com"], "x", [null, "b.com"], [2, 5]] as unknown as RankResult[];
    expect(reduceRankResults(bad, [])).toEqual([[1, "a.com"]]);
  });
});
