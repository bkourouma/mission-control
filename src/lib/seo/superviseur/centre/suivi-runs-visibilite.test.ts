import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { etatVisibiliteIa, MESSAGE_VISIBILITE_PARTIELLE } from "./suivi-runs";

const run = (state: string, error: string | null) => ({ state, costUsd: 0.05, error, finishedAt: new Date("2026-12-05T10:00:00Z") });

describe("état « Relevé de visibilité IA » dans la grille du superviseur", () => {
  it("un relevé arrêté par un modèle refusé (404) alors que d'autres ont répondu est « Partiel », pas « Échec »", () => {
    const partiel = "Relevé partiel : un modèle a été refusé définitivement (HTTP 404). Les réponses obtenues et leurs coûts sont conservés.";
    for (const state of ["STOPPED", "FAILED"]) {
      const e = etatVisibiliteIa(run(state, partiel));
      expect(e.statut).toBe("OK");
      expect(e.message).toBe(MESSAGE_VISIBILITE_PARTIELLE);
      expect(e.message).toMatch(/^Partiel/);
      expect(e.message).toContain("SEO_AI_VISIBILITY_MODELS");
    }
  });
  it("sans réponse obtenue ou autre cause : reste un échec", () => {
    expect(etatVisibiliteIa(run("STOPPED", "Aucun modèle n'a répondu : au moins un a été refusé.")).statut).toBe("ECHEC");
    expect(etatVisibiliteIa(run("STOPPED", null))).toMatchObject({ statut: "ECHEC", message: "Relevé interrompu." });
    expect(etatVisibiliteIa(run("FAILED", "Erreur."))).toMatchObject({ statut: "ECHEC" });
  });
});
