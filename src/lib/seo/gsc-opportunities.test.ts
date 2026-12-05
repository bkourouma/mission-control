import { describe, expect, it, vi } from "vitest";

// Ces tests restent purs : aucune base ne doit s'ouvrir (le module importe les seuils de generators-search).
vi.mock("@/lib/db", () => ({ prisma: {} }));
import {
  buildCannibalList,
  buildDeclineList,
  buildStrikingList,
  declineWindows,
  expectedCtr,
  expectedTop3Gain,
  isDeclining,
  optimizePageHref,
  parseCtrCurvePoints,
  type PageWindowStats,
  type QueryLoss,
} from "@/lib/seo/gsc-opportunities";
import type { QueryPageStat, QueryStat } from "@/lib/seo/actions/generators-search";
import { ctrAt } from "@/lib/seo/rank-ctr";
import { pageScopeRule } from "@/lib/seo/scope-filter";

const curve = Array.from({ length: 20 }, (_, i) => 0.4 - i * 0.01);

describe("courbe de CTR", () => {
  it("accepte 20 nombres dans [0,1] et refuse le reste sans exception", () => {
    expect(parseCtrCurvePoints(JSON.stringify(curve))).toEqual(curve);
    expect(parseCtrCurvePoints(null)).toBeNull();
    expect(parseCtrCurvePoints(undefined)).toBeNull();
    expect(parseCtrCurvePoints("")).toBeNull();
    expect(parseCtrCurvePoints("pas du json")).toBeNull();
    expect(parseCtrCurvePoints("{}")).toBeNull();
    expect(parseCtrCurvePoints(JSON.stringify(curve.slice(1)))).toBeNull();
    expect(parseCtrCurvePoints(JSON.stringify([...curve, 0.1]))).toBeNull();
    expect(parseCtrCurvePoints(JSON.stringify([...curve.slice(1), 1.01]))).toBeNull();
    expect(parseCtrCurvePoints(JSON.stringify([...curve.slice(1), -0.01]))).toBeNull();
    expect(parseCtrCurvePoints(JSON.stringify([...curve.slice(1), "0.1"]))).toBeNull();
    expect(parseCtrCurvePoints(JSON.stringify([...curve.slice(1), null]))).toBeNull();
    expect(parseCtrCurvePoints(JSON.stringify([...curve.slice(1), 1]))).not.toBeNull();
  });

  it("CTR attendu : courbe du site de 1 à 20, sinon ctrAt", () => {
    expect(expectedCtr(1, curve)).toBe(curve[0]);
    expect(expectedCtr(2.6, curve)).toBe(curve[2]); // arrondi à 3
    expect(expectedCtr(20, curve)).toBe(curve[19]);
    expect(expectedCtr(5, null)).toBe(ctrAt(5));
    expect(expectedCtr(25, curve)).toBe(ctrAt(25)); // hors courbe : standard
    expect(expectedCtr(0, curve)).toBe(0);
    expect(expectedCtr(Number.NaN, curve)).toBe(0);
  });

  it("CTR attendu : même règle que les Actions, valeurs chiffrées (plafond au-delà de la position 20)", () => {
    // Courbe basse : 0,002 partout. Standard : 0,003 de 21 à 50, 0,001 de 51 à 100.
    const basse = Array.from({ length: 20 }, () => 0.002);
    expect(expectedCtr(1, basse)).toBe(0.002);
    expect(expectedCtr(2.4, basse)).toBe(0.002); // arrondi à 2
    expect(expectedCtr(20, basse)).toBe(0.002);
    expect(expectedCtr(25, basse)).toBe(0.002); // standard 0,003 plafonné à la position 20 du site
    expect(expectedCtr(60, basse)).toBe(0.001); // standard 0,001, sous le plafond
    expect(expectedCtr(0, basse)).toBe(0);
    expect(expectedCtr(101, basse)).toBe(0);
    expect(expectedCtr(Number.NaN, basse)).toBe(0);
    // Sans courbe ou courbe invalide : table standard.
    expect(expectedCtr(1, null)).toBe(0.3);
    expect(expectedCtr(3, null)).toBe(0.1);
    expect(expectedCtr(3, [0.5])).toBe(0.1); // courbe trop courte
    expect(expectedCtr(25, null)).toBe(0.003);
    expect(expectedCtr(60, null)).toBe(0.001);
  });

  it("gain top 3 jamais négatif", () => {
    expect(expectedTop3Gain(1000, 100, null)).toBeCloseTo(1000 * ctrAt(3) - 100);
    expect(expectedTop3Gain(1000, 100, curve)).toBeCloseTo(1000 * curve[2] - 100);
    expect(expectedTop3Gain(100, 90, null)).toBe(0);
  });
});

const stat = (query: string, impressions: number, position: number, clicks = 0): QueryStat => ({ query, impressions, position, clicks, ctr: impressions ? clicks / impressions : 0 });

