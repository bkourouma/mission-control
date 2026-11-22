import { describe, expect, it } from "vitest";
import { isUnknownCampaign } from "./events-list-view";

describe("isUnknownCampaign (filtre ?campaignId= de la liste des événements)", () => {
  const campagnes = [{ id: "c1" }, { id: "c2" }];

  it("campagne présente : le filtre est gardé", () => {
    expect(isUnknownCampaign("c2", campagnes)).toBe(false);
  });

  it("campagne absente (supprimée, lien périmé) : le filtre est déclaré inconnu", () => {
    expect(isUnknownCampaign("supprimee", campagnes)).toBe(true);
    expect(isUnknownCampaign("c1", [])).toBe(true);
  });

  it("aucun filtre demandé ou liste pas encore chargée : rien à conclure", () => {
    expect(isUnknownCampaign("", campagnes)).toBe(false);
    expect(isUnknownCampaign("c1", undefined)).toBe(false);
  });

  it("liste tronquée au plafond de l'API : on ne conclut pas à une campagne inconnue", () => {
    const pleine = Array.from({ length: 200 }, (_, i) => ({ id: `c${i}` }));
    expect(isUnknownCampaign("au-dela", pleine)).toBe(false);
  });
});
