import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { projectErrorView } from "@/lib/kanban";

// Fiche projet en échec (src/components/projects/kanban-board.tsx).
describe("projectErrorView", () => {
  it("404 : projet introuvable, sans « Réessayer », message qui ne répète pas le titre", () => {
    const vue = projectErrorView(new ApiError(404, "Projet introuvable."));
    expect(vue).toEqual({ title: "Projet introuvable", message: "Il a peut-être été supprimé.", retry: false });
  });
  it("aucune donnée et aucune erreur : projet introuvable, sans « Réessayer »", () => {
    expect(projectErrorView(null)).toEqual({ title: "Projet introuvable", message: "Il a peut-être été supprimé.", retry: false });
  });
  it("autre erreur HTTP : échec de chargement, message du serveur, « Réessayer »", () => {
    expect(projectErrorView(new ApiError(403, "Accès refusé"))).toEqual({ title: "Impossible de charger le projet", message: "Accès refusé", retry: true });
  });
  it("erreur réseau (sans statut) : échec de chargement, « Réessayer »", () => {
    expect(projectErrorView(new Error("Failed to fetch"))).toEqual({ title: "Impossible de charger le projet", message: "Failed to fetch", retry: true });
  });
});