describe("buildStrikingList", () => {
  it("bornes 4 et 20 incluses, seuil d'impressions, tri par gain", () => {
    const rows = buildStrikingList(
      [stat("p3", 500, 3.9), stat("p4", 500, 4), stat("p20", 500, 20), stat("p21", 500, 20.1), stat("peu", 49, 8), stat("limite", 50, 8), stat("", 500, 8), stat("gros", 2000, 12, 10)],
      new Map([["gros", "https://x.com/g"]]),
      null,
    );
    expect(rows.map((r) => r.query)).toEqual(["gros", "p20", "p4", "limite"]);
    const gros = rows[0];
    expect(gros.page).toBe("https://x.com/g");
    expect(gros.expectedClicks).toBeCloseTo(2000 * ctrAt(3));
    expect(gros.gain).toBeCloseTo(2000 * ctrAt(3) - 10);
    expect(gros.ctr).toBeCloseTo(0.005);
    expect(rows[1].page).toBeNull();
  });

  it("gain nul pour une requête déjà au-dessus de l'attendu, départage par impressions puis requête", () => {
    const rows = buildStrikingList([stat("b", 100, 5, 90), stat("a", 100, 5, 90), stat("c", 200, 5, 200)], new Map(), null);
    expect(rows.every((r) => r.gain === 0)).toBe(true);
    expect(rows.map((r) => r.query)).toEqual(["c", "a", "b"]);
  });

  it("utilise la courbe du site", () => {
    const [r] = buildStrikingList([stat("q", 1000, 6)], new Map(), curve);
    expect(r.expectedClicks).toBeCloseTo(1000 * curve[2]);
  });
});

const qp = (query: string, page: string, impressions: number, clicks: number, position: number): QueryPageStat => ({ query, page, clicks, impressions, positionSum: position * impressions });

describe("buildCannibalList", () => {
  it("page à privilégier : le plus de clics", () => {
    const [r] = buildCannibalList([qp("q", "https://x.com/a", 100, 5, 4), qp("q", "https://x.com/b", 60, 9, 8)], null);
    expect(r.preferredPage).toBe("https://x.com/b");
    expect(r.preferredReason).toBe("clicks");
    expect(r.impressions).toBe(160);
    expect(r.clicks).toBe(14);
    expect(r.pages.map((p) => p.page)).toEqual(["https://x.com/a", "https://x.com/b"]);
    expect(r.pages[0].share).toBeCloseTo(100 / 160);
    expect(r.position).toBeCloseTo((400 + 480) / 160);
  });

  it("sans clic ou à égalité de clics : la mieux placée, puis impressions, puis URL", () => {
    const [a] = buildCannibalList([qp("q", "https://x.com/a", 100, 0, 6), qp("q", "https://x.com/b", 60, 0, 3)], null);
    expect(a.preferredPage).toBe("https://x.com/b");
    expect(a.preferredReason).toBe("position");
    const [b] = buildCannibalList([qp("q", "https://x.com/a", 100, 4, 6), qp("q", "https://x.com/b", 60, 4, 3), qp("q", "https://x.com/c", 60, 1, 1)], null);
    expect(b.preferredPage).toBe("https://x.com/b");
    expect(b.preferredReason).toBe("position");
    const [c] = buildCannibalList([qp("q", "https://x.com/z", 60, 0, 3), qp("q", "https://x.com/y", 60, 0, 3)], null);
    expect(c.preferredPage).toBe("https://x.com/y");
    const [d] = buildCannibalList([qp("q", "https://x.com/z", 80, 0, 3), qp("q", "https://x.com/y", 60, 0, 3)], null);
    expect(d.preferredPage).toBe("https://x.com/z");
  });

  it("seuils : pages significatives, impressions de la requête, une seule page", () => {
    expect(buildCannibalList([qp("q", "https://x.com/a", 99, 1, 3)], null)).toEqual([]);
    expect(buildCannibalList([qp("q", "https://x.com/a", 90, 1, 3), qp("q", "https://x.com/b", 9, 1, 3)], null)).toEqual([]); // 9 < 10 impressions
    expect(buildCannibalList([qp("q", "https://x.com/a", 95, 1, 3), qp("q", "https://x.com/b", 10, 1, 3)], null)).toEqual([]); // part 9,5 % < 20 %
    expect(buildCannibalList([qp("q", "https://x.com/a", 80, 1, 3), qp("q", "https://x.com/b", 20, 1, 3)], null)).toHaveLength(1); // 20 % juste
    // une page non significative ne figure pas dans pages mais compte dans le total
    const [r] = buildCannibalList([qp("q", "https://x.com/a", 60, 1, 3), qp("q", "https://x.com/b", 30, 1, 3), qp("q", "https://x.com/c", 10, 1, 3)], null);
    expect(r.pages.map((p) => p.page)).toEqual(["https://x.com/a", "https://x.com/b"]);
    expect(r.impressions).toBe(100);
  });

  it("portée du site et tri par impressions", () => {
    const rule = pageScopeRule("SUBFOLDER", "x.com/blog");
    const rows = [
      qp("q1", "https://x.com/blog/a", 60, 1, 3),
      qp("q1", "https://x.com/blog/b", 60, 1, 3),
      qp("q1", "https://x.com/autre", 500, 1, 3),
      qp("q2", "https://x.com/blog/a", 300, 1, 3),
      qp("q2", "https://x.com/blog/b", 300, 1, 3),
    ];
    const out = buildCannibalList(rows, rule);
    expect(out.map((r) => r.query)).toEqual(["q2", "q1"]);
    expect(out[1].impressions).toBe(120); // la page hors portée ne compte pas
    expect(buildCannibalList(rows, null)[0].query).toBe("q2");
    expect(buildCannibalList(rows, null).find((r) => r.query === "q1")).toBeUndefined(); // sans portée, la page hors dossier écrase les parts
  });
});

