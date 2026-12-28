import { describe, expect, it } from "vitest";
import type { SurveyQuote } from "@/lib/seo/backlinks/types";
import {
  confirmationText,
  curveSummary,
  effectiveQuote,
  formatDay,
  formatShare,
  fullCostQuote,
  noticeKind,
  panelState,
  resolveTab,
  successMessage,
  TAB_LABELS,
  totalChange,
  visibleTabs,
  nextStep,
} from "./screen-logic";

const quote = (over: Partial<SurveyQuote> = {}): SurveyQuote => ({
  lines: [
    { id: "summary", label: "Résumé", rows: 0, estimateUsd: 0.02, cached: true, cachedAt: "2026-10-01T10:00:00.000Z" },
    { id: "domains", label: "Domaines", rows: 500, estimateUsd: 0.1, cached: false, cachedAt: null },
  ],
  payableUsd: 0.1,
  remainingUsd: 49,
  exceedsCap: false,
  allCached: false,
  ...over,
});

const input = (over: Partial<Parameters<typeof panelState>[0]> = {}) => ({
  quote: quote(),
  actualiser: false,
  configured: true,
  paused: false,
  launching: false,
  ...over,
});

describe("coût plein", () => {
  it("compte toutes les lignes quand on force l'actualisation", () => {
    const full = fullCostQuote(quote());
    expect(full.payableUsd).toBeCloseTo(0.12, 6);
    expect(full.lines.every((l) => !l.cached)).toBe(true);
    expect(full.allCached).toBe(false);
  });
  it("recalcule le dépassement du plafond", () => {
    expect(fullCostQuote(quote({ remainingUsd: 0.11 })).exceedsCap).toBe(true);
  });
  it("laisse le devis du serveur sans actualisation", () => {
    const q = quote();
    expect(effectiveQuote(q, false)).toBe(q);
  });
});

describe("panelState", () => {
  it("affiche le coût dans le bouton et envoie ce coût", () => {
    const s = panelState(input());
    expect(s.buttonLabel).toBe("Lancer un relevé (0,10 $)");
    expect(s.maxCostUsd).toBe(0.1);
    expect(s.disabled).toBe(false);
  });
  it("tout en cache : aucun coût", () => {
    const q = quote({ payableUsd: 0, allCached: true, lines: quote().lines.map((l) => ({ ...l, cached: true })) });
    const s = panelState(input({ quote: q }));
    expect(s.free).toBe(true);
    expect(s.note).toBe("Aucun coût : les données de moins de 30 jours sont réutilisées.");
    expect(s.disabled).toBe(false);
  });
  it("actualiser sur un devis tout en cache redevient payant", () => {
    const q = quote({ payableUsd: 0, allCached: true, lines: quote().lines.map((l) => ({ ...l, cached: true })) });
    const s = panelState(input({ quote: q, actualiser: true }));
    expect(s.free).toBe(false);
    expect(s.maxCostUsd).toBeCloseTo(0.12, 6);
  });
  it("bloque si le plafond est dépassé", () => {
    const s = panelState(input({ quote: quote({ exceedsCap: true, remainingUsd: 0.05 }) }));
    expect(s.disabled).toBe(true);
    expect(s.reason).toBe("cap");
  });
  it("bloque en pause des dépenses si le relevé est payant, pas s'il est gratuit", () => {
    expect(panelState(input({ paused: true })).reason).toBe("cap");
    const free = quote({ payableUsd: 0, allCached: true });
    expect(panelState(input({ paused: true, quote: free })).disabled).toBe(false);
  });
  it("bloque sans identifiants", () => {
    expect(panelState(input({ configured: false })).reason).toBe("not_configured");
  });
  it("bloque pendant un relevé", () => {
    const s = panelState(input({ launching: true }));
    expect(s.disabled).toBe(true);
    expect(s.buttonLabel).toBe("Relevé en cours…");
  });
});

