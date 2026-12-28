// @vitest-environment node
import { describe, expect, it } from "vitest";
import { classifyAuto } from "@/lib/seo/superviseur/executeurs/auto";
import { applySummary, estRelevePositions } from "./detail-logic";

const rec = (source: string, title: string, detail = "") => ({ source, title, detail }) as Parameters<typeof estRelevePositions>[0];

describe("action automatique : mise en file et coût", () => {
  const cas = [rec("POSITIONS", "Le relevé est ancien"), rec("AUDIT", "Suivre le classement"), rec("SEARCH_CONSOLE", "La collecte n'a pas abouti"), rec("AUDIT", "Temps de chargement lent")];
  it("même règle « relevé de positions » que le serveur", () => {
    for (const r of cas) expect(estRelevePositions(r)).toBe(classifyAuto(r) === "POSITIONS");
  });
  it("mise en file (pas « immédiat ») et coût jamais « gratuit » sans preuve", () => {
    const releve = applySummary("EXTERNAL_AUTO", cas[0]);
    expect(releve).toContainEqual({ terme: "Mise en file", valeur: "Démarre au prochain passage du programme de fond" });
    expect(releve).toContainEqual({ terme: "Coût", valeur: "Relevé payant" });
    expect(applySummary("EXTERNAL_AUTO", cas[2])).toContainEqual({ terme: "Coût", valeur: "non estimé ici" });
    expect(JSON.stringify(applySummary("EXTERNAL_AUTO"))).not.toMatch(/Immédiat|gratuit/i);
  });
});
