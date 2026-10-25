import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { contentHashOfHtml } from "../fingerprint";
import type { StoredRun } from "../ports";
import type { OriginalityReport } from "../types";
import { produceOriginalityReportPdf, reportFileName } from "./service";

const CONTENT = "<p>Intro du texte. La laine de verre reste le choix courant. Fin.</p>";
const report: OriginalityReport = {
  score: 80,
  level: "watch",
  wordCount: 12,
  copiedWordCount: 6,
  sources: [{ id: "s1", kind: "COMPETITOR", label: "Concurrent", url: "https://exemple.fr/a", documentId: null, position: 1, wordCount: 100 }],
  sourcesCompared: 4,
  passages: [{ start: 16, end: 57, wordCount: 6, sourceId: "s1", excerpt: "La laine de verre" }],
  repeats: [],
  failures: [],
};

function run(over: Partial<StoredRun> = {}): StoredRun {
  return {
    id: "r1",
    documentId: "d1",
    contentHash: contentHashOfHtml(CONTENT),
    score: 80,
    level: "watch",
    costUsd: 0,
    fromCache: false,
    report: JSON.stringify(report),
    createdAt: new Date("2026-10-24T10:00:00Z"),
    ...over,
  };
}

const base = (over: Record<string, unknown> = {}) => ({
  loadSite: async () => ({ name: "Site", domain: "exemple.com" }),
  loadDocument: async () => ({ title: "Élégant <titre> : isolation !", content: CONTENT }),
  findLatestRun: async () => run(),
  loadBranding: async () => ({ name: "Marque", primaryColor: "#1d4ed8", accentColor: "#f59e0b", logo: null }),
  now: () => new Date("2026-10-25T09:00:00Z"),
  ...over,
});

describe("reportFileName", () => {
  it("assainit le titre", () => {
    expect(reportFileName("Élégant <titre> : isolation !", new Date("2026-10-25T09:00:00Z"))).toBe("rapport-originalite-elegant-titre-isolation-2026-10-25.pdf");
    expect(reportFileName("../../etc", new Date("2026-10-25T09:00:00Z"))).toBe("rapport-originalite-etc-2026-10-25.pdf");
    expect(reportFileName("???", new Date("2026-10-25T09:00:00Z"))).toBe("rapport-originalite-texte-2026-10-25.pdf");
    expect(reportFileName("a".repeat(300), new Date("2026-10-25T09:00:00Z")).length).toBeLessThan(100);
  });
});

describe("produceOriginalityReportPdf", () => {
  it("rend le HTML puis le PDF du dernier relevé", async () => {
    const renderPdf = vi.fn(async (html: string) => Buffer.from(`%PDF-fake:${html.length}`));
    const out = await produceOriginalityReportPdf("s", "d1", base({ renderPdf }));
    expect(renderPdf).toHaveBeenCalledTimes(1);
    const html = renderPdf.mock.calls[0][0];
    expect(html).toContain("La laine de verre reste le choix courant.");
    expect(html).not.toContain("Le texte a changé depuis ce relevé");
    expect(out.fileName).toBe("rapport-originalite-elegant-titre-isolation-2026-10-25.pdf");
    expect(Buffer.from(out.pdf).toString().startsWith("%PDF-fake")).toBe(true);
  });

  it("texte modifié depuis le relevé : bandeau, pas d'extrait du document", async () => {
    const renderPdf = vi.fn(async () => Buffer.from("%PDF"));
    await produceOriginalityReportPdf("s", "d1", base({ renderPdf, findLatestRun: async () => run({ contentHash: "autre" }) }));
    const html = (renderPdf.mock.calls[0] as unknown as [string])[0];
    expect(html).toContain("Le texte a changé depuis ce relevé");
    expect(html).not.toContain("La laine de verre reste le choix courant.");
  });

  it("lit les reformulations stockées", async () => {
    const withPara = JSON.stringify({ ...report, paraphrases: [{ start: 16, end: 57, wordCount: 6, sourceId: "s1", excerpt: "Autre formulation", confidence: 88 }] });
    const renderPdf = vi.fn(async () => Buffer.from("%PDF"));
    await produceOriginalityReportPdf("s", "d1", base({ renderPdf, findLatestRun: async () => run({ report: withPara }) }));
    expect((renderPdf.mock.calls[0] as unknown as [string])[0]).toContain("Reformulations probables");
  });

  it("404 sans relevé ou relevé illisible, sans appeler le rendu", async () => {
    const renderPdf = vi.fn(async () => Buffer.from("%PDF"));
    await expect(produceOriginalityReportPdf("s", "d1", base({ renderPdf, findLatestRun: async () => null }))).rejects.toMatchObject({ status: 404 });
    await expect(produceOriginalityReportPdf("s", "d1", base({ renderPdf, findLatestRun: async () => run({ report: "{" }) }))).rejects.toMatchObject({ status: 404 });
    expect(renderPdf).not.toHaveBeenCalled();
  });

  it("propage le 404 du site ou du document", async () => {
    const notFound = async () => {
      throw new HttpError(404, "Document introuvable.");
    };
    await expect(produceOriginalityReportPdf("s", "d1", base({ loadDocument: notFound }))).rejects.toMatchObject({ status: 404 });
  });
});
