import { describe, expect, it } from "vitest";
import { shiftDays } from "@/lib/seo/period";
import {
  anomalyExplanation,
  anomalySeverity,
  anomalyTitle,
  dayLabel,
  detectTrafficAnomalies,
  evaluatedDay,
  lastJudgeableDay,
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

// 2026-12-01 est un mardi : sans bornes, c'est le jour évalué (le plus récent jour de la série).
const TUESDAY = "2026-12-01";
const END = TUESDAY;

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
  it("jour évalué : le plus récent jour de la série, sans nouveau décalage, ou le dernier jour jugeable donné", () => {
    expect(evaluatedDay(build(END, 70, () => [100, 1000]))).toBe(TUESDAY);
    expect(evaluatedDay([])).toBeNull();
    expect(evaluatedDay(build(END, 70, () => [100, 1000]), "2026-12-03")).toBe("2026-12-03");
  });
});

describe("lastJudgeableDay", () => {
  /** Import réussi lancé le `startedAt` (instant UTC), qui a demandé à Google les jours `from` à `to`. */
  const run = (from: string, to: string, startedAt: string) => ({ rangeFrom: from, rangeTo: to, startedAt: new Date(startedAt) });
  // 5 décembre 10 h à Los Angeles : un jour n'est confirmé que jusqu'au 2 décembre (5 − 3) ; la veille, jusqu'au 1er.
  const RUN_AT = "2026-12-05T18:00:00Z";
  const RUN_BEFORE = "2026-12-04T18:00:00Z";
  /** Deux imports quotidiens successifs (4 et 5 décembre) couvrant du 25 novembre au 3 décembre. */
  const twoRuns = [run("2026-11-25", "2026-12-02", RUN_BEFORE), run("2026-11-25", "2026-12-03", RUN_AT)];

  it("aucun jour importé : null", () => {
    expect(lastJudgeableDay(null, twoRuns, "2026-12-03")).toBeNull();
  });

  it("sans preuve de publication chez un autre site : le dernier jour présent", () => {
    expect(lastJudgeableDay("2026-11-28", twoRuns, null)).toBe("2026-11-28");
    expect(lastJudgeableDay("2026-11-28", twoRuns, "2026-11-28")).toBe("2026-11-28");
  });

  it("un seul import confirmant : rien n'est jugé à zéro", () => {
    expect(lastJudgeableDay("2026-11-28", [run("2026-11-25", "2026-12-03", RUN_AT)], "2026-12-03")).toBe("2026-11-28");
  });

  it("chute à zéro : deux imports confirmants, chacun au moins 3 jours après le jour", () => {
    // Le 2 décembre n'est confirmé que par l'import du 5 (celui du 4 est trop tôt) : on s'arrête au 1er.
    expect(lastJudgeableDay("2026-11-28", twoRuns, "2026-12-03")).toBe("2026-12-01");
  });

  it("deux confirmations exigées pour CHAQUE jour ajouté", () => {
    const runs = [run("2026-11-25", "2026-11-30", RUN_BEFORE), run("2026-11-25", "2026-12-03", RUN_AT)];
    expect(lastJudgeableDay("2026-11-28", runs, "2026-12-03")).toBe("2026-11-30");
  });

  it("jamais au-delà du dernier jour publié chez les autres sites", () => {
    expect(lastJudgeableDay("2026-11-28", twoRuns, "2026-11-30")).toBe("2026-11-30");
  });

  it("aucun import réussi utilisable après le dernier jour présent : pas de prolongation", () => {
    expect(lastJudgeableDay("2026-11-28", [], "2026-12-03")).toBe("2026-11-28");
    const noFrom = { rangeFrom: null, rangeTo: "2026-12-03", startedAt: new Date(RUN_AT) };
    expect(lastJudgeableDay("2026-11-28", [noFrom, { ...noFrom }], "2026-12-03")).toBe("2026-11-28");
  });

  it("un trou dans la couverture arrête la prolongation", () => {
    const runs = [run("2026-11-25", "2026-11-29", RUN_BEFORE), run("2026-11-25", "2026-11-29", RUN_AT), run("2026-12-01", "2026-12-03", RUN_BEFORE), run("2026-12-01", "2026-12-03", RUN_AT)];
    expect(lastJudgeableDay("2026-11-28", runs, "2026-12-03")).toBe("2026-11-29");
  });

  it("le jour de l'import est celui de Los Angeles, pas celui d'UTC", () => {
    // 5 décembre 05 h UTC = 4 décembre 21 h à Los Angeles : confirmé jusqu'au 1er décembre ; la veille, jusqu'au 30 novembre.
    const runs = [run("2026-11-25", "2026-12-02", "2026-12-04T05:00:00Z"), run("2026-11-25", "2026-12-03", "2026-12-05T05:00:00Z")];
    expect(lastJudgeableDay("2026-11-28", runs, "2026-12-03")).toBe("2026-11-30");
  });
});

