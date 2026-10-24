import { describe, expect, it } from "vitest";
import { buildAuthorityComparison, type SummaryEntry } from "./compare";
import type { BacklinksSummary } from "./types";

const entry = (rank: number | null, extra: Partial<BacklinksSummary> = {}): SummaryEntry => ({
  collectedAt: "2026-10-01T10:00:00.000Z",
  summary: {
    target: "x",
    rank,
    backlinks: 100,
    referringDomains: 10,
    referringMainDomains: null,
    referringPages: null,
    referringIps: null,
    nofollowBacklinks: 25,
    dofollowBacklinks: 75,
    brokenBacklinks: null,
    spamScore: null,
    firstSeen: null,
    countries: {},
    tlds: {},
    linkTypes: {},
    ...extra,
  },
});

describe("buildAuthorityComparison", () => {
  it("une ligne par domaine, écart, tri décroissant, manquants", () => {
    const c = buildAuthorityComparison({ domain: "moi.com", entry: entry(400) }, [
      { domain: "fort.com", entry: entry(700) },
      { domain: "faible.com", entry: entry(100) },
      { domain: "absent.com", entry: null },
    ]);
    expect(c.rows.map((r) => r.domain)).toEqual(["fort.com", "moi.com", "faible.com"]);
    expect(c.rows.map((r) => r.gapToOwn)).toEqual([30, null, -30]);
    expect(c.rows[1]).toMatchObject({ isOwn: true, authority: 40, rank: 400, backlinks: 100, referringDomains: 10, dofollowPercent: 75, collectedAt: "2026-10-01T10:00:00.000Z" });
    expect(c.missing).toEqual(["absent.com"]);
  });
  it("autorité inconnue à la fin, écart null", () => {
    const c = buildAuthorityComparison({ domain: "moi.com", entry: entry(400) }, [{ domain: "inconnu.com", entry: entry(null) }, { domain: "b.com", entry: entry(10) }]);
    expect(c.rows.map((r) => r.domain)).toEqual(["moi.com", "b.com", "inconnu.com"]);
    expect(c.rows[2].gapToOwn).toBeNull();
    expect(c.rows[2].authority).toBeNull();
  });
  it("site sans donnée : écarts inconnus", () => {
    const c = buildAuthorityComparison({ domain: "moi.com", entry: null }, [{ domain: "a.com", entry: entry(500) }]);
    expect(c.rows.map((r) => r.domain)).toEqual(["a.com", "moi.com"]);
    expect(c.rows[0].gapToOwn).toBeNull();
    expect(c.rows[1]).toMatchObject({ authority: null, backlinks: null, dofollowPercent: null, collectedAt: null });
  });
  it("égalité : le site avant les concurrents, puis ordre alphabétique", () => {
    const c = buildAuthorityComparison({ domain: "m.com", entry: entry(300) }, [{ domain: "z.com", entry: entry(300) }, { domain: "a.com", entry: entry(300) }]);
    expect(c.rows.map((r) => r.domain)).toEqual(["m.com", "a.com", "z.com"]);
    expect(c.rows[1].gapToOwn).toBe(0);
  });
  it("ignore les doublons et le site lui-même parmi les concurrents ; part dofollow inconnue", () => {
    const c = buildAuthorityComparison({ domain: "m.com", entry: entry(300) }, [
      { domain: "M.com", entry: entry(900) },
      { domain: "a.com", entry: entry(100, { dofollowBacklinks: null }) },
      { domain: "a.com", entry: entry(100) },
    ]);
    expect(c.rows).toHaveLength(2);
    expect(c.rows[1].dofollowPercent).toBeNull();
  });
  it("aucun concurrent", () => {
    const c = buildAuthorityComparison({ domain: "m.com", entry: entry(300) }, []);
    expect(c.rows).toHaveLength(1);
    expect(c.missing).toEqual([]);
  });
});
