import { describe, expect, it } from "vitest";
import type { CompetitorStat, KeywordCheckDto, KeywordsDto, KeywordTargetDto, VisibilityPoint } from "@/lib/serp";
import {
  ABSENT_RANK,
  applyAdded,
  applyDecision,
  averageLabel,
  changeLabel,
  competitorRows,
  decisionMessage,
  gapLabel,
  historyText,
  isUmamiError,
  keywordCount,
  percentLabel,
  plotValue,
  positionCell,
  positionPoints,
  positionScale,
  positionSortValue,
  rankLabel,
  seriesStyle,
  summarize,
  toggleHidden,
  trendSortValue,
  trendView,
  visibilityScale,
  visibilityTableRows,
} from "./logic";

const check = (ownPosition: number | null, checkedAt = "2026-10-12T08:00:00.000Z"): KeywordCheckDto => ({ checkedAt, ownPosition, ownUrl: null });

function kw(id: string, query: string, latest: number | null | undefined, previous?: number | null): KeywordTargetDto {
  return {
    id,
    query,
    status: "TRACKED",
    reason: null,
    page: null,
    createdAt: "2026-10-01T00:00:00.000Z",
    latest: latest === undefined ? null : { ...check(latest), results: [] },
    previous: previous === undefined ? null : check(previous),
    history: [],
  };
}

const comp = (domain: string, visibility: number, extra: Partial<CompetitorStat> = {}): CompetitorStat => ({ domain, self: false, keywords: 3, top3: 1, avgPosition: 4, visibility, change: null, bestUrl: null, ...extra });

function dto(over: Partial<KeywordsDto> = {}): KeywordsDto {
  return {
    configured: true,
    country: "ci",
    countryLabel: "Côte d'Ivoire",
    maxTracked: 10,
    checkEveryDays: 7,
    domain: "exemple.ci",
    tracked: [],
    proposed: [],
    rejected: [],
    competitors: [],
    series: [],
    seriesDomains: [],
    lastCheckAt: null,
    ...over,
  };
}

describe("libellés", () => {
  it("rang, pourcentage, moyenne, pluriel", () => {
    expect(rankLabel(1)).toBe("1er");
    expect(rankLabel(3)).toBe("3e");
    expect(rankLabel(null)).toBe("—");
    expect(percentLabel(12.34)).toBe("12,3 %");
    expect(averageLabel(4.25)).toBe("4,3");
    expect(averageLabel(null)).toBe("—");
    expect(keywordCount(0)).toBe("0 mot-clé");
    expect(keywordCount(1)).toBe("1 mot-clé");
    expect(keywordCount(2)).toBe("2 mots-clés");
  });

  it("écart de visibilité avec ton et texte lisible", () => {
    expect(changeLabel(null).text).toBe("1er relevé");
    expect(changeLabel(0.04).text).toBe("stable");
    expect(changeLabel(4.2)).toMatchObject({ text: "+4,2 pts", tone: "good" });
    expect(changeLabel(-1.5)).toMatchObject({ text: "−1,5 pt", tone: "bad" });
    expect(changeLabel(-1.5).sr).toContain("en baisse");
  });

  it("écart avec le site", () => {
    expect(gapLabel(null)).toBe("—");
    expect(gapLabel(0)).toBe("à égalité");
    expect(gapLabel(12)).toBe("+12,0 pts");
    expect(gapLabel(-0.5)).toBe("−0,5 pt");
  });

  it("messages de décision et erreur Umami", () => {
    expect(decisionMessage("TRACKED", "a")).toBe("« a » est maintenant un objectif");
    expect(decisionMessage("REJECTED", "a")).toBe("« a » est écarté");
    expect(decisionMessage("PROPOSED", "a")).toBe("« a » est de nouveau proposé");
    expect(isUmamiError("Umami n'est pas relié : impossible de retrouver ce site.")).toBe(true);
    expect(isUmamiError("Déjà 10 mots-clés objectifs")).toBe(false);
  });
});

