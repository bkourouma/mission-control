import { describe, expect, it } from "vitest";
import { parseSerpTask, type ParsedSerp } from "@/lib/dataforseo/serp-parse";
import { organicItem, top10TaskFixture } from "@/lib/dataforseo/serp-top10.fixture";
import {
  analyserPageSerp,
  blocsDepuisFeatures,
  lirePageSerp,
  resultatsDepuisRankResults,
  serialiserPageSerp,
} from "./analyse";

const MAINTENANT = new Date("2026-12-14T00:00:00Z");

function page() {
  return analyserPageSerp(parseSerpTask(top10TaskFixture(), MAINTENANT)!);
}

describe("analyserPageSerp", () => {
  it("top 10 complet avec extraits et rangs absolus, sans les résultats 11 et 12", () => {
    const p = page();
    expect(p.top10).toHaveLength(10);
    expect(p.top10[0]).toEqual({
      position: 1,
      domaine: "site1.com",
      url: "https://www.site1.com/page-1",
      titre: "Titre 1",
      extrait: "Extrait du résultat 1.",
      rangAbsolu: 4,
    });
    expect(p.top10[9]!.position).toBe(10);
    expect(p.top10[9]!.rangAbsolu).toBe(18);
  });

  it("blocs de la 1re page : related_searches (rang 21 > 18) exclu, triés par rang", () => {
    const p = page();
    expect(p.blocs.map((b) => b.type)).toEqual([
      "ai_overview", "featured_snippet", "people_also_ask", "local_pack", "images", "video", "knowledge_graph", "top_stories",
    ]);
    expect(p.blocs.map((b) => b.rang)).toEqual([1, 2, 3, 5, 7, 9, 12, 14]);
    expect(p.blocs[0]!.domaines).toEqual(["ia.example.org"]);
  });

  it("moins de 10 résultats : limite = rang absolu du dernier ; blocs sans rang gardés, en dernier", () => {
    const parsed: ParsedSerp = {
      ...parseSerpTask(top10TaskFixture(), MAINTENANT)!,
      organic: [{ rank: 1, absoluteRank: 4, domain: "a.com", url: "https://a.com/", title: "A" }],
      blocks: [
        { type: "images", absoluteRank: null, domains: [] },
        { type: "paid", absoluteRank: 2, domains: [] },
        { type: "top_stories", absoluteRank: 9, domains: [] },
      ],
    };
    const p = analyserPageSerp(parsed);
    expect(p.blocs.map((b) => b.type)).toEqual(["paid", "images"]);
    expect(p.top10[0]!.extrait).toBeNull();
  });

  it("sans résultat naturel : tous les blocs", () => {
    const parsed = { ...parseSerpTask(top10TaskFixture(), MAINTENANT)!, organic: [] };
    const p = analyserPageSerp(parsed);
    expect(p.top10).toEqual([]);
    expect(p.blocs).toHaveLength(9);
  });

  it("bornes : titre, extrait, url, nombre de blocs et de domaines", () => {
    const base = parseSerpTask(top10TaskFixture(), MAINTENANT)!;
    const parsed: ParsedSerp = {
      ...base,
      organic: [{ rank: 1, absoluteRank: 1, domain: "a.com", url: "https://a.com/" + "u".repeat(800), title: "t".repeat(500), description: "e".repeat(900) }],
      blocks: Array.from({ length: 40 }, (_, i) => ({
        type: "images" as const,
        absoluteRank: 1,
        domains: Array.from({ length: 9 }, (_, j) => `d${i}-${j}.com`),
      })),
    };
    const p = analyserPageSerp(parsed);
    expect(p.top10[0]!.titre).toHaveLength(200);
    expect(p.top10[0]!.extrait).toHaveLength(400);
    expect(p.top10[0]!.url).toHaveLength(500);
    expect(p.blocs).toHaveLength(30);
    expect(p.blocs[0]!.domaines).toHaveLength(5);
  });

  it("entrées sans domaine ni url écartées ; rang hors 1-10 ignoré", () => {
    const base = parseSerpTask(top10TaskFixture(), MAINTENANT)!;
    const p = analyserPageSerp({
      ...base,
      organic: [
        { rank: 1, absoluteRank: 1, domain: "", url: null, title: "vide" },
        { rank: 2, absoluteRank: 2, domain: "", url: "https://x.com/", title: null },
        { rank: 11, absoluteRank: 3, domain: "z.com", url: null, title: null },
      ],
    });
    expect(p.top10.map((r) => r.position)).toEqual([2]);
    expect(p.top10[0]!.titre).toBeNull();
  });

  it("réponse mal formée : jamais d'exception", () => {
    const mal = { id: "t", result: [{ items: [null, 3, { type: "organic", rank_group: "2" }, { type: "top_stories", items: null }, organicItem(1, 1, { url: null, domain: null }), organicItem(2, 2, { description: undefined })] }] };
    const p = analyserPageSerp(parseSerpTask(mal, MAINTENANT)!);
    expect(p.top10.map((r) => r.position)).toEqual([2]);
    expect(p.top10[0]!.extrait).toBeNull();
    expect(p.blocs.map((b) => b.type)).toEqual(["top_stories"]);
  });

  it("redirection google.com/goto non déballée : domaine conservé, URL jamais persistée dans SerpCheck.results", () => {
    const raw = {
      id: "goto-top10",
      result: [
        {
          items: [
            {
              type: "organic",
              rank_group: 1,
              rank_absolute: 1,
              domain: "google.com",
              url: "https://www.google.com/goto?url=CAESnwEBxCJF",
              breadcrumb: "https://immotopia.cloud › logiciel-syndic",
              title: "ImmoTopia",
            },
            {
              type: "organic",
              rank_group: 2,
              rank_absolute: 2,
              domain: "www.google.com",
              url: "https://www.google.com/url?q=https://cliniquepro.ci/blog&sa=U",
              title: "CliniquePro",
            },
          ],
        },
      ],
    };
    const parsed = parseSerpTask(raw, MAINTENANT)!;
    const p = analyserPageSerp(parsed);
    expect(p.top10[0]).toMatchObject({ position: 1, domaine: "immotopia.cloud", url: null });
    expect(p.top10[1]).toMatchObject({ position: 2, domaine: "cliniquepro.ci", url: "https://cliniquepro.ci/blog" });
    const { results } = serialiserPageSerp(p);
    expect(results).not.toContain("google.com/goto");
    expect(JSON.parse(results)[0]).toMatchObject({ position: 1, domain: "immotopia.cloud", url: "" });

    // Garde-fou direct même sur un ParsedSerp construit manuellement avec une URL google.com/goto.
    const manual = analyserPageSerp({
      ...parsed,
      organic: [{ rank: 1, absoluteRank: 1, domain: "immotopia.cloud", url: "https://www.google.com/goto?url=CAESnwEBxCJF", title: "ImmoTopia" }],
    });
    expect(manual.top10[0]).toMatchObject({ position: 1, domaine: "immotopia.cloud", url: null });
    expect(serialiserPageSerp(manual).results).not.toContain("google.com/goto");
  });
});

