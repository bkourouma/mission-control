import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DAILY_CAP_MAX_USD, DAILY_CAP_MIN_USD, estimateDailyQuote, buildQuoteLines } from "@/lib/seo/rank-daily/logic";
import {
  CAP_MAX_USD,
  CAP_MIN_USD,
  activationBody,
  canActivate,
  capBody,
  capToInput,
  confirmLabel,
  needsConfirmation,
  parseCapInput,
  quoteWarnings,
  readQuoteConflict,
  spendRows,
  stateNeedsAttention,
  usd,
  withQuote,
  type DailyQuoteResult,
  type DailyStatus,
} from "./releve-quotidien-logic";
import { DailyView } from "./releve-quotidien";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined }) }));

function quote(over: Partial<{ keywords: number; cap: number; global: number }> = {}): DailyQuoteResult {
  const q = estimateDailyQuote({ keywords: over.keywords ?? 3, optionCapUsd: over.cap ?? 2, globalRemainingUsd: over.global ?? 50, globalCapUsd: 50 });
  return { ...q, priorityTag: "prioritaire", lines: buildQuoteLines(q) };
}

function status(over: Partial<DailyStatus> = {}, q: DailyQuoteResult = quote()): DailyStatus {
  return {
    siteId: "s1",
    settings: { siteId: "s1", enabled: false, monthlyCapUsd: 2, acceptedQuoteUsd: null, acceptedAt: null },
    quote: q,
    month: "2026-12",
    monthSpentUsd: 0.3,
    optionRemainingUsd: 1.7,
    acceptedRemainingUsd: null,
    globalRemainingUsd: 49,
    affordableCount: 100,
    state: "off",
    message: "Le relevé quotidien est désactivé : seul le relevé hebdomadaire est fait.",
    reservedToday: 4,
    lastDay: null,
    priorityTag: "prioritaire",
    dataForSeoConfigured: true,
    ...over,
  };
}

const noop = () => undefined;
const render = (s: DailyStatus, extra: Record<string, unknown> = {}) =>
  renderToStaticMarkup(createElement(DailyView, { status: s, busy: false, error: null, onActivate: noop, onDeactivate: noop, onSaveCap: noop, ...extra }));

describe("bornes", () => {
  it("identiques à celles du noyau", () => {
    expect(CAP_MIN_USD).toBe(DAILY_CAP_MIN_USD);
    expect(CAP_MAX_USD).toBe(DAILY_CAP_MAX_USD);
  });
});

describe("parseCapInput", () => {
  it("accepte virgule et point, refuse vide, texte et hors bornes", () => {
    expect(parseCapInput("2,5")).toEqual({ ok: true, value: 2.5 });
    expect(parseCapInput(" 0.1 ")).toEqual({ ok: true, value: 0.1 });
    expect(parseCapInput("50")).toEqual({ ok: true, value: 50 });
    expect(parseCapInput("")).toMatchObject({ ok: false });
    expect(parseCapInput("abc")).toMatchObject({ ok: false });
    expect(parseCapInput("-3")).toMatchObject({ ok: false });
    const low = parseCapInput("0,05");
    expect(low.ok ? "" : low.message).toMatch(/au moins/);
    const high = parseCapInput("50,5");
    expect(high.ok ? "" : high.message).toMatch(/dépasser/);
  });
  it("capToInput", () => expect(capToInput(2.5)).toBe("2,5"));
});

describe("confirmation", () => {
  it("activer et relever exigent le devis, désactiver et baisser non", () => {
    const off = { enabled: false, monthlyCapUsd: 2 };
    const on = { enabled: true, monthlyCapUsd: 2 };
    expect(needsConfirmation(off, { enabled: true, monthlyCapUsd: 2 })).toBe(true);
    expect(needsConfirmation(on, { enabled: true, monthlyCapUsd: 5 })).toBe(true);
    expect(needsConfirmation(on, { enabled: true, monthlyCapUsd: 1 })).toBe(false);
    expect(needsConfirmation(on, { enabled: true, monthlyCapUsd: 2 })).toBe(false);
    expect(needsConfirmation(on, { enabled: false, monthlyCapUsd: 9 })).toBe(false);
  });
  it("libellé et corps portent le devis courant", () => {
    const q = quote();
    expect(confirmLabel(q)).toBe(`Je confirme jusqu'à ${usd(1.188)} par mois`);
    expect(activationBody(q, 3)).toEqual({ enabled: true, monthlyCapUsd: 3, confirmedQuoteUsd: q.maxMonthlyUsd });
    const s = status({ settings: { siteId: "s1", enabled: true, monthlyCapUsd: 2, acceptedQuoteUsd: 1.188, acceptedAt: "x" } });
    expect(capBody(s, 1)).toEqual({ monthlyCapUsd: 1 });
    expect(capBody(s, 4)).toEqual({ monthlyCapUsd: 4, confirmedQuoteUsd: q.maxMonthlyUsd });
  });
});

