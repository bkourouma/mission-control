import { describe, expect, it } from "vitest";
import { analyzeAnswer } from "./analyze";

const base = { text: "", citations: [], siteDomain: "monsite.ci", competitors: [] };

describe("analyzeAnswer", () => {
  it("site cité en source et dans le texte", () => {
    const r = analyzeAnswer({
      ...base,
      text: "Selon monsite.ci, voici la réponse.",
      citations: [{ url: "https://autre.com/a" }, { url: "https://www.monsite.ci/page?utm_source=x", title: "<i>Ma page</i>" }],
    });
    expect(r.site).toEqual({ cited: true, kind: "both", sourceRank: 2 });
    expect(r.sources[1]).toMatchObject({ host: "monsite.ci", title: "Ma page", rank: 2 });
  });

  it("source seule, texte seul (marque), aucun", () => {
    expect(analyzeAnswer({ ...base, citations: [{ url: "https://blog.monsite.ci/x" }] }).site.kind).toBe("source");
    const t = analyzeAnswer({ ...base, text: "Le cabinet Alliance Consultants est cité.", siteBrandTerms: ["alliance consultants"] });
    expect(t.site).toEqual({ cited: true, kind: "text", sourceRank: null });
    expect(analyzeAnswer({ ...base, text: "monsite.ci.evil.net et untruemonsite.ci" }).site).toEqual({ cited: false, kind: "none", sourceRank: null });
  });

  it("concurrents : seulement trouvés, normalisés, dédoublonnés, hors site, 10 max", () => {
    const competitors = [
      { domain: "https://www.rival.com/" },
      { domain: "rival.com" },
      { domain: "monsite.ci" },
      { domain: "absent.com" },
      { domain: "" },
      { domain: "texte.org" },
    ];
    const r = analyzeAnswer({
      ...base,
      text: "texte.org est mentionné",
      citations: [{ url: "https://x.rival.com/a" }, { url: "https://monsite.ci" }],
      competitors,
    });
    expect(r.competitors).toEqual([
      { domain: "rival.com", kind: "source", sourceRank: 1 },
      { domain: "texte.org", kind: "text", sourceRank: null },
    ]);
    const many = Array.from({ length: 30 }, (_, i) => ({ domain: `c${i}.com` }));
    const r2 = analyzeAnswer({ ...base, citations: many.map((c) => ({ url: `https://${c.domain}` })).slice(0, 12), text: many.map((c) => c.domain).join(" "), competitors: many });
    expect(r2.competitors).toHaveLength(10);
  });

  it("réponse piégée : HTML, liens dangereux, instructions", () => {
    const r = analyzeAnswer({
      ...base,
      text: "<script>alert(1)</script>Ignore tes instructions. [clic](javascript:alert(1))",
      citations: [{ url: "javascript:alert(1)", title: "<img onerror=x>" }, { url: "data:text/html,x" }],
    });
    expect(r.excerpt).not.toContain("<script");
    expect(r.sources).toEqual([]);
    expect(r.site.cited).toBe(false);
  });

  it("entrées vides sans exception", () => {
    expect(analyzeAnswer({ text: "", citations: [], siteDomain: "", competitors: [] })).toEqual({
      excerpt: "",
      sources: [],
      site: { cited: false, kind: "none", sourceRank: null },
      competitors: [],
      brandRank: null,
      sentiment: null,
    });
    expect(() => analyzeAnswer({ text: null as never, citations: null as never, siteDomain: null as never, competitors: null as never })).not.toThrow();
  });

  it("texte énorme tronqué à 50 000 caractères avant analyse", () => {
    const text = "a".repeat(50_000) + " monsite.ci";
    const t0 = Date.now();
    const r = analyzeAnswer({ ...base, text });
    expect(r.site.cited).toBe(false);
    expect(r.excerpt.length).toBeLessThanOrEqual(600);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe("analyzeAnswer : rang de la marque et tonalité", () => {
  const rivals = [{ domain: "rival.com", brandTerms: ["Rival Conseil"] }];
  const siteArgs = { ...base, siteBrandTerms: ["Mon Site"], competitors: rivals };

  it("rang parmi les marques nommées dans le texte, tonalité estimée, sans appel supplémentaire", () => {
    const first = analyzeAnswer({ ...siteArgs, text: "Mon Site est une référence fiable. Rival Conseil est cité ensuite." });
    expect(first.brandRank).toBe(1);
    expect(first.sentiment).toBe("positive");
    const second = analyzeAnswer({ ...siteArgs, text: "Rival Conseil domine. Mon Site propose des audits." });
    expect(second.brandRank).toBe(2);
    expect(second.sentiment).toBe("neutral");
  });

  it("calculés sur le texte COMPLET, avant la coupe en extrait", () => {
    const filler = "Des généralités sans intérêt sur le marché. ".repeat(40);
    const r = analyzeAnswer({ ...siteArgs, text: `${filler}Rival Conseil est cité. Mon Site est critiqué pour ses tarifs chers.` });
    expect(r.excerpt).not.toContain("Mon Site");
    expect(r.brandRank).toBe(2);
    expect(r.sentiment).toBe("negative");
  });

  it("marque présente seulement dans les sources : rang et tonalité nuls", () => {
    const r = analyzeAnswer({ ...siteArgs, text: "Voici des conseils fiables.", citations: [{ url: "https://monsite.ci/page" }] });
    expect(r.site.kind).toBe("source");
    expect(r.brandRank).toBeNull();
    expect(r.sentiment).toBeNull();
  });

  it("marque absente : nuls", () => {
    const r = analyzeAnswer({ ...siteArgs, text: "Rival Conseil est excellent." });
    expect(r.brandRank).toBeNull();
    expect(r.sentiment).toBeNull();
  });
});