describe("position et tendance", () => {
  it("cellule de position", () => {
    expect(positionCell(kw("1", "a", undefined)).kind).toBe("unchecked");
    expect(positionCell(kw("1", "a", null))).toEqual({ kind: "absent", text: "après la 1re page" });
    expect(positionCell(kw("1", "a", 2))).toEqual({ kind: "ranked", text: "2e" });
  });

  it("tendance : places gagnées, perdues, entrée, sortie, stable, sans comparaison", () => {
    expect(trendView(kw("1", "a", 2, 5))).toMatchObject({ kind: "up", text: "▲ 3", sr: "3 places gagnées", tone: "good", places: 3 });
    expect(trendView(kw("1", "a", 6, 5))).toMatchObject({ kind: "down", text: "▼ 1", sr: "1 place perdue", tone: "bad", places: -1 });
    expect(trendView(kw("1", "a", 4, null))).toMatchObject({ kind: "entered", tone: "good" });
    expect(trendView(kw("1", "a", null, 4))).toMatchObject({ kind: "left", tone: "bad" });
    expect(trendView(kw("1", "a", 4, 4))).toMatchObject({ kind: "same", tone: "neutral", places: 0 });
    expect(trendView(kw("1", "a", 4))).toBeNull();
    expect(trendView(kw("1", "a", undefined, 4))).toBeNull();
  });

  it("chaque tendance a un texte pour lecteur d'écran (jamais la couleur seule)", () => {
    for (const [l, p] of [[1, 3], [3, 1], [2, null], [null, 2], [2, 2]] as const) {
      expect(trendView(kw("1", "a", l, p))?.sr.length).toBeGreaterThan(0);
    }
  });

  it("valeurs de tri", () => {
    expect(positionSortValue(kw("1", "a", 3))).toBe(3);
    expect(positionSortValue(kw("1", "a", null))).toBe(ABSENT_RANK);
    expect(positionSortValue(kw("1", "a", undefined))).toBeNull();
    expect(trendSortValue(kw("1", "a", 1, 4))).toBe(3);
    expect(trendSortValue(kw("1", "a", 1))).toBeNull();
  });
});

describe("résumé", () => {
  it("compte objectifs relevés, top 3 et 1re page, visibilité du site et meilleur concurrent", () => {
    const data = dto({
      tracked: [kw("1", "a", 1), kw("2", "b", 8), kw("3", "c", null), kw("4", "d", undefined)],
      competitors: [comp("exemple.ci", 20, { self: true, change: 2.5, avgPosition: 4.5 }), comp("rival.ci", 35)],
      seriesDomains: ["exemple.ci", "rival.ci"],
      series: [
        { week: "2026-10-05", keywords: 3, values: { "exemple.ci": 10, "rival.ci": 30 } },
        { week: "2026-10-12", keywords: 3, values: { "exemple.ci": 20, "rival.ci": 35 } },
      ],
    });
    expect(summarize(data)).toMatchObject({ checked: 3, tracked: 4, max: 10, onFirstPage: 2, top3: 1, visibility: 20, visibilityChange: 2.5, avgPosition: 4.5, visibilityTrail: [10, 20] });
    expect(summarize(data).leader?.domain).toBe("rival.ci");
  });

  it("sans relevé : visibilité inconnue", () => {
    const s = summarize(dto({ tracked: [kw("1", "a", undefined)], competitors: [comp("exemple.ci", 0, { self: true })] }));
    expect(s.visibility).toBeNull();
    expect(s.checked).toBe(0);
    expect(s.leader).toBeNull();
  });
});

describe("concurrents", () => {
  it("écart avec le site : positif quand le concurrent est devant", () => {
    const rows = competitorRows([comp("exemple.ci", 20, { self: true }), comp("rival.ci", 35.2), comp("autre.ci", 5)]);
    expect(rows.map((r) => r.gap)).toEqual([null, 15.2, -15]);
  });
  it("sans le site dans la liste : pas d'écart", () => {
    expect(competitorRows([comp("rival.ci", 10)])[0].gap).toBeNull();
  });
});

