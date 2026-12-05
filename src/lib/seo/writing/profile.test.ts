import { describe, expect, it } from "vitest";
import { dedupeAvoidWords, profileFromRow } from "./profile";

const row = {
  activity: "Agence",
  audience: "PME",
  tone: 4,
  avoidWords: '["Leader","synergie"]',
  instructions: "Vouvoyer.",
  updatedAt: new Date("2026-10-01T00:00:00Z"),
};

describe("dedupeAvoidWords", () => {
  it("ignore la casse, garde la première graphie et l'ordre", () => {
    expect(dedupeAvoidWords(["Leader", "leader", " LEADER ", "Synergie", "synergie"])).toEqual(["Leader", "Synergie"]);
  });
  it("retire les mots vides", () => {
    expect(dedupeAvoidWords(["", "  ", "a"])).toEqual(["a"]);
  });
});

describe("profileFromRow", () => {
  it("convertit une ligne de base en fiche", () => {
    expect(profileFromRow(row)).toEqual({ activity: "Agence", audience: "PME", tone: 4, avoidWords: ["Leader", "synergie"], instructions: "Vouvoyer." });
  });
  it("auteur par défaut : repris s'il est renseigné, absent sinon", () => {
    expect(profileFromRow({ ...row, authorName: " Awa Koné ", authorBio: "Courtière." })).toMatchObject({ authorName: "Awa Koné", authorBio: "Courtière." });
    const none = profileFromRow({ ...row, authorName: null, authorBio: "  " });
    expect(none).not.toHaveProperty("authorName");
    expect(none).not.toHaveProperty("authorBio");
  });
  it("ton invalide : retombe sur le ton neutre", () => {
    expect(profileFromRow({ ...row, tone: 7 }).tone).toBe(3);
    expect(profileFromRow({ ...row, tone: 0 }).tone).toBe(3);
  });
  it("mots à éviter illisibles : liste vide", () => {
    expect(profileFromRow({ ...row, avoidWords: "pas du json" }).avoidWords).toEqual([]);
    expect(profileFromRow({ ...row, avoidWords: '{"a":1}' }).avoidWords).toEqual([]);
    expect(profileFromRow({ ...row, avoidWords: '["ok", 3, null, ""]' }).avoidWords).toEqual(["ok"]);
  });
});
