import { describe, expect, it } from "vitest";
import type { CompetitorPagesCard } from "@/lib/seo/competitors-pages-logic";
import { cardReferenceText, emptyListText, formatCheckedAt, formatDay, hiddenPagesText, knownPagesText } from "./pages-logic";

const card = (over: Partial<CompetitorPagesCard> = {}): CompetitorPagesCard => ({
  competitorId: "c1",
  domain: "rival.com",
  name: null,
  status: "ok",
  statusMessage: "",
  checkedAt: "2026-12-05T10:00:00.000Z",
  totalPages: 10,
  baselineAt: "2026-11-01T10:00:00.000Z",
  referenceOnly: false,
  newPages: [],
  newPagesCount: 0,
  ...over,
});

describe("dates", () => {
  it("formate en français, en UTC", () => {
    expect(formatDay("2026-12-05T23:30:00Z")).toBe("5 décembre 2026");
    expect(formatCheckedAt("2026-12-05T10:05:00Z")).toMatch(/^5 décembre 2026 .*10:05 \(UTC\)$/);
  });
  it("valeur absente ou illisible", () => {
    expect(formatDay(null)).toBe("—");
    expect(formatDay("n'importe quoi")).toBe("—");
    expect(formatCheckedAt(null)).toBe("jamais");
  });
});

describe("textes d'une carte", () => {
  it("première lecture : état de référence daté", () => {
    expect(cardReferenceText(card({ referenceOnly: true }))).toBe("État de référence enregistré le 1 novembre 2026 : les nouvelles pages apparaîtront aux prochains contrôles.");
    expect(cardReferenceText(card())).toBeNull();
  });
  it("liste vide : message selon l'état", () => {
    expect(emptyListText(card())).toBe("Aucune nouvelle page publiée dans les 30 derniers jours.");
    expect(emptyListText(card({ referenceOnly: true }))).toBeNull();
    expect(emptyListText(card({ status: null, baselineAt: null, checkedAt: null }))).toMatch(/première vérification/);
    expect(emptyListText(card({ status: "not_found", baselineAt: null }))).toBeNull();
    expect(emptyListText(card({ newPages: [{ url: "https://rival.com/a", title: "A", firstSeenAt: "2026-12-01T00:00:00Z" }], newPagesCount: 1 }))).toBeNull();
  });
  it("liste bornée", () => {
    expect(hiddenPagesText(card({ newPagesCount: 250, newPages: new Array(200).fill({ url: "u", title: "t", firstSeenAt: "x" }) }))).toBe("50 autres nouvelles pages ne sont pas affichées.");
    expect(hiddenPagesText(card({ newPagesCount: 201, newPages: new Array(200).fill({ url: "u", title: "t", firstSeenAt: "x" }) }))).toBe("1 autre nouvelle page n'est pas affichée.");
    expect(hiddenPagesText(card())).toBeNull();
  });
  it("pages connues, jamais 0 pour une valeur inconnue", () => {
    expect(knownPagesText(null)).toBe("aucune page connue pour l'instant");
    expect(knownPagesText(1)).toBe("1 page connue");
    expect(knownPagesText(1234)).toMatch(/^1\s?234 pages connues$/);
  });
});
