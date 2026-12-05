import { describe, expect, it } from "vitest";
import type { CannibalizedKeyword } from "@/lib/seo/rank-metrics-types";
import { adviceFor, currentIsTarget, emptyStateText, healthLevel, healthSentence, healthText, sortCannibalized, weeksText } from "./logic";

const kw = (query: string, traffic: number | null, volume: number | null, targetPage: string | null = null, current = "/a"): CannibalizedKeyword => ({
  keywordId: query,
  query,
  volume,
  position: 4,
  targetPage,
  estimatedTraffic: traffic,
  urls: [
    { url: current, bestPosition: 4, lastWeek: "2026-10-12", weeks: 3, current: true },
    { url: "/b", bestPosition: 9, lastWeek: "2026-09-28", weeks: 2, current: false },
  ],
});

describe("healthLevel", () => {
  it("seuils", () => {
    expect(healthLevel(100)).toBe("good");
    expect(healthLevel(90)).toBe("good");
    expect(healthLevel(89.9)).toBe("warn");
    expect(healthLevel(70)).toBe("warn");
    expect(healthLevel(69)).toBe("bad");
    expect(healthLevel(null)).toBe("unknown");
  });
});

describe("healthText / healthSentence", () => {
  it("formate", () => {
    expect(healthText(87.5)).toBe("87,5 %");
    expect(healthText(null)).toBe("—");
  });
  it("aucun mot-clé classé", () => expect(healthSentence(null, 0, 0)).toContain("Aucun mot-clé"));
  it("aucune cannibalisation", () => expect(healthSentence(100, 12, 0)).toContain("aucun n'a vu plusieurs pages"));
  it("accord singulier / pluriel", () => {
    expect(healthSentence(90, 10, 1)).toContain("1 mot-clé sur 10 classés a vu");
    expect(healthSentence(80, 10, 2)).toContain("2 mots-clés sur 10 classés ont vu");
  });
});

describe("sortCannibalized", () => {
  it("par trafic en jeu, inconnu en dernier, sans muter", () => {
    const input = [kw("c", null, 500), kw("a", 10, 1), kw("b", 50, 1)];
    expect(sortCannibalized(input).map((k) => k.query)).toEqual(["b", "a", "c"]);
    expect(input[0].query).toBe("c");
  });
});

describe("page cible", () => {
  it("sans cible : null", () => expect(currentIsTarget(kw("a", 1, 1))).toBeNull());
  it("cible classée", () => expect(currentIsTarget(kw("a", 1, 1, "/a"))).toBe(true));
  it("autre page classée", () => expect(currentIsTarget(kw("a", 1, 1, "/b"))).toBe(false));
  it("barre finale ou adresse complète : même page", () => {
    expect(currentIsTarget(kw("a", 1, 1, "/a", "/a/"))).toBe(true);
    expect(currentIsTarget(kw("a", 1, 1, "https://exemple.com/a", "https://www.exemple.com/a/"))).toBe(true);
  });
  it("conseil de base toujours présent", () => {
    expect(adviceFor(kw("a", 1, 1))).toBe("Gardez une seule page, redirigez ou regroupez l'autre.");
    expect(adviceFor(kw("a", 1, 1, "/b"))).toContain("autre page que votre page cible");
  });
});

describe("weeksText", () => {
  it("pluriel", () => {
    expect(weeksText(1)).toBe("1 semaine");
    expect(weeksText(4)).toBe("4 semaines");
  });
});

describe("emptyStateText", () => {
  it("aucun mot-clé classé : pas de félicitation, la cannibalisation n'est pas évaluable", () => {
    for (const s of [emptyStateText(null, 0), emptyStateText(null, 3), emptyStateText(100, 0)]) {
      expect(s).toEqual({ title: "Aucun mot-clé classé pour l'instant : la cannibalisation ne peut pas être évaluée.", body: null, celebrate: false });
    }
  });

  it("des mots-clés classés sans cannibalisation : message actuel conservé", () => {
    expect(emptyStateText(100, 12)).toEqual({
      title: "Aucune cannibalisation détectée",
      body: "Sur cette période, une seule page de votre site se classe pour chacun de vos mots-clés. Continuez ainsi.",
      celebrate: true,
    });
  });
});