describe("graphique de part de visibilité", () => {
  const series: VisibilityPoint[] = [
    { week: "2026-10-05", keywords: 2, values: { a: 4, b: 38 } },
    { week: "2026-10-12", keywords: 2, values: { a: 12, b: 20 } },
  ];

  it("échelle : multiple de 10 au-dessus du maximum, plafonnée à 100", () => {
    expect(visibilityScale(series, ["a", "b"])).toEqual({ top: 40, ticks: [0, 20, 40] });
    expect(visibilityScale(series, ["a", "b"], new Set(["b"]))).toEqual({ top: 20, ticks: [0, 10, 20] });
    expect(visibilityScale([], ["a"]).top).toBe(10);
    expect(visibilityScale([{ week: "w", keywords: 1, values: { a: 100 } }], ["a"]).top).toBe(100);
  });

  it("couleurs : 4 teintes de la palette, pointillés ensuite", () => {
    expect(seriesStyle(0)).toEqual({ colorIndex: 0, dash: undefined });
    expect(seriesStyle(3).dash).toBeUndefined();
    expect(seriesStyle(4)).toEqual({ colorIndex: 0, dash: "5 3" });
  });

  it("masquer une courbe, mais jamais la dernière", () => {
    let h: ReadonlySet<string> = new Set();
    h = toggleHidden(h, "a", ["a", "b"]);
    expect([...h]).toEqual(["a"]);
    expect([...toggleHidden(h, "b", ["a", "b"])]).toEqual(["a"]);
    expect([...toggleHidden(h, "a", ["a", "b"])]).toEqual([]);
  });

  it("tableau alternatif", () => {
    expect(visibilityTableRows(series, ["a", "b"])[1]).toEqual({ week: "2026-10-12", keywords: 2, values: ["12,0 %", "20,0 %"] });
  });
});

describe("graphique de position", () => {
  it("points triés par date, absence conservée", () => {
    const pts = positionPoints([check(3, "2026-10-12T00:00:00.000Z"), check(null, "2026-10-05T00:00:00.000Z")]);
    expect(pts.map((p) => p.position)).toEqual([null, 3]);
    expect(historyText(pts)).toBe("absent → 3e");
  });

  it("échelle : 1 en haut, ligne « 10+ » seulement s'il y a une absence", () => {
    expect(positionScale([{ checkedAt: "a", position: 2 }, { checkedAt: "b", position: 4 }])).toMatchObject({ bottom: 5, ticks: [1, 5], hasAbsent: false });
    expect(positionScale([{ checkedAt: "a", position: 9 }])).toMatchObject({ bottom: 10, ticks: [1, 5, 10] });
    expect(positionScale([{ checkedAt: "a", position: 2 }, { checkedAt: "b", position: null }])).toMatchObject({ bottom: ABSENT_RANK, ticks: [1, 5, 10, ABSENT_RANK], hasAbsent: true });
  });

  it("valeur tracée d'une absence = sous la 10e place", () => {
    expect(plotValue({ checkedAt: "a", position: null })).toBe(ABSENT_RANK);
    expect(plotValue({ checkedAt: "a", position: 6 })).toBe(6);
  });
});

describe("mises à jour locales", () => {
  const base = dto({
    tracked: [kw("t1", "suivi", 2)],
    proposed: [{ ...kw("p1", "propose", undefined), status: "PROPOSED" }],
    rejected: [{ id: "r1", query: "ecarte" }],
  });

  it("proposé → suivi", () => {
    const next = applyDecision(base, "p1", "TRACKED");
    expect(next.tracked.map((k) => k.id)).toEqual(["t1", "p1"]);
    expect(next.proposed).toEqual([]);
    expect(next.tracked[1].status).toBe("TRACKED");
  });

  it("suivi → écarté et écarté → proposé", () => {
    const rejected = applyDecision(base, "t1", "REJECTED");
    expect(rejected.tracked).toEqual([]);
    expect(rejected.rejected.map((k) => k.id)).toEqual(["r1", "t1"]);
    const back = applyDecision(base, "r1", "PROPOSED");
    expect(back.rejected).toEqual([]);
    expect(back.proposed.map((k) => `${k.id}:${k.status}`)).toEqual(["p1:PROPOSED", "r1:PROPOSED"]);
  });

  it("identifiant inconnu : rien ne change ; l'original n'est pas modifié", () => {
    expect(applyDecision(base, "zzz", "TRACKED")).toBe(base);
    applyDecision(base, "p1", "TRACKED");
    expect(base.proposed).toHaveLength(1);
  });

  it("ajout à la main : nouveau mot-clé suivi, ou mot-clé connu passé en suivi", () => {
    expect(applyAdded(base, "n1", "nouveau").tracked.map((k) => k.query)).toEqual(["suivi", "nouveau"]);
    expect(applyAdded(base, "r1", "ecarte").tracked.map((k) => k.id)).toEqual(["t1", "r1"]);
  });
});
