import { describe, expect, it } from "vitest";
import {
  NEW_KEYWORDS_MAX_ITEMS,
  baselineAverage,
  bucketClicksByWeek,
  capNewKeywords,
  evaluateTrafficDrop,
  findNewKeywords,
  lastCompleteGscWeek,
  newKeywordsContent,
  previousWeeks,
  trafficDropContent,
  trafficDropPersists,
  type QueryWeekStats,
} from "./gsc-rules";

const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

describe("lastCompleteGscWeek", () => {
  it("un mardi : la semaine se terminant le dimanche précédent", () => {
    expect(lastCompleteGscWeek(at("2026-10-20"))).toEqual({ weekStart: "2026-10-12", weekEnd: "2026-10-18" });
  });
  it("un lundi et un dimanche : la semaine précédente n'est pas encore complète côté Google (délai de 2 jours)", () => {
    expect(lastCompleteGscWeek(at("2026-10-19"))).toEqual({ weekStart: "2026-10-05", weekEnd: "2026-10-11" });
    expect(lastCompleteGscWeek(at("2026-10-18"))).toEqual({ weekStart: "2026-10-05", weekEnd: "2026-10-11" });
  });
  it("dimanche pile sur le dernier jour publié", () => {
    // mardi 20 : dernier jour publié = dimanche 18 ; mercredi 21 : lundi 19, donc dimanche 18 aussi
    expect(lastCompleteGscWeek(at("2026-10-20")).weekEnd).toBe("2026-10-18");
    expect(lastCompleteGscWeek(at("2026-10-21")).weekEnd).toBe("2026-10-18");
  });
  it("fin de mois", () => {
    expect(lastCompleteGscWeek(at("2026-11-02"))).toEqual({ weekStart: "2026-10-19", weekEnd: "2026-10-25" });
  });
  it("passage d'année", () => {
    expect(lastCompleteGscWeek(at("2027-01-03"))).toEqual({ weekStart: "2026-12-21", weekEnd: "2026-12-27" });
    expect(lastCompleteGscWeek(at("2027-01-05"))).toEqual({ weekStart: "2026-12-28", weekEnd: "2027-01-03" });
  });
  it("le jour de Search Console suit Los Angeles (3 h UTC = veille là-bas)", () => {
    expect(lastCompleteGscWeek(new Date("2026-10-19T03:00:00Z")).weekEnd).toBe("2026-10-11");
  });
  it("renvoie toujours un lundi puis un dimanche", () => {
    for (let i = 0; i < 60; i++) {
      const w = lastCompleteGscWeek(new Date(Date.UTC(2026, 11, 20 + i, 10)));
      expect(new Date(`${w.weekStart}T00:00:00Z`).getUTCDay()).toBe(1);
      expect(new Date(`${w.weekEnd}T00:00:00Z`).getUTCDay()).toBe(0);
    }
  });
});

describe("previousWeeks", () => {
  it("enchaîne les semaines vers le passé, de la plus récente à la plus ancienne", () => {
    expect(previousWeeks("2026-10-12", 3)).toEqual([
      { weekStart: "2026-10-05", weekEnd: "2026-10-11" },
      { weekStart: "2026-09-28", weekEnd: "2026-10-04" },
      { weekStart: "2026-09-21", weekEnd: "2026-09-27" },
    ]);
  });
});

describe("bucketClicksByWeek", () => {
  const day = (date: string, clicks: number) => ({ date, clicks });
  it("répartit les jours par semaine et marque les semaines sans donnée", () => {
    const w = bucketClicksByWeek([day("2026-10-12", 10), day("2026-10-18", 5), day("2026-10-05", 7), day("2026-10-11", 3), day("2026-09-21", 100)], "2026-10-12");
    expect(w.current).toBe(15);
    expect(w.previous).toEqual([10, null, 100, null]);
  });
  it("ignore les jours hors fenêtre", () => {
    const w = bucketClicksByWeek([day("2026-01-01", 9), day("2026-10-19", 9)], "2026-10-12");
    expect(w).toEqual({ current: 0, previous: [null, null, null, null] });
  });
});

describe("baselineAverage", () => {
  it("moins de 2 semaines de données : rien", () => {
    expect(baselineAverage([null, 50, null, null])).toBeNull();
    expect(baselineAverage([null, null, null, null])).toBeNull();
  });
  it("moyenne des semaines qui ont des données", () => {
    expect(baselineAverage([100, null, 200, null])).toEqual({ average: 150, weeksUsed: 2 });
  });
});

