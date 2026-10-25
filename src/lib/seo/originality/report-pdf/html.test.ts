import { describe, expect, it } from "vitest";
import { parseReportWithExtras } from "./data";
import { buildOriginalityReportHtml, DISCLAIMER, MAX_PASSAGE_ROWS, safeHttpLink, type OriginalityPdfInput } from "./html";
import type { OriginalityReport } from "../types";

const TEXT = "Intro du texte. La laine de verre reste le choix le plus courant pour isoler les combles. Fin.";
const START = TEXT.indexOf("La laine");
const END = TEXT.indexOf(" Fin.");

function report(over: Partial<OriginalityReport> = {}): OriginalityReport {
  return {
    score: 72,
    level: "watch",
    wordCount: 500,
    copiedWordCount: 140,
    sourcesCompared: 11,
    sources: [
      { id: "s1", kind: "COMPETITOR", label: "Guide des combles", url: "https://exemple.fr/guide?a=1&b=2", documentId: null, position: 2, wordCount: 1800 },
      { id: "s2", kind: "SITE_DOCUMENT", label: "Prix de l'isolation", url: null, documentId: "d2", position: null, wordCount: 950 },
    ],
    passages: [
      { start: START, end: END, wordCount: 14, sourceId: "s1", excerpt: "La laine de verre reste le choix courant." },
      { start: 0, end: 5, wordCount: 1, sourceId: "s2", excerpt: "Extrait du site." },
    ],
    repeats: [{ start: START, end: END, wordCount: 14, occurrences: 3 }],
    failures: [],
    ...over,
  };
}

function input(over: Partial<OriginalityPdfInput> = {}): OriginalityPdfInput {
  return {
    siteName: "Mon site",
    siteDomain: "exemple.com",
    documentTitle: "Isoler ses combles",
    runAt: new Date("2026-10-24T14:05:00Z"),
    generatedAt: new Date("2026-10-25T09:00:00Z"),
    report: report(),
    documentText: TEXT,
    stale: false,
    branding: { name: "Alliance Consultants", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: null },
    ...over,
  };
}

