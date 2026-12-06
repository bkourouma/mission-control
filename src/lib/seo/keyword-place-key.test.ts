import { describe, expect, it } from "vitest";
import { byQueryPreferringStatus, compareKeywordRows, effectiveLocationCode, keywordPlaceKey, preferredRowByQuery, queryPlaceId, SITE_PLACE_KEY } from "@/lib/seo/keyword-place-key";

const CI = 2384;
const ABIDJAN = 1001;

describe("clé de lieu (unicité site + requête + lieu)", () => {
  it("lieu du site = 0 ; lieu propre = son code", () => {
    expect(SITE_PLACE_KEY).toBe(0);
    expect(keywordPlaceKey(null)).toBe(0);
    expect(keywordPlaceKey(undefined)).toBe(0);
    expect(keywordPlaceKey(ABIDJAN)).toBe(ABIDJAN);
  });

  it("lieu effectif : le lieu propre, sinon celui du site (null si inconnu)", () => {
    expect(effectiveLocationCode(null, CI)).toBe(CI);
    expect(effectiveLocationCode(ABIDJAN, CI)).toBe(ABIDJAN);
    expect(effectiveLocationCode(null, null)).toBeNull();
  });

  it("même lieu effectif = même identifiant : lieu du site et code du pays du site sont un seul suivi (pas de doublon payant)", () => {
    expect(queryPlaceId("agence web", null, CI)).toBe(queryPlaceId("agence web", CI, CI));
    expect(queryPlaceId("agence web", ABIDJAN, CI)).toBe(queryPlaceId("agence web", ABIDJAN, CI));
    expect(queryPlaceId("agence web", null, CI)).not.toBe(queryPlaceId("agence web", ABIDJAN, CI));
    expect(queryPlaceId("agence web", null, CI)).not.toBe(queryPlaceId("agence seo", null, CI));
    // Pays du site inconnu : « sans lieu » reste distinct d'un lieu donné.
    expect(queryPlaceId("agence web", null, null)).not.toBe(queryPlaceId("agence web", CI, null));
  });
});

describe("ligne préférée d'une requête suivie dans plusieurs lieux (choix déterministe)", () => {
  const at = (day: number) => new Date(Date.UTC(2026, 11, day));
  const rows = [
    { id: "b", query: "agence web", status: "TRACKED", locationCode: ABIDJAN, createdAt: at(1) },
    { id: "c", query: "agence web", status: "TRACKED", locationCode: null, createdAt: at(3) },
    { id: "a", query: "agence web", status: "REJECTED", locationCode: null, createdAt: at(1) },
    { id: "d", query: "autre", status: "PROPOSED", locationCode: ABIDJAN, createdAt: at(2) },
    { id: "e", query: "autre", status: "PROPOSED", locationCode: CI, createdAt: at(4) },
  ];

  it("suivie d'abord, puis lieu du site, puis la plus ancienne ; l'ordre d'entrée ne change rien", () => {
    const picked = preferredRowByQuery(rows, CI);
    expect(picked.get("agence web")?.id).toBe("c");
    // « code du pays du site » vaut le lieu du site.
    expect(picked.get("autre")?.id).toBe("e");
    const reversed = preferredRowByQuery([...rows].reverse(), CI);
    expect([...reversed.entries()].map(([q, r]) => [q, r.id]).sort()).toEqual([...picked.entries()].map(([q, r]) => [q, r.id]).sort());
  });

  it("à égalité complète : l'identifiant départage", () => {
    const same = { query: "x", status: "TRACKED", locationCode: null, createdAt: at(1) };
    expect(compareKeywordRows({ ...same, id: "a" }, { ...same, id: "b" }, CI)).toBeLessThan(0);
    expect(compareKeywordRows({ ...same, id: "b" }, { ...same, id: "a" }, CI)).toBeGreaterThan(0);
  });
});

describe("une ligne par requête quand seul le statut est connu", () => {
  it("suivie, puis proposée, puis écartée ; à statut égal, la première reçue", () => {
    const rows = [
      { id: "1", query: "a", status: "REJECTED" },
      { id: "2", query: "a", status: "PROPOSED" },
      { id: "3", query: "a", status: "TRACKED" },
      { id: "4", query: "a", status: "TRACKED" },
      { id: "5", query: "b", status: "PROPOSED" },
      { id: "6", query: "b", status: "PROPOSED" },
      { id: "7", query: "c", status: "REJECTED" },
    ];
    const byQuery = byQueryPreferringStatus(rows);
    expect([...byQuery.entries()].map(([q, r]) => [q, r.id])).toEqual([["a", "3"], ["b", "5"], ["c", "7"]]);
  });
});
