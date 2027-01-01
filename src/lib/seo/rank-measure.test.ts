import { describe, expect, it } from "vitest";
import { effectivePosition, FULL_DEPTH_READ, isAwaitingConfirmation, isWeakCheck, measureCheck, READABLE_CHECK } from "./rank-measure";

const NOW = new Date("2026-12-22T12:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

describe("measureCheck", () => {
  it("un rang trouvé reste « ranked », même dans une page tronquée, suspecte ou en erreur", () => {
    for (const status of ["OK", "SUSPECT", "ERREUR"]) expect(measureCheck({ position: 4, status, depthRead: 12 })).toBe("ranked");
  });
  it("une absence n'est prouvée que par un relevé OK lu en entier", () => {
    expect(measureCheck({ position: null, status: "OK", depthRead: 97 })).toBe("absent");
    expect(measureCheck({ position: null, status: "OK", depthRead: FULL_DEPTH_READ })).toBe("absent");
    expect(measureCheck({ position: null, status: "OK", depthRead: FULL_DEPTH_READ - 1 })).toBe("unknown");
    expect(measureCheck({ position: null, status: "OK", depthRead: 18 })).toBe("unknown");
    expect(measureCheck({ position: null, status: "ERREUR", depthRead: 97 })).toBe("unknown");
    expect(measureCheck({ position: null, status: "SUSPECT", depthRead: 97 })).toBe("unknown");
  });
  it("profondeur inconnue ou statut absent : comportement d'avant", () => {
    expect(measureCheck({ position: null })).toBe("absent");
    expect(measureCheck({ position: null, status: "OK", depthRead: null })).toBe("absent");
  });
});

describe("isWeakCheck / isAwaitingConfirmation", () => {
  it.each([
    ["UNCONFIRMED_CAP", 1, true, false],
    ["EXPIRED", 1, true, false],
    ["PENDING", 23.9, false, true],
    ["PENDING", 24, true, false],
    ["CONFIRMED", 48, false, false],
  ])("SUSPECT / %s vieux de %s h : faible %s, en attente %s", (confirmStatus, h, weak, waiting) => {
    const c = { status: "SUSPECT", confirmStatus: confirmStatus as string, checkedAt: ago(h as number) };
    expect(isWeakCheck(c, NOW)).toBe(weak);
    expect(isAwaitingConfirmation(c, NOW)).toBe(waiting);
  });
  it("un relevé OK ou ERREUR n'est jamais « faible »", () => {
    expect(isWeakCheck({ status: "OK", confirmStatus: "NONE", checkedAt: ago(48) }, NOW)).toBe(false);
    expect(isWeakCheck({ status: "ERREUR", confirmStatus: "EXPIRED", checkedAt: ago(48) }, NOW)).toBe(false);
  });
});

describe("effectivePosition", () => {
  it("rang lu, sinon borne basse prouvée", () => {
    expect(effectivePosition({ position: 35, depthRead: 18 })).toBe(35);
    expect(effectivePosition({ position: null, depthRead: 18 })).toBe(19);
    expect(effectivePosition({ position: null, depthRead: 79 })).toBe(80);
    expect(effectivePosition({ position: null, depthRead: 88 })).toBe(100);
    expect(effectivePosition({ position: null, depthRead: null })).toBe(100);
    expect(effectivePosition({ position: null })).toBe(100);
  });
});

it("READABLE_CHECK écarte ERREUR et rien d'autre", () => expect(READABLE_CHECK).toEqual({ status: { not: "ERREUR" } }));