describe("buildOriginalityReportHtml", () => {
  it("contient l'en-tête, la note, le niveau, la jauge SVG, les chiffres et la mention finale", () => {
    const html = buildOriginalityReportHtml(input());
    expect(html).toContain("Rapport d&#39;originalité");
    expect(html).toContain("Isoler ses combles");
    expect(html).toContain("Alliance Consultants");
    expect(html).toContain("Mon site · exemple.com");
    expect(html).toContain("octobre 2026");
    expect(html).toContain(">72<");
    expect(html).toContain("À surveiller");
    expect(html).toMatch(/<svg class="gauge"[^>]*role="img"/);
    expect(html).toContain("mots repris");
    expect(html).toContain("sources comparées");
    expect(html).toContain("Position Google : 2");
    expect(html).toContain("Texte du site");
    expect(html).toContain("n&#39;exclut un plagiat");
    expect(DISCLAIMER).toContain("estimation");
    expect(html).not.toMatch(/<script|https?:\/\/[^"' ]*\.(css|js)/);
  });

  it("extrait le passage du texte du document par les décalages", () => {
    const html = buildOriginalityReportHtml(input());
    expect(html).toContain("La laine de verre reste le choix le plus courant pour isoler les combles.");
    expect(html).not.toContain("Le texte a changé depuis ce relevé");
  });

  it("texte périmé : bandeau, aucun extrait du document, extraits des sources conservés", () => {
    const html = buildOriginalityReportHtml(input({ stale: true, documentText: null }));
    expect(html).toContain("Le texte a changé depuis ce relevé");
    expect(html).not.toContain("La laine de verre reste le choix le plus courant");
    expect(html).toContain("La laine de verre reste le choix courant.");
  });

  it("échappe titre, libellés, extraits et texte du document (script, guillemets)", () => {
    const evil = `<script>alert("x")</script> "q" 'a'`;
    const html = buildOriginalityReportHtml(
      input({
        documentTitle: evil,
        siteName: evil,
        branding: { name: evil, primaryColor: "javascript:red", accentColor: "#f59e0b", logo: null },
        documentText: `${evil} ${evil}`,
        report: report({
          sources: [{ id: "s1", kind: "COMPETITOR", label: evil, url: "https://exemple.fr/x", documentId: null, position: 1, wordCount: 5 }],
          passages: [{ start: 0, end: 10, wordCount: 3, sourceId: "s1", excerpt: evil }],
          repeats: [{ start: 0, end: 10, wordCount: 3, occurrences: 2 }],
          paraphrases: [{ start: 0, end: 10, wordCount: 3, sourceId: "s1", excerpt: evil, confidence: 80 }],
          paraphraseAnalysis: { checked: false, pairsJudged: 0, costUsd: 0, message: evil },
        }),
      }),
    );
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    // La couleur invalide est remplacée par celle du contrat : jamais injectée dans le CSS.
    expect(html).not.toContain("javascript:red");
  });

  it("liens : http(s) seulement, échappés, affichage borné ; javascript: refusé", () => {
    expect(safeHttpLink("javascript:alert(1)")).toBeNull();
    expect(safeHttpLink("data:text/html,x")).toBeNull();
    expect(safeHttpLink("pas une url")).toBeNull();
    expect(safeHttpLink(null)).toBeNull();
    const long = `https://exemple.fr/${"a".repeat(500)}`;
    const link = safeHttpLink(long);
    expect(link?.href).toBe(long);
    expect(Array.from(link?.display ?? "").length).toBeLessThanOrEqual(200);
    expect(safeHttpLink(`https://exemple.fr/${"a".repeat(1500)}`)?.href).toBeNull();

    const html = buildOriginalityReportHtml(input());
    expect(html).toContain(`<a href="https://exemple.fr/guide?a=1&amp;b=2">Guide des combles</a>`);

    const bad = buildOriginalityReportHtml(
      input({ report: report({ sources: [{ id: "s1", kind: "COMPETITOR", label: "Piège", url: "javascript:alert(1)", documentId: null, position: 1, wordCount: 5 }] }) }),
    );
    expect(bad).not.toContain("<a href");
    expect(bad).not.toContain("javascript:");
    expect(bad).toContain("Piège");
  });

  it("borne le nombre de lignes et le signale", () => {
    const passages = Array.from({ length: MAX_PASSAGE_ROWS + 5 }, () => ({ start: 0, end: 5, wordCount: 1, sourceId: "s2", excerpt: "x" }));
    const html = buildOriginalityReportHtml(input({ report: report({ passages }) }));
    expect(html).toContain("… et 5 passages de plus");
    expect((html.match(/<tr><td>/g) ?? []).length).toBeLessThanOrEqual(MAX_PASSAGE_ROWS + 1);
  });

  it("répétitions internes : présente si non vide, absente sinon", () => {
    expect(buildOriginalityReportHtml(input())).toContain("Répétitions internes");
    expect(buildOriginalityReportHtml(input({ report: report({ repeats: [] }) }))).not.toContain("Répétitions internes");
  });

  it("reformulations : seulement si présentes ; message d'analyse non faite affiché", () => {
    expect(buildOriginalityReportHtml(input())).not.toContain("Reformulations probables");
    expect(buildOriginalityReportHtml(input({ report: report({ paraphrases: [] }) }))).not.toContain("Reformulations probables");
    const withList = buildOriginalityReportHtml(
      input({ report: report({ paraphrases: [{ start: START, end: END, wordCount: 14, sourceId: "s1", excerpt: "Même idée autrement.", confidence: 83.4 }] }) }),
    );
    expect(withList).toContain("Reformulations probables");
    expect(withList).toContain("83 %");
    expect(withList).toContain("Même idée autrement.");
    const msg = buildOriginalityReportHtml(
      input({ report: report({ paraphrases: [], paraphraseAnalysis: { checked: false, pairsJudged: 0, costUsd: 0, message: "Analyse non effectuée : plafond atteint." } }) }),
    );
    expect(msg).toContain("Reformulations probables");
    expect(msg).toContain("Analyse non effectuée : plafond atteint.");
    const checked = buildOriginalityReportHtml(input({ report: report({ paraphraseAnalysis: { checked: true, pairsJudged: 3, costUsd: 0, message: "Rien" } }) }));
    expect(checked).not.toContain("Reformulations probables");
  });

  it("branding : logo valide en data URL, sinon seulement le nom", () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");
    const withLogo = buildOriginalityReportHtml(input({ branding: { name: "Marque", primaryColor: "#112233", accentColor: "#445566", logo: { mime: "image/png", data: png } } }));
    expect(withLogo).toContain(`<img src="data:image/png;base64,`);
    expect(withLogo).toContain("#112233");
    const bad = buildOriginalityReportHtml(input({ branding: { name: "Marque", primaryColor: "#112233", accentColor: "#445566", logo: { mime: "image/png", data: "pas-du-png" } } }));
    expect(bad).not.toContain("<img");
    expect(bad).toContain("Marque");
  });

  it("niveaux : libellés de l'écran", () => {
    expect(buildOriginalityReportHtml(input({ report: report({ score: 90, level: "good" }) }))).toContain("Texte original");
    expect(buildOriginalityReportHtml(input({ report: report({ score: 30, level: "low" }) }))).toContain("Trop repris");
  });
});

describe("parseReportWithExtras", () => {
  const base = report();
  it("relevé sans reformulations : noyau seul", () => {
    const r = parseReportWithExtras(JSON.stringify(base));
    expect(r?.score).toBe(72);
    expect(r?.paraphrases).toBeUndefined();
    expect(r?.paraphraseAnalysis).toBeUndefined();
  });
  it("garde les reformulations valides, ignore les invalides sans échouer", () => {
    const json = JSON.stringify({
      ...base,
      paraphrases: [{ start: 1, end: 5, wordCount: 2, sourceId: "s1", excerpt: "a", confidence: 90 }, { nope: true }, "x"],
      paraphraseAnalysis: { checked: false, message: "Non vérifié." },
    });
    const r = parseReportWithExtras(json);
    expect(r?.paraphrases).toHaveLength(1);
    expect(r?.paraphraseAnalysis).toMatchObject({ checked: false, message: "Non vérifié." });
  });
  it("champs de reformulation de mauvais type : ignorés", () => {
    const r = parseReportWithExtras(JSON.stringify({ ...base, paraphrases: "oops", paraphraseAnalysis: 5 }));
    expect(r?.paraphrases).toBeUndefined();
    expect(r?.paraphraseAnalysis).toBeUndefined();
  });
  it("non-régression : paraphraseAnalysis de mauvais type et reformulation invalide n'invalident pas le relevé", () => {
    const json = JSON.stringify({
      ...base,
      paraphrases: [
        { start: 1, end: 5, wordCount: 2, sourceId: "s1", excerpt: "a", confidence: 90 },
        { start: 1, end: 5, wordCount: 2, sourceId: "s1", excerpt: "b", confidence: 250 },
      ],
      paraphraseAnalysis: "pas un objet",
    });
    const r = parseReportWithExtras(json);
    expect(r).not.toBeNull();
    expect(r?.score).toBe(72);
    expect(r?.paraphrases).toHaveLength(1);
    expect(r?.paraphrases?.[0].excerpt).toBe("a");
    expect(r?.paraphraseAnalysis).toBeUndefined();
  });
  it("noyau illisible : null", () => {
    expect(parseReportWithExtras("pas du json")).toBeNull();
    expect(parseReportWithExtras(JSON.stringify({ score: "x" }))).toBeNull();
  });
});
