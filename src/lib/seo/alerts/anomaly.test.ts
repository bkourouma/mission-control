import { describe, expect, it } from "vitest";
import { shiftDays } from "@/lib/seo/period";
import {
  anomalyExplanation,
  anomalySeverity,
  anomalyTitle,
  dayLabel,
  detectTrafficAnomalies,
  evaluatedDay,
  weekdayName,
  type DailyPoint,
} from "./anomaly";

/** Série quotidienne se terminant le `end`, sur `days` jours ; `fn` donne (clics, impressions) d'un jour. */
function build(end: string, days: number, fn: (date: string, weekday: number, index: number) => [number, number]): DailyPoint[] {
  const out: DailyPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = shiftDays(end, -i);
    const [y, m, d] = date.split("-").map(Number);
    const [clicks, impressions] = fn(date, new Date(Date.UTC(y, m - 1, d)).getUTCDay(), days - 1 - i);
    out.push({ date, clicks, impressions });
  }
  return out;
}

/** Générateur pseudo-aléatoire déterministe (LCG) dans [0, 1[. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

// 2026-12-03 est un jeudi : le jour évalué (date la plus récente − 2) est le mardi 1er décembre.
const END = "2026-12-03";
const TUESDAY = "2026-12-01";

describe("jours et libellés", () => {
  it("donne le jour de semaine en toutes lettres", () => {
    expect(weekdayName("2026-12-01")).toBe("mardi");
    expect(weekdayName("2026-12-05")).toBe("samedi");
    expect(weekdayName("2026-12-06")).toBe("dimanche");
  });
  it("écrit la date en toutes lettres", () => {
    expect(dayLabel("2026-12-02")).toBe("2 décembre");
    expect(dayLabel("2026-02-01")).toBe("1er février");
  });
  it("choisit le plus récent jour au plus égal à la dernière date − 2 jours", () => {
    expect(evaluatedDay(build(END, 70, () => [100, 1000]))).toBe(TUESDAY);
    expect(evaluatedDay([])).toBeNull();
    const trous = build(END, 70, () => [100, 1000]).filter((p) => p.date !== TUESDAY);
    expect(evaluatedDay(trous)).toBe("2026-11-30");
  });
});

describe("detectTrafficAnomalies", () => {
  it("série stable : aucune alerte", () => {
    expect(detectTrafficAnomalies(build(END, 70, () => [100, 1000]))).toEqual([]);
  });

  it("forte saisonnalité hebdomadaire : le dimanche bas n'est pas une anomalie", () => {
    const seasonal = (_: string, wd: number): [number, number] => (wd === 0 ? [25, 400] : wd === 6 ? [60, 700] : [150, 1500]);
    // Le jour évalué est un dimanche (fin un mardi).
    const sunday = build("2026-12-01", 70, seasonal);
    expect(evaluatedDay(sunday)).toBe("2026-11-29");
    expect(detectTrafficAnomalies(sunday)).toEqual([]);
    expect(detectTrafficAnomalies(build(END, 70, seasonal))).toEqual([]);
  });

  it("rupture franche : -62 % de clics un mardi donne une alerte avec le bon texte", () => {
    const rnd = lcg(7);
    const series = build(END, 70, (date) => {
      const base = Math.round(100 + (rnd() - 0.5) * 10);
      return date === TUESDAY ? [38, 1000] : [base, 1000];
    });
    const found = detectTrafficAnomalies(series);
    expect(found).toHaveLength(1);
    const f = found[0];
    expect(f).toMatchObject({ metric: "clicks", day: TUESDAY, weekday: "mardi", value: 38, direction: "baisse" });
    expect(f.median).toBeGreaterThan(95);
    expect(f.z).toBeLessThan(-3.5);
    expect(anomalyExplanation(f)).toBe("62 % de clics en moins qu'un mardi habituel");
    expect(anomalyTitle(f)).toBe("Variation inhabituelle du trafic : 62 % de clics en moins qu'un mardi habituel (1er décembre)");
    expect(anomalySeverity(f)).toBe("critical");
  });

  it("baisse de moins de 60 % : à surveiller seulement", () => {
    const series = build(END, 70, (date) => (date === TUESDAY ? [60, 1000] : [100, 1000]));
    const [f] = detectTrafficAnomalies(series);
    expect(anomalySeverity(f)).toBe("warning");
  });

  it("une chute d'impressions seule n'est jamais critique", () => {
    const series = build(END, 70, (date) => (date === TUESDAY ? [100, 300] : [100, 1000]));
    const found = detectTrafficAnomalies(series);
    expect(found).toHaveLength(1);
    expect(found[0].metric).toBe("impressions");
    expect(anomalySeverity(found[0])).toBe("warning");
  });

  it("bruit aléatoire déterministe : aucune alerte", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const rnd = lcg(seed);
      const series = build(END, 70, () => [Math.round(100 * (0.85 + rnd() * 0.3)), Math.round(1000 * (0.85 + rnd() * 0.3))]);
      expect(detectTrafficAnomalies(series)).toEqual([]);
    }
  });

  it("moins de 6 semaines de référence : pas de verdict ; 6 suffisent", () => {
    const drop = (date: string): [number, number] => (date === TUESDAY ? [38, 1000] : [100, 1000]);
    const sans = (n: number) => {
      const removed = Array.from({ length: n }, (_, i) => shiftDays(TUESDAY, -7 * (i + 1)));
      return build(END, 70, drop).filter((p) => !removed.includes(p.date));
    };
    expect(detectTrafficAnomalies(sans(3))).toEqual([]);
    expect(detectTrafficAnomalies(sans(2))).toHaveLength(1);
  });

  it("jour évalué absent : rien (le jour d'avant, normal, est jugé à la place)", () => {
    const series = build(END, 70, (date) => (date === TUESDAY ? [38, 1000] : [100, 1000])).filter((p) => p.date !== TUESDAY);
    expect(detectTrafficAnomalies(series)).toEqual([]);
  });

  it("les deux derniers jours de la série sont ignorés", () => {
    const series = build(END, 70, (date) => (date > TUESDAY ? [5, 50] : [100, 1000]));
    expect(detectTrafficAnomalies(series)).toEqual([]);
  });

  it("volume minimal : 10 clics habituels et 150 impressions habituelles ne déclenchent rien", () => {
    const series = build(END, 70, (date) => (date === TUESDAY ? [1, 20] : [10, 150]));
    expect(detectTrafficAnomalies(series)).toEqual([]);
  });

  it("écart relatif insuffisant : -20 % ne déclenche rien", () => {
    const series = build(END, 70, (date) => (date === TUESDAY ? [80, 1000] : [100, 1000]));
    expect(detectTrafficAnomalies(series)).toEqual([]);
  });

  it("hausse : +45 % d'impressions un samedi, en information", () => {
    const saturday = "2026-12-05";
    const series = build("2026-12-07", 70, (date) => (date === saturday ? [100, 1450] : [100, 1000]));
    const found = detectTrafficAnomalies(series);
    expect(found).toHaveLength(1);
    const f = found[0];
    expect(f).toMatchObject({ metric: "impressions", day: saturday, weekday: "samedi", direction: "hausse" });
    expect(anomalyExplanation(f)).toBe("45 % d'impressions en plus qu'un samedi habituel");
    expect(anomalySeverity(f)).toBe("info");
  });

  it("clics et impressions anormaux le même jour : une entrée par métrique", () => {
    const series = build(END, 70, (date) => (date === TUESDAY ? [30, 400] : [100, 1000]));
    expect(detectTrafficAnomalies(series).map((f) => f.metric)).toEqual(["clicks", "impressions"]);
  });
});
