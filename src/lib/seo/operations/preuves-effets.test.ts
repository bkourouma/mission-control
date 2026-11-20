import { describe, expect, it } from "vitest";
import { assessEvidence } from "./preuves";
import { assessOutcome, gscCountry, type OutcomeSnapshot } from "./effets";
import { diagnoseChange, priorityScore } from "./diagnostic";
import { businessGoalSchema } from "./objectifs";

const now = new Date("2026-11-20T00:00:00Z");
const observation = {
  source: "AUDIT",
  sourceRef: "a",
  observedAt: now,
  confidence: 0.95,
  facts: { checkId: "title_missing" },
  blockers: [],
};
function data(clicks: number, conversions: number, days = 7): OutcomeSnapshot {
  return {
    from: "2026-11-01",
    to: "2026-11-07",
    pageUrl: null,
    control: [],
    gsc: Array.from({ length: days }, (_, i) => ({
      date: "2026-11-" + String(i + 1).padStart(2, "0"),
      clicks,
      impressions: 100,
      positionSum: 500,
    })),
    ga4: Array.from({ length: days }, (_, i) => ({
      date: "2026-11-" + String(i + 1).padStart(2, "0"),
      sessions: 20,
      conversions,
    })),
  };
}
describe("preuve et mesure observationnelle", () => {
  it("utilise les codes pays GSC sans supprimer silencieusement un filtre inconnu", () => {
    expect(gscCountry("ci")).toBe("civ");
    expect(gscCountry("fr")).toBe("fra");
    expect(gscCountry("jpn")).toBe("jpn");
    expect(gscCountry("zz")).toBeNull();
  });
  it("ne revendique pas un résultat qualifié à partir d'une hausse de clics", () => {
    const goal = {
      id: "sales",
      name: "Ventes mobile",
      metric: "SALES",
      country: "ci",
      device: "MOBILE",
      language: null,
      pagePath: null,
    };
    const before = {
      ...data(10, 1),
      gsc: [],
      ga4: [],
      segments: [
        {
          goal,
          data: data(10, 1),
          limitations: ["QUALIFIED_EVENT_NOT_STORED"],
        },
      ],
    };
    const after = {
      ...data(20, 2),
      gsc: [],
      ga4: [],
      segments: [
        {
          goal,
          data: data(20, 2),
          limitations: ["QUALIFIED_EVENT_NOT_STORED"],
        },
      ],
    };
    const result = assessOutcome(before, after, 7);
    expect(result.state).toBe("INSUFFICIENT_DATA");
    expect("segments" in result && result.segments[0].seoState).toBe("BENEFIT");
  });
  it("refuse faits absents, données anciennes et horodatage futur", () => {
    expect(assessEvidence(observation, now).eligible).toBe(true);
    expect(
      assessEvidence({ ...observation, facts: {} }, now).blockers,
    ).toContain("FACTS_MISSING");
    expect(
      assessEvidence(observation, new Date("2026-12-01")).blockers,
    ).toContain("SOURCE_STALE");
    expect(
      assessEvidence(observation, new Date("2026-11-01")).blockers,
    ).toContain("SOURCE_STALE");
  });
  it("distingue bénéfice, dégradation, absence d'effet et données insuffisantes", () => {
    expect(assessOutcome(data(10, 1), data(15, 2), 7).state).toBe("BENEFIT");
    expect(assessOutcome(data(10, 1), data(5, 1), 7).state).toBe("DEGRADATION");
    expect(assessOutcome(data(10, 1), data(10, 1), 7).state).toBe(
      "NO_OBSERVED_EFFECT",
    );
    expect(assessOutcome(data(10, 1, 2), data(15, 2), 7).state).toBe(
      "INSUFFICIENT_DATA",
    );
    expect(assessOutcome(data(0, 0), data(0, 0), 7).state).toBe(
      "INSUFFICIENT_DATA",
    );
  });
  it("ne déduit jamais une causalité de l'avant/après", () => {
    const result = assessOutcome(data(10, 1), data(15, 2), 7);
    expect(result.causalAttribution).toBe(false);
    expect(result.caveat).toContain("saisonnalité");
  });
  it("sépare les hypothèses de position, CTR, demande et conversion", () => {
    const result = diagnoseChange(
      {
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 3,
        sessions: 50,
        conversions: 10,
      },
      {
        clicks: 2,
        impressions: 50,
        ctr: 0.04,
        position: 8,
        sessions: 40,
        conversions: 2,
      },
    );
    expect(result.hypotheses).toEqual([
      "DEMAND_OR_INDEXATION",
      "RANKING_OR_COMPETITION",
      "CTR_OR_SERP_LAYOUT",
      "CONVERSION_PATH",
    ]);
  });
  it("bloque les conflits et dépendances avant classement métier", () => {
    const input = {
      businessValue: 100,
      confidence: 0.9,
      affectedPages: 10,
      effortHours: 2,
      costUsd: 1,
      risk: "LOW" as const,
      unresolvedDependencies: 0,
      conflicts: 0,
    };
    expect(priorityScore(input).score).toBeGreaterThan(0);
    expect(priorityScore({ ...input, conflicts: 1 })).toEqual({
      score: 0,
      blocked: true,
    });
    expect(priorityScore({ ...input, unresolvedDependencies: 1 }).blocked).toBe(
      true,
    );
  });
  it("valide les objectifs et segments sans fabriquer une cible", () => {
    expect(
      businessGoalSchema.parse({
        name: "Inscriptions",
        metric: "REGISTRATIONS",
        country: "ci",
        language: "fr",
        device: "MOBILE",
      }).targetValue,
    ).toBeUndefined();
    expect(
      businessGoalSchema.safeParse({
        name: "Leads",
        metric: "SALES",
        targetValue: -1,
      }).success,
    ).toBe(false);
    expect(
      businessGoalSchema.safeParse({
        name: "Leads",
        metric: "SALES",
        pagePath: "//evil.example",
      }).success,
    ).toBe(false);
  });
});
