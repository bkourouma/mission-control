import { describe, expect, it } from "vitest";
import type { OriginalityQuote } from "@/lib/seo/originality/types";
import { QUOTE, SOURCES, makeHistoryItem, makeReport, makeRun } from "./fixtures";
import {
  LEVEL_ADVICE, LEVEL_LABELS, baselineAfterLoad, quoteBlockMessage, effectiveStale, ellipsize, formatCostUsd, formatRunDate, historyEntries, levelClasses, levelOfScore,
  passageTitle, quoteSummary, safeExternalUrl, scoreHeadline, siteDocumentHref, sortPassages, sourceLabel, sourceOfPassage, summarizeSources,
} from "./logic";

describe("niveaux", () => {
  it("libellés et conseils", () => {
    expect(LEVEL_LABELS).toEqual({ good: "Texte original", watch: "À surveiller", low: "Trop repris" });
    expect(LEVEL_ADVICE.watch).toContain("Reformulez");
    expect(LEVEL_ADVICE.low).toContain("réécrivez");
  });
  it("seuils 59/60/84/85", () => {
    expect(levelOfScore(85)).toBe("good");
    expect(levelOfScore(84)).toBe("watch");
    expect(levelOfScore(60)).toBe("watch");
    expect(levelOfScore(59)).toBe("low");
  });
  it("bornes et NaN", () => {
    expect(levelOfScore(150)).toBe("good");
    expect(levelOfScore(-5)).toBe("low");
    expect(levelOfScore(Number.NaN)).toBe("low");
  });
  it("classes", () => {
    expect(levelClasses("good").badge).toBe("border-ok/40 bg-ok/10 text-ok");
    expect(levelClasses("watch").bar).toBe("bg-amber-500");
    expect(levelClasses("low").text).toBe("text-destructive");
  });
});

describe("formatCostUsd", () => {
  it("formats", () => {
    expect(formatCostUsd(0.002)).toBe("0,002 $");
    expect(formatCostUsd(0.01)).toBe("0,01 $");
    expect(formatCostUsd(1.25)).toBe("1,25 $");
    expect(formatCostUsd(2)).toBe("2,00 $");
    expect(formatCostUsd(0.0123)).toBe("0,012 $");
  });
  it("gratuit, minuscule, invalide", () => {
    expect(formatCostUsd(0)).toBe("Gratuit");
    expect(formatCostUsd(Number.NaN)).toBe("Gratuit");
    expect(formatCostUsd(-1)).toBe("Gratuit");
    expect(formatCostUsd(0.0001)).toBe("moins de 0,001 $");
  });
});

describe("quoteSummary", () => {
  it("devis ordinaire", () => {
    const s = quoteSummary(QUOTE);
    expect(s.lines).toEqual(["10 pages concurrentes à lire", "14 autres textes de votre site comparés"]);
    expect(s.costLabel).toBe("0,002 $");
    expect(s.siteOnly).toBe(false);
  });
  it("singulier", () => {
    const q: OriginalityQuote = { ...QUOTE, pagesToRead: 1, siteDocuments: 1 };
    expect(quoteSummary(q).lines).toEqual(["1 page concurrente à lire", "1 autre texte de votre site comparé"]);
  });
  it("sans concurrents, cache et gratuit", () => {
    const s = quoteSummary({ pagesToRead: 0, serpCached: true, estimatedCostUsd: 0, siteDocuments: 0 });
    expect(s.lines).toEqual(["Aucune page concurrente à lire", "Aucun autre texte de votre site à comparer", "Classement Google déjà en cache : aucun coût"]);
    expect(s.costLabel).toBe("Gratuit (relevé Google en cache)");
    expect(s.siteOnly).toBe(true);
  });
});

describe("formatRunDate", () => {
  it("formate en UTC", () => {
    expect(formatRunDate("2026-10-24T14:05:00.000Z", { timeZone: "UTC" })).toBe("24 oct. 2026 à 14:05");
    expect(formatRunDate("2026-10-24T00:07:00.000Z", { timeZone: "UTC" })).toBe("24 oct. 2026 à 00:07");
  });
  it("date invalide", () => {
    expect(formatRunDate("pas une date")).toBe("date inconnue");
  });
});

