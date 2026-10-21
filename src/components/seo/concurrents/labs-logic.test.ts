import { describe, expect, it } from "vitest";
import type { LabsEnvelope } from "@/lib/seo/competitors-types";
import { displayUrl, formatCollectDate, freshnessSentence, labsErrorMessage, launchPlan, sharesOf } from "./labs-logic";

const env = (over: Partial<LabsEnvelope<unknown>>): LabsEnvelope<unknown> => ({
  status: "needs_call",
  data: null,
  fresh: false,
  collectedAt: null,
  expiresAt: null,
  estimateUsd: 0.036,
  estimateParts: [],
  chargedUsd: null,
  spend: { month: "2026-10", spentUsd: 1, capUsd: 50, remainingUsd: 49, paused: false, configured: true },
  message: null,
  ...over,
});

describe("launchPlan", () => {
  it("aucun bouton sans enveloppe ni pour un lieu non pris en charge", () => {
    expect(launchPlan(null).show).toBe(false);
    expect(launchPlan(env({ status: "unsupported_location" })).show).toBe(false);
  });
  it("lancement avec estimation quand il faut appeler", () => {
    expect(launchPlan(env({}))).toEqual({ show: true, enabled: true, refresh: false, estimateUsd: 0.036 });
  });
  it("actualiser seulement quand les données sont valides, prix masqué s'il est inconnu (0)", () => {
    expect(launchPlan(env({ status: "ready", fresh: true, estimateUsd: 0 }))).toEqual({ show: true, enabled: true, refresh: true, estimateUsd: null });
    expect(launchPlan(env({ status: "ready", fresh: true, estimateUsd: 0.04 })).estimateUsd).toBe(0.04);
  });
  it("grisé si non configuré ou plafond atteint", () => {
    expect(launchPlan(env({ status: "not_configured" })).enabled).toBe(false);
    expect(launchPlan(env({ status: "cap_reached" })).enabled).toBe(false);
  });
});

describe("dates", () => {
  const now = new Date("2026-10-21T10:00:00Z");
  it("sans année dans l'année courante", () => {
    expect(formatCollectDate("2026-10-12T08:00:00.000Z", now)).toBe("12 octobre");
  });
  it("avec année sinon", () => {
    expect(formatCollectDate("2025-12-30T08:00:00.000Z", now)).toBe("30 décembre 2025");
  });
  it("illisible ou vide", () => {
    expect(formatCollectDate("nope", now)).toBe("");
    expect(formatCollectDate(null, now)).toBe("");
  });
  it("phrase de fraîcheur", () => {
    expect(freshnessSentence({ collectedAt: "2026-10-12T08:00:00Z", expiresAt: "2026-11-11T08:00:00Z", fresh: true }, now)).toBe("Données du 12 octobre, valables jusqu'au 11 novembre.");
    expect(freshnessSentence({ collectedAt: "2026-08-12T08:00:00Z", expiresAt: "2026-09-11T08:00:00Z", fresh: false }, now)).toContain("plus à jour");
    expect(freshnessSentence({ collectedAt: null, expiresAt: null, fresh: false }, now)).toBe("");
  });
});

describe("labsErrorMessage", () => {
  it("garde le message du serveur", () => {
    expect(labsErrorMessage(new Error("Le domaine est invalide (ex. exemple.com)."))).toBe("Le domaine est invalide (ex. exemple.com).");
  });
  it("masque le jargon technique", () => {
    const generic = "Le service est momentanément indisponible. Réessayez dans un instant.";
    expect(labsErrorMessage(new Error("Erreur 500"))).toBe(generic);
    expect(labsErrorMessage(new TypeError("Failed to fetch"))).toBe(generic);
    expect(labsErrorMessage("x")).toBe(generic);
  });
});

describe("sharesOf", () => {
  it("parts du total", () => {
    expect(sharesOf([1, 3])).toEqual([0.25, 0.75]);
  });
  it("total nul ou valeurs invalides", () => {
    expect(sharesOf([0, 0])).toEqual([0, 0]);
    expect(sharesOf([Number.NaN, 2])).toEqual([0, 1]);
    expect(sharesOf([])).toEqual([]);
  });
});

describe("displayUrl", () => {
  it("retire protocole, www et barre finale", () => {
    expect(displayUrl("https://www.exemple.com/")).toBe("exemple.com");
    expect(displayUrl("http://exemple.com/a/b?x=1")).toBe("exemple.com/a/b?x=1");
  });
  it("tronque avec une ellipse", () => {
    const out = displayUrl("https://exemple.com/" + "a".repeat(100), 20);
    expect(out).toHaveLength(20);
    expect(out.endsWith("…")).toBe(true);
  });
});