describe("serialiserPageSerp et lirePageSerp", () => {
  it("aller-retour sans perte", () => {
    const p = page();
    const { results, blocs } = serialiserPageSerp(p);
    expect(lirePageSerp(results, blocs)).toEqual(p);
  });

  it("results : tableau lisible par la lecture héritée, snippet et rangAbsolu omis quand inconnus", () => {
    const { results, blocs } = serialiserPageSerp({
      top10: [{ position: 3, domaine: "a.com", url: null, titre: null, extrait: null, rangAbsolu: null }],
      blocs: [{ type: "images", rang: null, domaines: [] }],
    });
    expect(JSON.parse(results)).toEqual([{ position: 3, domain: "a.com", url: "", title: "" }]);
    expect(JSON.parse(blocs)).toEqual([{ type: "images", rang: null, domaines: [] }]);
    expect(lirePageSerp(results, blocs).top10[0]).toMatchObject({ url: null, titre: null, extrait: null });
  });

  it("ligne héritée : sans extrait ni blocs, positions 1 à 10 seulement", () => {
    const heritee = JSON.stringify([
      ...Array.from({ length: 12 }, (_, i) => ({ position: i + 1, domain: `S${i + 1}.com`, url: `https://s${i + 1}.com/`, title: `T${i + 1}` })),
    ]);
    const p = lirePageSerp(heritee, null);
    expect(p.top10).toHaveLength(10);
    expect(p.top10[0]).toEqual({ position: 1, domaine: "s1.com", url: "https://s1.com/", titre: "T1", extrait: null, rangAbsolu: null });
    expect(p.blocs).toEqual([]);
  });

  it("JSON invalide, null, mauvais types : page vide, aucune exception", () => {
    expect(lirePageSerp("{pas du json", "][")).toEqual({ top10: [], blocs: [] });
    expect(lirePageSerp(null, undefined)).toEqual({ top10: [], blocs: [] });
    expect(lirePageSerp('{"a":1}', '"x"')).toEqual({ top10: [], blocs: [] });
  });

  it("entrées incomplètes ignorées, types de bloc inconnus ignorés, bornes appliquées", () => {
    const results = JSON.stringify([null, 4, { position: "1", domain: "a.com" }, { position: 0, domain: "a.com" }, { position: 2 }, { position: 5, domain: "ok.com", title: "t".repeat(300), snippet: "" }]);
    const blocs = JSON.stringify([null, { type: "inconnu" }, { type: "images", rang: "3", domaines: [1, "A.com", "a.com", "www.b.com", "c.com", "d.com", "e.com", "f.com"] }]);
    const p = lirePageSerp(results, blocs);
    expect(p.top10).toHaveLength(1);
    expect(p.top10[0]).toMatchObject({ position: 5, domaine: "ok.com", extrait: null, url: null });
    expect(p.top10[0]!.titre).toHaveLength(200);
    expect(p.blocs).toEqual([{ type: "images", rang: null, domaines: ["a.com", "b.com", "c.com", "d.com", "e.com"] }]);
  });
});