describe("fenêtres de déclin", () => {
  it("90 jours courants, 90 d'avant, année précédente 364 jours plus tôt", () => {
    const w = declineWindows("2026-12-01", "2020-01-01");
    expect(w.current).toEqual({ from: "2026-09-03", to: "2026-12-01" });
    expect(w.previous).toEqual({ from: "2026-06-05", to: "2026-09-02" });
    expect(w.yearAgo).toEqual({ from: "2025-09-04", to: "2025-12-02" });
  });

  it("année précédente absente sans historique suffisant, présente à la limite", () => {
    expect(declineWindows("2026-12-01", null).yearAgo).toBeNull();
    expect(declineWindows("2026-12-01", "2025-09-05").yearAgo).toBeNull();
    expect(declineWindows("2026-12-01", "2025-09-04").yearAgo).not.toBeNull();
  });
});

const page = (over: Partial<PageWindowStats> = {}): PageWindowStats => ({
  page: "https://x.com/a",
  clicks: 0,
  impressions: 0,
  position: 0,
  previousClicks: 0,
  previousImpressions: 0,
  previousPosition: 0,
  yearAgoClicks: null,
  clicks28: 0,
  impressions28: 0,
  position28: 0,
  ...over,
});

describe("isDeclining", () => {
  it("20 clics avant, 10 perdus et 50 % : en déclin ; 19 clics avant : non", () => {
    expect(isDeclining(page({ previousClicks: 20, clicks: 10 }))).toBe(true);
    expect(isDeclining(page({ previousClicks: 19, clicks: 0 }))).toBe(false);
  });
  it("perte de 30 % exactement mais moins de 10 clics : non ; 10 clics mais moins de 30 % : non", () => {
    expect(isDeclining(page({ previousClicks: 30, clicks: 21 }))).toBe(false); // 9 clics
    expect(isDeclining(page({ previousClicks: 40, clicks: 28 }))).toBe(true); // 12 clics, 30 %
    expect(isDeclining(page({ previousClicks: 40, clicks: 29 }))).toBe(false); // 11 clics, 27,5 %
    expect(isDeclining(page({ previousClicks: 100, clicks: 90 }))).toBe(false); // 10 clics, 10 %
    expect(isDeclining(page({ previousClicks: 33, clicks: 23 }))).toBe(true); // 10 clics, 30,3 %
    expect(isDeclining(page({ previousClicks: 50, clicks: 60 }))).toBe(false);
  });
});

describe("buildDeclineList", () => {
  it("tri par perte, variations, année précédente, pertes de requêtes", () => {
    const loss: QueryLoss = { query: "q", clicks: 1, previousClicks: 9, delta: -8 };
    const rows = buildDeclineList(
      [
        page({ page: "https://x.com/a", previousClicks: 50, clicks: 30, yearAgoClicks: 60 }),
        page({ page: "https://x.com/b", previousClicks: 200, clicks: 100, yearAgoClicks: 0 }),
        page({ page: "https://x.com/c", previousClicks: 40, clicks: 10 }),
      ],
      new Map([["https://x.com/b", [loss]]]),
    );
    expect(rows.map((r) => r.page)).toEqual(["https://x.com/b", "https://x.com/c", "https://x.com/a"]);
    expect(rows[0].delta).toBe(-100);
    expect(rows[0].change).toBeCloseTo(-0.5);
    expect(rows[0].yearAgoChange).toBeNull(); // année précédente nulle
    expect(rows[0].losses).toEqual([loss]);
    expect(rows[1].yearAgoChange).toBeNull(); // inconnue
    expect(rows[2].yearAgoChange).toBeCloseTo(-0.5);
    expect(rows[2].losses).toEqual([]);
  });
});

describe("optimizePageHref", () => {
  it("encode le site, l'adresse et le mot-clé", () => {
    expect(optimizePageHref("s 1", "https://x.com/a?b=1&c=é")).toBe("/seo/s%201/redaction/optimiser?url=https%3A%2F%2Fx.com%2Fa%3Fb%3D1%26c%3D%C3%A9");
    expect(optimizePageHref("s", "https://x.com/", "prix du riz")).toBe("/seo/s/redaction/optimiser?url=https%3A%2F%2Fx.com%2F&motcle=prix%20du%20riz");
    expect(optimizePageHref("s", "https://x.com/", "  ")).toBe("/seo/s/redaction/optimiser?url=https%3A%2F%2Fx.com%2F");
    expect(optimizePageHref("s", "https://x.com/", null)).not.toContain("motcle");
  });
});