describe("avertissements", () => {
  it("aucun si tout va bien", () => expect(quoteWarnings(quote(), 2)).toEqual([]));
  it("plafond de l'option inférieur au devis", () => {
    const w = quoteWarnings(quote({ keywords: 20 }), 2);
    expect(w.map((x) => x.id)).toContain("option_cap");
  });
  it("reste global insuffisant, pas de mot-clé, DataForSEO absent", () => {
    expect(quoteWarnings(quote({ global: 0.5 }), 2).map((x) => x.id)).toContain("global_remaining");
    expect(quoteWarnings(quote({ keywords: 0 }), 2).map((x) => x.id)).toContain("no_keywords");
    expect(quoteWarnings(quote(), 2, false).map((x) => x.id)).toContain("not_configured");
    expect(canActivate(quote({ keywords: 0 }))).toBe(false);
  });
});

describe("conflit 409", () => {
  it("lit code et devis, ignore le reste", () => {
    const q = quote();
    expect(readQuoteConflict(409, { error: "Le devis a changé", code: "quote_changed", quote: q })).toMatchObject({ code: "quote_changed", quote: q });
    expect(readQuoteConflict(409, { error: "archivé" })).toBeNull();
    expect(readQuoteConflict(400, { code: "quote_changed", quote: q })).toBeNull();
    expect(readQuoteConflict(409, undefined)).toBeNull();
  });
  it("withQuote remplace seulement le devis", () => {
    const q = quote({ keywords: 5 });
    const s = withQuote(status(), q);
    expect(s.quote.maxMonthlyUsd).toBe(q.maxMonthlyUsd);
    expect(s.settings.enabled).toBe(false);
  });
  it("états", () => {
    expect(stateNeedsAttention("off")).toBe(false);
    expect(stateNeedsAttention("active")).toBe(false);
    expect(stateNeedsAttention("option_cap_reached")).toBe(true);
    expect(spendRows(status()).map((r) => r.value)).toContain("4");
  });
});

describe("DailyView", () => {
  it("désactivé : devis, plafond, case de confirmation explicite, activation bloquée sans confirmation", () => {
    const html = render(status());
    expect(html).toContain("Devis mensuel");
    expect(html).toContain("3 mots-clés prioritaires × 2 appareils × 30 jours");
    expect(html).toContain(`Je confirme jusqu&#x27;à ${usd(1.188)} par mois`);
    expect(html).toContain("Plafond mensuel de l");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*(<svg.*?<\/svg>)?Activer le relevé quotidien/);
    expect(html).not.toContain("Désactiver le relevé quotidien");
  });
  it("devis déjà confirmé : le bouton d'activation est actif", () => {
    const html = render(status(), { initialConfirmedFor: 1.188 });
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Activer le relevé quotidien/);
    expect(html).toContain("Activer le relevé quotidien");
  });
  it("confirmation périmée (autre montant) : activation bloquée", () => {
    const html = render(status(), { initialConfirmedFor: 0.5 });
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Activer le relevé quotidien/);
  });
  it("sans mot-clé prioritaire : avertissement et activation bloquée", () => {
    const html = render(status({}, quote({ keywords: 0 })), { initialConfirmedFor: 0 });
    expect(html).toContain("Aucun mot-clé suivi ne porte l");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Activer le relevé quotidien/);
  });
  it("actif : état, dépense, reste, relevés du jour, désactivation en un clic", () => {
    const html = render(status({ state: "active", message: "Relevé quotidien actif.", settings: { siteId: "s1", enabled: true, monthlyCapUsd: 2, acceptedQuoteUsd: 1.188, acceptedAt: "x" } }));
    expect(html).toContain("Actif");
    expect(html).toContain("Dépensé ce mois-ci");
    expect(html).toContain("Relevés réservés aujourd");
    expect(html).toContain("Désactiver le relevé quotidien");
    expect(html).toContain("Enregistrer le plafond");
    expect(html).not.toContain("Je confirme jusqu");
  });
  it("erreur serveur affichée en alerte", () => {
    expect(render(status(), { error: "Le devis a changé : 2,00 $" })).toContain("Le devis a changé");
  });
});