describe("repli sur SeoRankCheck", () => {
  it("resultatsDepuisRankResults : top 10 réduit, rangs 1 à 10", () => {
    const r = resultatsDepuisRankResults(JSON.stringify([[2, "B.com", "https://b.com/"], [1, "a.com"], [11, "k.com"], ["x", "z.com"], [3], null]));
    expect(r).toEqual([
      { position: 1, domaine: "a.com", url: null, titre: null, extrait: null, rangAbsolu: null },
      { position: 2, domaine: "b.com", url: "https://b.com/", titre: null, extrait: null, rangAbsolu: null },
    ]);
    expect(resultatsDepuisRankResults("nope")).toEqual([]);
    expect(resultatsDepuisRankResults(null)).toEqual([]);
  });

  it("blocsDepuisFeatures : rang inconnu, occupants plafonnés, défensif", () => {
    const b = blocsDepuisFeatures(
      JSON.stringify(["ai_overview", "local_pack", "bidon", "ai_overview"]),
      JSON.stringify({ ai_overview: ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"], local_pack: "oups" }),
    );
    expect(b).toEqual([
      { type: "ai_overview", rang: null, domaines: ["a.com", "b.com", "c.com", "d.com", "e.com"] },
      { type: "local_pack", rang: null, domaines: [] },
    ]);
    expect(blocsDepuisFeatures("[", "{")).toEqual([]);
    expect(blocsDepuisFeatures(JSON.stringify(["images"]), null)).toEqual([{ type: "images", rang: null, domaines: [] }]);
    expect(blocsDepuisFeatures(null, null)).toEqual([]);
  });
});