describe("detectTrafficAnomalies", () => {
  it("série stable : aucune alerte", () => {
    expect(detectTrafficAnomalies(build(END, 70, () => [100, 1000]))).toEqual([]);
  });

  it("forte saisonnalité hebdomadaire : le dimanche bas n'est pas une anomalie", () => {
    const seasonal = (_: string, wd: number): [number, number] => (wd === 0 ? [25, 400] : wd === 6 ? [60, 700] : [150, 1500]);
    // Le jour évalué est un dimanche.
    const sunday = build("2026-11-29", 70, seasonal);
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

  it("moins de 6 semaines d'historique : pas de verdict ; 6 suffisent", () => {
    const drop = (date: string): [number, number] => (date === TUESDAY ? [38, 1000] : [100, 1000]);
    expect(detectTrafficAnomalies(build(END, 7 * 5 + 1, drop))).toEqual([]);
    expect(detectTrafficAnomalies(build(END, 7 * 6 + 1, drop))).toHaveLength(1);
  });

  it("chute totale : le jour évalué absent de la série (aucune ligne chez Google) vaut 0 et déclenche une alerte critique", () => {
    // Le site n'a plus rien depuis mercredi : Google ne renvoie aucune ligne, la série s'arrête lundi.
    const series = build(END, 70, () => [100, 1000]).filter((p) => p.date < TUESDAY);
    const found = detectTrafficAnomalies(series, { lastDay: TUESDAY });
    expect(found.map((f) => [f.metric, f.day, f.value, f.direction])).toEqual([
      ["clicks", TUESDAY, 0, "baisse"],
      ["impressions", TUESDAY, 0, "baisse"],
    ]);
    expect(anomalySeverity(found[0])).toBe("critical");
    expect(anomalyExplanation(found[0])).toBe("100 % de clics en moins qu'un mardi habituel");
  });

  it("sans dernier jour jugeable fourni, un jour absent en fin de série n'est pas jugé (le plus récent jour présent l'est)", () => {
    const series = build(END, 70, () => [100, 1000]).filter((p) => p.date < TUESDAY);
    expect(evaluatedDay(series)).toBe("2026-11-30");
    expect(detectTrafficAnomalies(series)).toEqual([]);
  });

  it("jour pas encore publié : au-delà du dernier jour jugeable, rien n'est jugé", () => {
    // Les deux jours après mardi sont très bas (données pas encore publiées) : seul mardi, normal, est jugé.
    const series = build("2026-12-03", 70, (date) => (date > TUESDAY ? [5, 50] : [100, 1000]));
    expect(detectTrafficAnomalies(series, { lastDay: TUESDAY })).toEqual([]);
  });

  it("un jour de référence absent entre le premier jour importé et le jour évalué vaut 0", () => {
    // Trois mardis de référence absents (zéro) : 5 valeurs à 100, 3 à 0 ; la médiane reste 100 et la chute est jugée.
    const removed = [1, 2, 3].map((k) => shiftDays(TUESDAY, -7 * k));
    const series = build(END, 70, (date) => (date === TUESDAY ? [38, 1000] : [100, 1000])).filter((p) => !removed.includes(p.date));
    expect(detectTrafficAnomalies(series)).toHaveLength(1);
  });

  it("un jour avant le premier jour importé est inconnu, pas zéro", () => {
    // 6 semaines d'historique dont le plus ancien mardi manque. Par défaut, l'historique commence le lendemain : ce mardi est
    // inconnu, il reste 5 semaines de référence (pas de verdict). Si le site a été importé dès ce mardi, il vaut 0.
    const oldest = shiftDays(TUESDAY, -7 * 6);
    const series = build(END, 7 * 6 + 1, (date) => (date === TUESDAY ? [38, 1000] : [100, 1000])).filter((p) => p.date !== oldest);
    expect(detectTrafficAnomalies(series)).toEqual([]);
    expect(detectTrafficAnomalies(series, { firstDay: oldest })).toHaveLength(1);
  });

  it("un jour absent avant la fenêtre lue est inconnu, pas zéro", () => {
    // La 8e semaine de référence n'a pas été lue (readFrom) : sur 7 références réelles, la médiane reste 100 et la chute est jugée.
    const day = TUESDAY;
    const eighth = shiftDays(day, -56);
    const refs = (date: string): [number, number] =>
      date === day ? [52, 1000] : [35, 42, 49].some((k) => date === shiftDays(day, -k)) ? [60, 1000] : [100, 1000];
    const series = build(END, 80, refs).filter((p) => p.date > eighth);
    const bounds = { firstDay: shiftDays(day, -79), lastDay: day };
    expect(detectTrafficAnomalies(series, bounds)).toEqual([]); // 8e semaine prise pour 0 : médiane 80, rien
    const found = detectTrafficAnomalies(series, { ...bounds, readFrom: shiftDays(eighth, 1) });
    expect(found.map((f) => [f.metric, f.median])).toEqual([["clicks", 100]]);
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
    const series = build(saturday, 70, (date) => (date === saturday ? [100, 1450] : [100, 1000]));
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