describe("passages et sources", () => {
  it("sortPassages ne modifie pas l'entrée", () => {
    const input = makeReport().passages;
    const copy = [...input];
    const sorted = sortPassages(input);
    expect(sorted.map((p) => p.start)).toEqual([10, 120]);
    expect(input).toEqual(copy);
    const ties = sortPassages([{ ...input[0], start: 5, end: 9 }, { ...input[0], start: 5, end: 7 }]);
    expect(ties.map((p) => p.end)).toEqual([7, 9]);
  });
  it("summarizeSources", () => {
    const report = makeReport({ sources: [...SOURCES, { ...SOURCES[0], id: "s3", label: "Sans passage" }] });
    const out = summarizeSources(report);
    expect(out.map((s) => [s.source.id, s.passageCount, s.copiedWords])).toEqual([["s2", 1, 24], ["s1", 1, 14], ["s3", 0, 0]]);
  });
  it("départage par id et ignore les passages orphelins", () => {
    const report = makeReport({
      sources: [{ ...SOURCES[0], id: "s9" }, { ...SOURCES[0], id: "s1" }],
      passages: [{ start: 0, end: 1, wordCount: 5, sourceId: "zz", excerpt: "" }],
    });
    expect(summarizeSources(report).map((s) => s.source.id)).toEqual(["s1", "s9"]);
  });
  it("sourceOfPassage", () => {
    const report = makeReport();
    expect(sourceOfPassage(report, report.passages[0])?.id).toBe("s2");
    expect(sourceOfPassage(report, { ...report.passages[0], sourceId: "nope" })).toBeNull();
  });
});

describe("safeExternalUrl", () => {
  it("accepte http(s)", () => {
    expect(safeExternalUrl("https://exemple.fr/a")).toBe("https://exemple.fr/a");
    expect(safeExternalUrl("http://exemple.fr")).toBe("http://exemple.fr/");
  });
  it("refuse le reste", () => {
    for (const u of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "/relatif", "exemple.fr", "ftp://x.fr", "", null, undefined]) {
      expect(safeExternalUrl(u)).toBeNull();
    }
  });
});

describe("siteDocumentHref", () => {
  it("encode les segments", () => {
    expect(siteDocumentHref("s 1", "d/2")).toBe("/seo/s%201/redaction/d%2F2");
  });
});

describe("libellés", () => {
  it("scoreHeadline", () => {
    expect(scoreHeadline(makeReport())).toBe("140 mots repris sur 500");
    expect(scoreHeadline(makeReport({ wordCount: 1, copiedWordCount: 1 }))).toBe("1 mot repris sur 1");
    expect(scoreHeadline(makeReport({ wordCount: 10, copiedWordCount: 0 }))).toBe("0 mot repris sur 10");
    expect(scoreHeadline(makeReport({ wordCount: 0, copiedWordCount: 0 }))).toBe("Aucun mot à analyser");
  });
  it("sourceLabel", () => {
    expect(sourceLabel(SOURCES[0])).toBe("n° 2 sur Google · Isolation des combles : le guide");
    expect(sourceLabel(SOURCES[1])).toBe("Votre texte · Prix de l'isolation 2026");
    expect(sourceLabel({ ...SOURCES[0], position: null })).toBe("Isolation des combles : le guide");
    expect(sourceLabel({ ...SOURCES[0], label: "  " })).toBe("n° 2 sur Google · Source sans titre");
    expect(sourceLabel({ ...SOURCES[1], label: "" })).toBe("Votre texte · Source sans titre");
  });
  it("passageTitle", () => {
    const p = makeReport().passages;
    expect(passageTitle(p[0], SOURCES[0])).toBe("24 mots · Isolation des combles : le guide");
    expect(passageTitle({ ...p[0], wordCount: 1 }, SOURCES[0])).toBe("1 mot · Isolation des combles : le guide");
    expect(passageTitle(p[0], null)).toBe("24 mots · Source inconnue");
  });
});

