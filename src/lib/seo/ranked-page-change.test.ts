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

  it("tient l'ancien domaine d'un site supervisé et son domaine en vigueur pour le même hôte", () => {
    const n = normaliserUrlPourComparaison;
    expect(n("https://cliniquepro-web.allianceconsultants.net/tarifs")).toBe(n("https://cliniquepro.cloud/tarifs"));
    expect(n("https://www.ecoledigitale.allianceconsultants.net/modules/")).toBe(n("https://ecoledigitale.cloud/modules"));
    // Une autre page reste une autre page, et un domaine inconnu n'est rapproché d'aucun autre.
    expect(n("https://cliniquepro-web.allianceconsultants.net/tarifs")).not.toBe(n("https://cliniquepro.cloud/contact"));
    expect(n("https://cliniquepro.cloud.exemple.com/tarifs")).not.toBe(n("https://cliniquepro.cloud/tarifs"));
    // Le site de l'éditeur n'est pas le site du produit.
    expect(n("https://allianceconsultants.net/tarifs")).not.toBe(n("https://cliniquepro.cloud/tarifs"));
    // Un port reste distinct pour un hôte inconnu (comportement d'origine).
    expect(n("https://exemple.com:8443/a")).not.toBe(n("https://exemple.com/a"));
  });
});

describe("detecterChangementsPage", () => {
  it("URL identique, ou identique après normalisation : aucun changement", () => {
    expect(detecterChangementsPage([r("2026-10-05", "https://exemple.com/a"), r("2026-10-12", "https://exemple.com/a")])).toEqual([]);
    expect(detecterChangementsPage([r("2026-10-05", "http://www.exemple.com/a/"), r("2026-10-12", "https://exemple.com/a#h")])).toEqual([]);
  });

  it("changement de domaine du site : la même page sous le nouveau domaine n'est pas un changement de page", () => {
    const ancien = "https://cliniquepro-web.allianceconsultants.net/logiciel-gestion-clinique-cote-ivoire";
    const nouveau = "https://cliniquepro.cloud/logiciel-gestion-clinique-cote-ivoire";
    expect(detecterChangementsPage([r("2026-12-14", ancien), r("2026-12-21", nouveau)])).toEqual([]);
    // Une vraie bascule vers une autre page reste détectée, domaine changé ou non.
    const autre = detecterChangementsPage([r("2026-12-14", ancien), r("2026-12-21", "https://cliniquepro.cloud/tarifs")]);
    expect(autre).toHaveLength(1);
    expect(autre[0]!.pageApres).toBe("https://cliniquepro.cloud/tarifs");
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
