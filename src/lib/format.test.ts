import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shortDate } from "./format";

// Dates construites en heure locale : le résultat ne dépend pas du fuseau de la machine.
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).toISOString();

describe("shortDate", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 8, 16, 12));
  });
  afterEach(() => vi.useRealTimers());

  it("passé : heure, « hier », jour de semaine, puis date", () => {
    expect(shortDate(at(2026, 9, 16, 9))).toBe("09:00");
    expect(shortDate(at(2026, 9, 15))).toBe("hier");
    expect(shortDate(at(2026, 9, 13))).toBe("dim.");
    expect(shortDate(at(2026, 3, 12))).toBe("12 mars");
  });

  it("à venir : date complète avec l'année, jamais le jour seul", () => {
    expect(shortDate(at(2026, 9, 17))).toBe("17 sept. 2026");
    expect(shortDate(at(2027, 3, 12))).toBe("12 mars 2027");
  });

  it("plus tard dans la journée : l'heure", () => {
    expect(shortDate(at(2026, 9, 16, 18))).toBe("18:00");
  });
});