describe("evaluateTrafficDrop", () => {
  const settings = { trafficDropPct: 30, trafficMinClicks: 20 };
  it("baisse exactement au seuil : avertissement", () => {
    expect(evaluateTrafficDrop({ current: 70, previous: [100, 100, 100, 100] }, settings)).toMatchObject({ before: 100, after: 70, dropPct: 30, severity: "warning" });
  });
  it("juste sous le seuil : rien", () => {
    expect(evaluateTrafficDrop({ current: 71, previous: [100, 100, 100, 100] }, settings)).toBeNull();
  });
  it("double du seuil : critique", () => {
    expect(evaluateTrafficDrop({ current: 40, previous: [100, 100, 100, 100] }, settings)?.severity).toBe("critical");
    expect(evaluateTrafficDrop({ current: 41, previous: [100, 100, 100, 100] }, settings)?.severity).toBe("warning");
  });
  it("moyenne pile au minimum : évaluée ; en dessous : ignorée", () => {
    expect(evaluateTrafficDrop({ current: 0, previous: [20, 20, 20, 20] }, settings)).not.toBeNull();
    expect(evaluateTrafficDrop({ current: 0, previous: [19, 19, 19, 19] }, settings)).toBeNull();
  });
  it("moins de 2 semaines de données : rien", () => {
    expect(evaluateTrafficDrop({ current: 0, previous: [500, null, null, null] }, settings)).toBeNull();
  });
  it("arrondit la moyenne et ignore les semaines sans donnée", () => {
    expect(evaluateTrafficDrop({ current: 10, previous: [100, null, 101, 100] }, settings)).toMatchObject({ before: 100, weeksUsed: 3 });
  });
  it("hausse : rien ; moyenne nulle : rien", () => {
    expect(evaluateTrafficDrop({ current: 300, previous: [100, 100, 100, 100] }, settings)).toBeNull();
    expect(evaluateTrafficDrop({ current: 0, previous: [0, 0, 0, 0] }, { trafficDropPct: 30, trafficMinClicks: 0 })).toBeNull();
  });
  it("contenu : avant = moyenne, après = clics, unité clic", () => {
    const drop = evaluateTrafficDrop({ current: 60, previous: [100, 100, 100, 100] }, settings)!;
    const c = trafficDropContent(drop, { weekStart: "2026-10-12", weekEnd: "2026-10-18" });
    expect(c.detail).toMatchObject({ before: 100, after: 60, unit: "clic" });
    expect(c.detail.note).toContain("40 %");
    expect(c.title).toContain("12/10");
    expect(c.title).toContain("18/10");
  });
});

describe("trafficDropPersists", () => {
  it("garde tant que les clics restent sous avant x (1 - seuil)", () => {
    expect(trafficDropPersists(100, 70, 30)).toBe(true);
    expect(trafficDropPersists(100, 71, 30)).toBe(false);
  });
  it("refuse un avant illisible", () => {
    expect(trafficDropPersists(undefined, 0, 30)).toBe(false);
    expect(trafficDropPersists(0, 0, 30)).toBe(false);
    expect(trafficDropPersists("100", 0, 30)).toBe(false);
  });
});

const q = (query: string, impressions: number, pos: number, prevImpressions = 0, prevPos = 0): QueryWeekStats => ({
  query,
  impressions,
  positionSum: pos * impressions,
  prevImpressions,
  prevPositionSum: prevPos * prevImpressions,
});

describe("findNewKeywords", () => {
  it("garde les requêtes entrées dans le top 10 (absentes ou au-delà la semaine précédente)", () => {
    const list = findNewKeywords([q("nouvelle", 50, 8), q("remontee", 80, 9.5, 40, 14), q("deja-la", 90, 5, 30, 6), q("hors", 100, 11)], 10);
    expect(list.map((k) => k.query)).toEqual(["remontee", "nouvelle"]);
    expect(list[0]).toMatchObject({ position: 9.5, previousPosition: 14 });
    expect(list[1]).toMatchObject({ position: 8, previousPosition: null });
  });
  it("position exactement 10 : dans le top 10 ; précédente exactement 10 : pas nouvelle", () => {
    expect(findNewKeywords([q("a", 20, 10)], 10)).toHaveLength(1);
    expect(findNewKeywords([q("a", 20, 10, 5, 10)], 10)).toHaveLength(0);
  });
  it("respecte le minimum d'impressions (inclus)", () => {
    expect(findNewKeywords([q("a", 9, 3), q("b", 10, 3)], 10).map((k) => k.query)).toEqual(["b"]);
  });
  it("aucune requête nouvelle : liste vide", () => {
    expect(findNewKeywords([], 10)).toEqual([]);
    expect(findNewKeywords([q("a", 100, 30)], 10)).toEqual([]);
  });
  it("trie par impressions décroissantes puis par requête", () => {
    expect(findNewKeywords([q("b", 20, 3), q("a", 20, 3), q("c", 90, 3)], 0).map((k) => k.query)).toEqual(["c", "a", "b"]);
  });
  it("même entrée, même sortie", () => {
    const rows = [q("a", 20, 3), q("b", 30, 4)];
    expect(findNewKeywords(rows, 10)).toEqual(findNewKeywords(rows, 10));
  });
});

describe("capNewKeywords / newKeywordsContent", () => {
  const many = Array.from({ length: 60 }, (_, i) => q(`requete ${String(i).padStart(2, "0")}`, 1000 - i, 4));
  const week = { weekStart: "2026-10-12", weekEnd: "2026-10-18" };
  it("plafonne à 50 lignes en gardant les plus vues", () => {
    const list = findNewKeywords(many, 10);
    expect(list).toHaveLength(60);
    const items = capNewKeywords(list);
    expect(items).toHaveLength(NEW_KEYWORDS_MAX_ITEMS);
    expect(items[0]).toEqual({ label: "requete 00", before: null, after: 4 });
    const c = newKeywordsContent(list, week);
    expect(c.title).toBe("60 nouveaux mots-clés dans le top 10 de Google cette semaine");
    expect(c.detail.note).toContain("50 requêtes les plus vues sur 60");
  });
  it("singulier", () => {
    expect(newKeywordsContent(findNewKeywords([q("a", 20, 3)], 10), week).title).toBe("1 nouveau mot-clé dans le top 10 de Google cette semaine");
  });
});
