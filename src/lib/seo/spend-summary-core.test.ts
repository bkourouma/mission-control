import { describe, expect, it } from "vitest";
import {
  alertLabel,
  alertLevel,
  buildBreakdown,
  collectionStateLabel,
  lastCheckedLabel,
  monthLabel,
  percentUsed,
  PENDING_SERVICE_NAME,
  progressText,
  serviceLabel,
  KEYWORD_RESEARCH_SERVICES,
} from "./spend-summary-core";
import { PENDING_SERVICE } from "./rank-collect";

describe("niveaux d'alerte et pourcentage", () => {
  it("seuils : ok sous 80 %, avertissement dès 80 %, plafond atteint dès 100 %", () => {
    expect(alertLevel(0, 50)).toBe("ok");
    expect(alertLevel(39.99, 50)).toBe("ok");
    expect(alertLevel(40, 50)).toBe("warning");
    expect(alertLevel(49.99, 50)).toBe("warning");
    expect(alertLevel(50, 50)).toBe("cap_reached");
    expect(alertLevel(72, 50)).toBe("cap_reached");
  });

  it("pourcentage borné à 0-100, 1 décimale", () => {
    expect(percentUsed(0, 50)).toBe(0);
    expect(percentUsed(12.5, 50)).toBe(25);
    expect(percentUsed(1, 3)).toBe(33.3);
    expect(percentUsed(80, 50)).toBe(100);
    expect(percentUsed(-1, 50)).toBe(0);
    expect(percentUsed(5, 0)).toBe(100);
    expect(percentUsed(Number.NaN, 50)).toBe(0);
  });

  it("libellés", () => {
    expect(alertLabel("cap_reached")).toBe("Plafond atteint");
    expect(collectionStateLabel("paused")).toBe("En pause : plafond atteint");
    expect(collectionStateLabel("not_configured")).toBe("Non configuré");
  });
});

describe("ventilation par service", () => {
  it("exclut les marqueurs serp_pending, nomme en français, trie par coût", () => {
    const lines = buildBreakdown([
      { service: PENDING_SERVICE_NAME, costUsd: 0, count: 40 },
      { service: "labs_keyword_overview", costUsd: 0.5, count: 2 },
      { service: "serp_task_post", costUsd: 4.2, count: 700 },
      { service: "serp_pending", costUsd: 0.3, count: 1 }, // même avec un coût : jamais une ligne de dépense
    ]);
    expect(lines.map((l) => l.label)).toEqual(["Relevés de positions (SERP)", "Métriques de mots-clés"]);
    expect(lines.map((l) => l.service)).not.toContain("serp_pending");
    expect(lines[0]).toMatchObject({ costUsd: 4.2, count: 700 });
  });

  it("fusionne les services inconnus sous une étiquette générique, sans exposer l'identifiant brut", () => {
    const lines = buildBreakdown([
      { service: "truc_a", costUsd: 1, count: 1 },
      { service: "truc_b", costUsd: 2, count: 3 },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ label: "Autre service DataForSEO", costUsd: 3, count: 4 });
    expect(serviceLabel("labs_domain_intersection")).toMatch(/Écart/);
  });

  it("chaque service de la recherche de mots-clés a un libellé français, jamais brut", () => {
    for (const code of KEYWORD_RESEARCH_SERVICES) {
      const label = serviceLabel(code);
      expect(label, code).not.toBe("Autre service DataForSEO");
      expect(label, code).not.toContain(code);
      expect(label, code).not.toMatch(/_/);
    }
    expect(serviceLabel("kw_serp_top10")).toBe("10 premiers résultats");
    expect(serviceLabel("serp_live_top10")).toBe("Relevé de la page de résultats pour un brief");
  });

  it("la constante locale reste alignée sur celle du moteur de collecte", () => {
    expect(PENDING_SERVICE_NAME).toBe(PENDING_SERVICE);
  });
});

describe("textes datés et progression", () => {
  it("mois et dernière collecte en français", () => {
    expect(monthLabel("2026-10")).toBe("octobre 2026");
    expect(monthLabel("n'importe quoi")).toBe("n'importe quoi");
    expect(lastCheckedLabel("2026-10-19T08:30:00.000Z")).toBe("19 octobre 2026");
    expect(lastCheckedLabel(null)).toBeNull();
    expect(lastCheckedLabel("pas une date")).toBeNull();
  });

  it("progression reçus / attendus", () => {
    expect(progressText({ expected: 0, collected: 0, pending: 0 })).toBeNull();
    expect(progressText({ expected: 200, collected: 120, pending: 0 })).toBe("120 sur 200 relevés reçus cette semaine");
    expect(progressText({ expected: 1, collected: 1, pending: 0 })).toBe("1 sur 1 relevé reçu cette semaine");
    expect(progressText({ expected: 200, collected: 100, pending: 40 })).toBe("100 sur 200 relevés reçus cette semaine, 40 en attente de DataForSEO");
  });
});