describe("ellipsize", () => {
  it("laisse un texte court", () => {
    expect(ellipsize("  bonjour  ", 20)).toBe("bonjour");
  });
  it("coupe sur un mot", () => {
    const out = ellipsize("Isoler ses combles permet de réduire", 20);
    expect(out).toBe("Isoler ses combles…");
    expect([...out].length).toBeLessThanOrEqual(20);
  });
  it("coupe franche sur un mot unique trop long", () => {
    expect(ellipsize("supercalifragilistic", 8)).toBe("superca…");
  });
  it("ne casse pas un emoji", () => {
    const out = ellipsize("ab 👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦", 5);
    expect(out).not.toMatch(/[\uD800-\uDBFF]…$/);
    expect(out).toBe("ab…");
    expect(ellipsize("😀😀😀😀😀😀", 4)).toBe("😀😀😀…");
  });
  it("max très petit", () => {
    expect(ellipsize("bonjour le monde", 1)).toBe("…");
    expect(ellipsize("bonjour le monde", 0)).toBe("");
  });
});

describe("devis étendu", () => {
  it("mode site_only ou 0 page : sans concurrents", () => {
    expect(quoteSummary({ ...QUOTE, mode: "site_only" }).siteOnly).toBe(true);
    expect(quoteSummary({ ...QUOTE, mode: "full" }).siteOnly).toBe(false);
    expect(quoteSummary({ ...QUOTE, pagesToRead: 0 }).siteOnly).toBe(true);
  });
  it("quoteBlockMessage", () => {
    expect(quoteBlockMessage(QUOTE)).toBeNull();
    expect(quoteBlockMessage({ ...QUOTE, block: { code: "not_configured", status: 503, message: "Texte trop court." } })).toBe("Texte trop court.");
    expect(quoteBlockMessage({ ...QUOTE, block: { code: "cap_reached", status: 402, message: "Impossible." } })).toBe("Impossible.");
    expect(quoteBlockMessage({ ...QUOTE, block: null, message: "Voir message." })).toBeNull();
  });
});

describe("effectiveStale et historique", () => {
  it("effectiveStale", () => {
    expect(effectiveStale(makeRun(), { textChanged: false })).toBe(false);
    expect(effectiveStale(makeRun(), { textChanged: true })).toBe(true);
    expect(effectiveStale(makeRun({ stale: true }), { textChanged: false })).toBe(true);
  });
  it("historyEntries", () => {
    const history = [makeHistoryItem({ id: "a" }), makeHistoryItem({ id: "b", stale: true, score: 40, level: "low" })];
    const out = historyEntries(history, "b", { timeZone: "UTC" });
    expect(out).toEqual([
      { id: "a", score: 72, level: "watch", date: "24 oct. 2026 à 14:05", current: false, stale: false },
      { id: "b", score: 40, level: "low", date: "24 oct. 2026 à 14:05", current: true, stale: true },
    ]);
    expect(historyEntries(history, null).every((e) => !e.current)).toBe(true);
  });
  it("limite à 10", () => {
    const many = Array.from({ length: 14 }, (_, i) => makeHistoryItem({ id: `r${i}` }));
    const out = historyEntries(many, null);
    expect(out).toHaveLength(10);
    expect(out[0].id).toBe("r0");
  });
});

describe("baselineAfterLoad", () => {
  it("texte actuel seulement si relevé à jour et éditeur sans modification en attente", () => {
    expect(baselineAfterLoad({ stale: false }, false, "Texte")).toBe("Texte");
    expect(baselineAfterLoad({ stale: false }, true, "Texte")).toBeNull();
    expect(baselineAfterLoad({ stale: true }, false, "Texte")).toBeNull();
    expect(baselineAfterLoad(null, false, "Texte")).toBeNull();
  });
});
