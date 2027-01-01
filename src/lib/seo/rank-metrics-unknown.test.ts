import { describe, expect, it } from "vitest";
import { computeDomainMetrics } from "@/lib/seo/competitors-rank";
import { positionNoteOf } from "@/lib/seo/rank-metrics-core";
import { buildLandscapeView, buildOverviewView, buildPagesView } from "@/lib/seo/rank-metrics";
import { rankedBasisLabel } from "@/lib/seo/rank-metrics-average";
import { positionCsv, rowSuspectText } from "@/components/seo/positions/overview/logic";
import { matchesRule } from "@/lib/seo/rank-filters";
import type { RankDataset, RankPoint } from "@/lib/seo/rank-metrics-types";
import { makeDataset, type TestPoint } from "@/lib/seo/rank-test-helpers";

/** Relevés incertains : une absence non établie ne compte ni comme 100 ni comme une disparition ; un rang trouvé compte toujours. */

const AS_OF = "2026-10-20T10:00:00.000Z";
const W1 = "2026-10-12";
const W2 = "2026-10-19";

const KEYWORDS = [{ id: "a", volume: 100 }, { id: "b", volume: 100 }];
const POINTS: TestPoint[] = [
  ["a", W1, 4, "https://exemple.com/a"],
  ["b", W1, 6, "https://exemple.com/b"],
  ["a", W2, 2, "https://exemple.com/a"],
  ["b", W2, null],
];

function dataset(patch: Partial<RankPoint>): RankDataset {
  const ds = makeDataset({ keywords: KEYWORDS, points: POINTS });
  return {
    ...ds,
    asOf: AS_OF,
    points: ds.points.map((p) => ({ ...p, checkedAt: `${p.weekStart}T06:00:00.000Z`, ...(p.keywordId === "b" && p.weekStart === W2 ? patch : {}) })),
  };
}

const truncated = dataset({ measure: "unknown", depthRead: 30 });

describe("relevé d'absence non établie", () => {
  it("Paysage : exclu de la moyenne, jamais sorti du top 100, nombre exclu affiché", () => {
    const v = buildLandscapeView(truncated);
    expect(v.averagePositionBasis).toEqual({ ranked: 1, total: 1, excluded: 1 });
    expect(rankedBasisLabel(v.averagePositionBasis)).toBe("1 classé sur 1 · 1 non mesuré, exclu du calcul");
    expect(v.unrankedCount).toBe(0);
    expect(v.distribution).toMatchObject({ unranked: 0, checked: 1 });
    expect(v.moves).toMatchObject({ left: 0, up: 1, same: 0 });
    expect(v.topLosses).toEqual([]);
  });

  it("Vue d'ensemble : libellé du relevé tronqué à la place de « Hors top 100 », aucun mouvement", () => {
    const row = buildOverviewView(truncated, new Map(), { proposals: [] }).rows.find((r) => r.keywordId === "b")!;
    expect(row).toMatchObject({ position: null, checked: true, kind: null, places: null, positionNote: "Non mesuré au-delà du rang 30" });
    expect(positionCsv(row)).toBe("Non mesuré au-delà du rang 30");
    expect(rowSuspectText(row)).toBeNull();
    expect(matchesRule(row, { id: "1", type: "position", min: null, max: null, unranked: true, unchecked: false })).toBe(false);
  });

  it("Pages : la cible du mot-clé non mesuré n'est pas dite « Hors top 100 »", () => {
    expect(buildPagesView(truncated).states.unranked).toBe(0);
    expect(buildPagesView(truncated).excludedTargets).toBe(1);
  });

  it("une absence établie compte toujours", () => {
    const v = buildLandscapeView(dataset({ measure: "absent" }));
    expect(v.unrankedCount).toBe(1);
    expect(v.moves.left).toBe(1);
  });

  it("un rang trouvé compte, même sur un relevé faible à confirmer", () => {
    const ds = dataset({ position: 70, measure: "ranked", weak: true, status: "SUSPECT", confirmStatus: "PENDING", checkedAt: "2026-10-20T06:00:00.000Z" });
    expect(buildLandscapeView(ds).averagePositionBasis).toEqual({ ranked: 2, total: 2 });
    const row = buildOverviewView(ds, new Map(), { proposals: [] }).rows.find((r) => r.keywordId === "b")!;
    expect(rowSuspectText(row)).toBe("À confirmer");
  });
});

describe("libellés", () => {
  const base = { position: null, measure: "unknown" as const, weak: true, status: "SUSPECT" as const, checkedAt: "2026-10-20T06:00:00.000Z" };
  it("vérification en cours, puis expirée ou plafonnée", () => {
    expect(positionNoteOf({ ...base, confirmStatus: "PENDING" }, AS_OF)).toBe("À confirmer");
    expect(positionNoteOf({ ...base, confirmStatus: "PENDING" }, "2026-10-22T10:00:00.000Z")).toBe("Non confirmé");
    expect(positionNoteOf({ ...base, confirmStatus: "UNCONFIRMED_CAP" }, AS_OF)).toBe("Non confirmé");
    expect(positionNoteOf({ ...base, confirmStatus: "EXPIRED" }, AS_OF)).toBe("Non confirmé");
  });
});

describe("résumé du Paysage avec un mot-clé non mesuré", () => {
  it("parle des mots-clés mesurés, avec le bon accord", () => {
    const text = buildLandscapeView(truncated).summary.join(" ");
    expect(text).toContain("de son mot-clé mesuré");
    expect(text).not.toContain("mot-clé suivi");
  });
});

describe("trafic estimé sans aucune donnée de demande", () => {
  const sans = makeDataset({ keywords: [{ id: "a" }, { id: "b" }], points: POINTS });

  it("Paysage, Vue d'ensemble et Pages : absent, jamais 0", () => {
    expect(buildLandscapeView(sans).estimatedTraffic.value).toBeNull();
    expect(buildOverviewView(sans, new Map(), { proposals: [] }).series.map((w) => w.estimatedTraffic)).toEqual([null, null]);
    expect(buildPagesView(sans).pages.map((p) => p.estimatedTraffic)).toEqual([null]);
  });

  it("concurrents : absent sans volume, 0 avec un volume connu et aucun classement", () => {
    const m = (volume: number | null) => computeDomainMetrics([{ volume } as never], { volumeWeighted: false } as never, () => null);
    expect(m(null).estimatedTraffic).toBeNull();
    expect(m(100).estimatedTraffic).toBe(0);
  });
});
