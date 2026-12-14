import { describe, expect, it, vi } from "vitest";
import { detecterChangementsPage, enregistrerChangementPageMeilleurEffort, normaliserUrlPourComparaison, type ChangementsDb } from "@/lib/seo/ranked-page-change";

const r = (weekStart: string, url: string | null, position: number | null = 3) => ({ weekStart, url, position });

describe("normaliserUrlPourComparaison", () => {
  it("ignore www, http/https, fragment, slash final, casse de l'hôte ; garde la requête", () => {
    const n = normaliserUrlPourComparaison;
    expect(n("http://WWW.Exemple.com/a/#x")).toBe(n("https://exemple.com/a"));
    expect(n("https://exemple.com/")).toBe(n("https://exemple.com"));
    expect(n("https://exemple.com/a?x=1")).not.toBe(n("https://exemple.com/a?x=2"));
    expect(n("pas une url/")).toBe("pas une url/");
  });
});

describe("detecterChangementsPage", () => {
  it("URL identique, ou identique après normalisation : aucun changement", () => {
    expect(detecterChangementsPage([r("2026-10-05", "https://exemple.com/a"), r("2026-10-12", "https://exemple.com/a")])).toEqual([]);
    expect(detecterChangementsPage([r("2026-10-05", "http://www.exemple.com/a/"), r("2026-10-12", "https://exemple.com/a#h")])).toEqual([]);
  });

  it("une page différente : changement daté de la semaine du nouveau relevé, avec positions", () => {
    expect(detecterChangementsPage([r("2026-10-05", "https://exemple.com/a", 4), r("2026-10-12", "https://exemple.com/b", null)])).toEqual([
      { date: "2026-10-12", pageAvant: "https://exemple.com/a", pageApres: "https://exemple.com/b", positionAvant: 4, positionApres: null },
    ]);
  });

  it("null -> URL et URL -> null ne sont pas des changements", () => {
    expect(detecterChangementsPage([r("2026-10-05", null, null), r("2026-10-12", "https://exemple.com/a")])).toEqual([]);
    expect(detecterChangementsPage([r("2026-10-05", "https://exemple.com/a"), r("2026-10-12", null, null)])).toEqual([]);
  });

  it("A -> B -> A : deux changements", () => {
    const out = detecterChangementsPage([r("2026-10-05", "https://exemple.com/a"), r("2026-10-12", "https://exemple.com/b"), r("2026-10-19", "https://exemple.com/a")]);
    expect(out.map((c) => [c.date, c.pageAvant, c.pageApres])).toEqual([
      ["2026-10-12", "https://exemple.com/a", "https://exemple.com/b"],
      ["2026-10-19", "https://exemple.com/b", "https://exemple.com/a"],
    ]);
  });

  it("A -> null -> B : aucun changement (le relevé précédent n'a pas d'URL)", () => {
    expect(detecterChangementsPage([r("2026-10-05", "https://exemple.com/a"), r("2026-10-12", null, null), r("2026-10-19", "https://exemple.com/b")])).toEqual([]);
  });

  it("une seule semaine ou aucune : rien ; ordre quelconque accepté", () => {
    expect(detecterChangementsPage([r("2026-10-05", "https://exemple.com/a")])).toEqual([]);
    expect(detecterChangementsPage([])).toEqual([]);
    const out = detecterChangementsPage([r("2026-10-19", "https://exemple.com/b"), r("2026-10-05", "https://exemple.com/a"), r("2026-10-12", "https://exemple.com/a")]);
    expect(out.map((c) => c.date)).toEqual(["2026-10-19"]);
  });

  it("URL invalide comparée en texte brut ; URL stockée tronquée à 500 caractères", () => {
    expect(detecterChangementsPage([r("2026-10-05", "n'importe quoi"), r("2026-10-12", "autre chose")])).toHaveLength(1);
    const longue = `https://exemple.com/${"x".repeat(700)}`;
    const [c] = detecterChangementsPage([r("2026-10-05", "https://exemple.com/a"), r("2026-10-12", longue)]);
    expect(c!.pageApres).toHaveLength(500);
  });
});

describe("enregistrerChangementPageMeilleurEffort", () => {
  it("ne lève jamais, même si la base lève, et ne journalise aucun secret", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = { seoRankCheck: { findMany: async () => { throw new Error("base indisponible"); } }, rankedPageChange: {} } as unknown as ChangementsDb;
    await expect(enregistrerChangementPageMeilleurEffort(db, { siteId: "s", keywordId: "k", device: "desktop", locationCode: 1 })).resolves.toBeNull();
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
