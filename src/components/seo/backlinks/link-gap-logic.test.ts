import { describe, expect, it } from "vitest";
import type { SurveyQuote } from "@/lib/seo/backlinks/types";
import {
  formatSpamScore,
  isCostChanged,
  linkGapConfirmationText,
  linkGapErrorMessage,
  linkGapExportUrl,
  linkGapOffer,
  linkGapUrl,
  pageOf,
  quoteCacheSummary,
  rowSummary,
  truncatedCompetitors,
} from "./link-gap-logic";
import { BacklinksApiError } from "./table-logic";

const line = (id: string, cached: boolean) => ({ id, label: id, rows: 500, estimateUsd: 0.035, cached, cachedAt: cached ? "2026-12-01T00:00:00.000Z" : null });
const quote = (lines: ReturnType<typeof line>[], extra: Partial<SurveyQuote> = {}): SurveyQuote => {
  const payableUsd = Math.round(lines.filter((l) => !l.cached).length * 0.035 * 1e6) / 1e6;
  return { lines, payableUsd, remainingUsd: 10, exceedsCap: false, allCached: lines.every((l) => l.cached), ...extra };
};

describe("adresses", () => {
  it("encodent l'identifiant du site", () => {
    expect(linkGapUrl("a/b")).toBe("/api/seo/a%2Fb/backlinks/ecart-liens");
    expect(linkGapExportUrl("s1")).toBe("/api/seo/s1/backlinks/ecart-liens/export");
  });
});

describe("linkGapOffer", () => {
  it("à lancer : coût payable ; plafond dépassé = grisé", () => {
    expect(linkGapOffer({ status: "needs_call", quote: quote([line("a", true), line("b", false)]) })).toEqual({ kind: "analyze", costUsd: 0.035, actualiser: false, enabled: true });
    expect(linkGapOffer({ status: "needs_call", quote: quote([line("b", false)], { exceedsCap: true }) }).enabled).toBe(false);
  });

  it("prêt : actualisation au coût plein, grisée si elle dépasse le reste du plafond", () => {
    expect(linkGapOffer({ status: "ready", quote: quote([line("a", true), line("b", true)]) })).toEqual({ kind: "refresh", costUsd: 0.07, actualiser: true, enabled: true });
    expect(linkGapOffer({ status: "ready", quote: quote([line("a", true)], { remainingUsd: 0.01 }) }).enabled).toBe(false);
  });

  it("rien à proposer : sans concurrent, non configuré, plafond", () => {
    for (const status of ["no_competitors", "not_configured", "cap_reached"] as const) {
      expect(linkGapOffer({ status, quote: quote([line("a", false)]) }).kind).toBeNull();
    }
    expect(linkGapOffer({ status: "ready", quote: quote([]) }).kind).toBeNull();
  });

  it("texte de confirmation avec le montant", () => {
    expect(linkGapConfirmationText({ kind: "analyze", costUsd: 0.07, actualiser: false, enabled: true })).toContain("0,07 $");
    expect(linkGapConfirmationText({ kind: "refresh", costUsd: 0.035, actualiser: true, enabled: true })).toMatch(/^Cette actualisation ignore/);
  });
});

describe("libellés", () => {
  it("résumé du cache", () => {
    expect(quoteCacheSummary(quote([line("a", true), line("b", false), line("c", false)]))).toBe("1 concurrent déjà en cache (gratuit), 2 à analyser");
    expect(quoteCacheSummary(quote([line("a", true), line("b", true)]))).toBe("2 concurrents déjà en cache (gratuit)");
    expect(quoteCacheSummary(quote([]))).toBe("Aucun concurrent à analyser");
  });

  it("score de spam et résumé d'une ligne", () => {
    expect(formatSpamScore(12.4)).toBe("12 / 100");
    expect(formatSpamScore(null)).toBe("—");
    expect(rowSummary({ domain: "x.fr", competitorCount: 2 }, 3)).toBe("x.fr fait un lien vers 2 concurrents sur 3");
    expect(rowSummary({ domain: "x.fr", competitorCount: 1 }, 0)).toBe("x.fr fait un lien vers 1 concurrent");
  });

  it("concurrents tronqués", () => {
    expect(truncatedCompetitors({ data: null })).toEqual([]);
    expect(
      truncatedCompetitors({
        data: {
          rows: [],
          missing: [],
          competitors: [
            { domain: "a.com", collectedAt: null, received: 500, total: 900, truncated: true },
            { domain: "b.com", collectedAt: null, received: 3, total: 3, truncated: false },
          ],
        },
      }),
    ).toEqual(["a.com"]);
  });
});

describe("pageOf", () => {
  it("découpe et borne la page", () => {
    const rows = Array.from({ length: 120 }, (_, i) => i);
    expect(pageOf(rows, 1)).toMatchObject({ page: 1, pageCount: 3 });
    expect(pageOf(rows, 3).items).toEqual(rows.slice(100));
    expect(pageOf(rows, 99).page).toBe(3);
    expect(pageOf(rows, 0).page).toBe(1);
    expect(pageOf([], 4)).toEqual({ items: [], page: 1, pageCount: 1 });
  });
});

describe("messages d'erreur", () => {
  it("coût changé, plafond, message serveur, réseau", () => {
    const changed = new BacklinksApiError(409, "Le coût a changé", "cost_changed");
    expect(isCostChanged(changed)).toBe(true);
    expect(linkGapErrorMessage(changed)).toMatch(/relancez l'analyse/);
    expect(linkGapErrorMessage(new BacklinksApiError(402, "Erreur 402", "cap_reached"))).toMatch(/plafond mensuel/);
    expect(linkGapErrorMessage(new BacklinksApiError(502, "DataForSEO est momentanément indisponible", "unavailable"))).toBe("DataForSEO est momentanément indisponible");
    expect(linkGapErrorMessage(new TypeError("x"))).toMatch(/Impossible de joindre le serveur/);
    expect(isCostChanged(new Error("x"))).toBe(false);
  });
});
