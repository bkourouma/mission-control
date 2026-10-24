import { describe, expect, it } from "vitest";
import { authorityDelta, authorityFromRank, authorityLevel, buildAuthorityCurve, dofollowPercent } from "./authority";
import type { HistoryPoint, SnapshotSummary } from "./types";

const snap = (date: string, rank: number | null, authority: number | null = rank === null ? null : Math.round(rank / 10)): SnapshotSummary => ({
  id: date,
  date,
  totalBacklinks: null,
  referringDomains: null,
  dofollow: null,
  nofollow: null,
  rank,
  authority,
  costUsd: 0,
});
const hist = (date: string, rank: number | null): HistoryPoint => ({
  date,
  rank,
  backlinks: null,
  referringDomains: null,
  newBacklinks: null,
  lostBacklinks: null,
  newReferringDomains: null,
  lostReferringDomains: null,
});

describe("authorityFromRank", () => {
  it("convertit et arrondit", () => {
    expect(authorityFromRank(0)).toBe(0);
    expect(authorityFromRank(554)).toBe(55);
    expect(authorityFromRank(555)).toBe(56);
    expect(authorityFromRank(1000)).toBe(100);
  });
  it("borne 0..100", () => {
    expect(authorityFromRank(2500)).toBe(100);
    expect(authorityFromRank(-30)).toBe(0);
  });
  it("inconnu => null", () => {
    expect(authorityFromRank(null)).toBeNull();
    expect(authorityFromRank(undefined)).toBeNull();
    expect(authorityFromRank(Number.NaN)).toBeNull();
    expect(authorityFromRank(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe("authorityDelta", () => {
  it("calcule l'écart", () => {
    expect(authorityDelta(40, 35)).toBe(5);
    expect(authorityDelta(30, 35)).toBe(-5);
    expect(authorityDelta(0, 0)).toBe(0);
  });
  it("null si l'un est inconnu", () => {
    expect(authorityDelta(null, 3)).toBeNull();
    expect(authorityDelta(3, null)).toBeNull();
  });
});

describe("dofollowPercent", () => {
  it("part sur 1 décimale", () => {
    expect(dofollowPercent(1, 2)).toBe(33.3);
    expect(dofollowPercent(80, 20)).toBe(80);
    expect(dofollowPercent(5, 0)).toBe(100);
    expect(dofollowPercent(0, 5)).toBe(0);
  });
  it("null si inconnu ou total 0", () => {
    expect(dofollowPercent(null, 3)).toBeNull();
    expect(dofollowPercent(3, null)).toBeNull();
    expect(dofollowPercent(0, 0)).toBeNull();
  });
});

describe("buildAuthorityCurve", () => {
  it("garde l'historique antérieur au premier instantané, puis les instantanés, triés", () => {
    const curve = buildAuthorityCurve(
      [snap("2026-09-10T08:00:00.000Z", 400), snap("2026-10-10T08:00:00.000Z", 450)],
      [hist("2026-07-01", 300), hist("2026-08-01", 350), hist("2026-09-10", 999), hist("2026-10-01", 999)],
    );
    expect(curve.map((p) => [p.date.slice(0, 10), p.authority, p.source])).toEqual([
      ["2026-07-01", 30, "history"],
      ["2026-08-01", 35, "history"],
      ["2026-09-10", 40, "snapshot"],
      ["2026-10-10", 45, "snapshot"],
    ]);
  });
  it("écarte les points d'autorité inconnue", () => {
    const curve = buildAuthorityCurve([snap("2026-10-10", null)], [hist("2026-08-01", null), hist("2026-09-01", 200)]);
    expect(curve).toEqual([{ date: "2026-09-01", authority: 20, source: "history" }]);
  });
  it("sans instantané, tout l'historique est gardé ; tout vide => vide", () => {
    expect(buildAuthorityCurve([], [hist("2026-08-01", 100)])).toHaveLength(1);
    expect(buildAuthorityCurve([], [])).toEqual([]);
  });
});

describe("authorityLevel", () => {
  it("seuils", () => {
    expect(authorityLevel(60)).toEqual({ label: "Forte", tone: "good" });
    expect(authorityLevel(59)).toEqual({ label: "Moyenne", tone: "ok" });
    expect(authorityLevel(30)).toEqual({ label: "Moyenne", tone: "ok" });
    expect(authorityLevel(29)).toEqual({ label: "Faible", tone: "weak" });
    expect(authorityLevel(0)).toEqual({ label: "Faible", tone: "weak" });
    expect(authorityLevel(null)).toEqual({ label: "Inconnue", tone: "unknown" });
  });
});