describe("textes", () => {
  it("confirmation du coût", () => {
    expect(confirmationText({ free: false, maxCostUsd: 0.1 }, false)).toBe("Lancer le relevé pour 0,10 $ au maximum ?");
    expect(confirmationText({ free: false, maxCostUsd: 0.1 }, true)).toContain("cache de 30 jours");
    expect(confirmationText({ free: true, maxCostUsd: 0 }, false)).toContain("Aucun coût");
  });
  it("succès", () => {
    expect(successMessage({ costUsd: 0.12, fromCacheOnly: false, created: true })).toBe("Relevé enregistré. Coût réel : 0,12 $.");
    expect(successMessage({ costUsd: 0, fromCacheOnly: true, created: true })).toContain("aucun");
    expect(successMessage({ costUsd: 0, fromCacheOnly: true, created: false })).toContain("Rien n'a été ajouté");
  });
  it("formats", () => {
    expect(formatShare(null)).toBe("—");
    expect(formatShare(72.5)).toBe("72,5 %");
    expect(formatDay("2026-10-03T08:00:00.000Z")).toBe("3 octobre 2026");
    expect(formatDay(null)).toBe("—");
    expect(totalChange(110, 100)).toBeCloseTo(0.1);
    expect(totalChange(null, 100)).toBeNull();
    expect(totalChange(5, 0)).toBeNull();
  });
});

describe("noticeKind", () => {
  it("choisit le message selon le code puis le statut", () => {
    expect(noticeKind({ status: 403, code: "subscription_missing" })).toBe("subscription_missing");
    expect(noticeKind({ status: 403, code: null })).toBe("generic"); // « Origine non autorisée. » (src/proxy.ts)
    expect(noticeKind({ status: 409, code: "cost_changed" })).toBe("cost_changed");
    expect(noticeKind({ status: 409, code: "site_archived" })).toBe("site_archived");
    expect(noticeKind({ status: 402, code: "cap_reached" })).toBe("cap_reached");
    expect(noticeKind({ status: 503, code: "not_configured" })).toBe("not_configured");
    expect(noticeKind({ status: 502, code: "auth" })).toBe("generic");
    expect(noticeKind({ status: 503, code: null })).toBe("generic");
    expect(noticeKind({ status: 502, code: null })).toBe("generic");
    expect(noticeKind({ status: 0, code: null })).toBe("generic");
  });
});

describe("onglets et courbe", () => {
  it("sans relevé, seuls « Concurrents » et « Écart de liens » restent", () => {
    expect(visibleTabs(false)).toEqual(["concurrents", "ecart"]);
    expect(visibleTabs(true)).toEqual(["domaines", "liens", "ancres", "diff", "recuperer", "concurrents", "ecart"]);
    expect(resolveTab("liens", false)).toBe("concurrents");
    expect(resolveTab("recuperer", false)).toBe("concurrents");
    expect(resolveTab("ecart", false)).toBe("ecart");
    expect(resolveTab("liens", true)).toBe("liens");
    expect(resolveTab("recuperer", true)).toBe("recuperer");
  });
  it("chaque onglet visible a un libellé", () => {
    for (const hasSnapshot of [true, false]) for (const tab of visibleTabs(hasSnapshot)) expect(TAB_LABELS[tab].length).toBeGreaterThan(0);
    expect(TAB_LABELS.recuperer).toBe("Liens à récupérer");
    expect(TAB_LABELS.ecart).toBe("Écart de liens");
  });
  it("résumé de la courbe", () => {
    expect(curveSummary([], formatDay)).toBe("Aucune donnée d'autorité.");
    expect(curveSummary([{ date: "2026-10-01", authority: 20 }], formatDay)).toContain("Un seul point");
    expect(curveSummary([{ date: "2026-09-01", authority: 20 }, { date: "2026-10-01", authority: 25 }], formatDay)).toContain("en hausse de 5 points");
  });
});

describe("nextStep", () => {
  const base = { brokenLinks: 0, spamAverage: 5, spamWatchFrom: 30, lostDomains: 0 };
  it("priorité aux liens cassés, puis au spam, puis aux sites perdus", () => {
    expect(nextStep({ ...base, brokenLinks: 3, spamAverage: 50, lostDomains: 2 }).tab).toBe("recuperer");
    expect(nextStep({ ...base, spamAverage: 30, lostDomains: 2 }).tab).toBe("domaines");
    expect(nextStep({ ...base, lostDomains: 2 }).tab).toBe("diff");
  });
  it("sinon, propose l'écart de liens (valeurs inconnues comprises)", () => {
    expect(nextStep({ ...base, brokenLinks: null, spamAverage: null, lostDomains: null }).tab).toBe("ecart");
  });
});
