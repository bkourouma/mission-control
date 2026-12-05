import { describe, expect, it } from "vitest";
import { SPAM_MEDIUM_THRESHOLD, SPAM_WATCH_THRESHOLD, cleanSpamScore, formatSpamScore, isSpamWatch, spamLevel, spamLevelLabel } from "./toxicity";

describe("seuil « à surveiller »", () => {
  it("vaut 30, inclus", () => {
    expect(SPAM_WATCH_THRESHOLD).toBe(30);
    expect(isSpamWatch(29)).toBe(false);
    expect(isSpamWatch(29.9)).toBe(false);
    expect(isSpamWatch(30)).toBe(true);
    expect(isSpamWatch(100)).toBe(true);
    expect(isSpamWatch(0)).toBe(false);
  });
  it("un score inconnu n'est jamais à surveiller", () => {
    expect(isSpamWatch(null)).toBe(false);
    expect(isSpamWatch(undefined)).toBe(false);
    expect(isSpamWatch(Number.NaN)).toBe(false);
  });
});

describe("niveaux", () => {
  it("faible, moyen, à surveiller", () => {
    expect(spamLevel(0)).toBe("low");
    expect(spamLevel(SPAM_MEDIUM_THRESHOLD - 1)).toBe("low");
    expect(spamLevel(SPAM_MEDIUM_THRESHOLD)).toBe("medium");
    expect(spamLevel(29)).toBe("medium");
    expect(spamLevel(30)).toBe("watch");
    expect(spamLevel(null)).toBeNull();
  });
  it("libellés prudents, jamais « toxique »", () => {
    expect(spamLevelLabel(5)).toBe("Faible");
    expect(spamLevelLabel(20)).toBe("Moyen");
    expect(spamLevelLabel(80)).toBe("À surveiller");
    expect(spamLevelLabel(null)).toBeNull();
    for (const s of [0, 20, 80]) expect(spamLevelLabel(s)?.toLowerCase()).not.toContain("toxi");
  });
});

describe("mise en forme", () => {
  it("entier ou tiret", () => {
    expect(formatSpamScore(42.4)).toBe("42");
    expect(formatSpamScore(42, true)).toBe("42 / 100");
    expect(formatSpamScore(null)).toBe("—");
  });
  it("cleanSpamScore refuse l'inconnu et le hors plage", () => {
    expect(cleanSpamScore(12.6)).toBe(13);
    expect(cleanSpamScore(0)).toBe(0);
    for (const v of [null, undefined, "5", -1, 101, Number.NaN]) expect(cleanSpamScore(v)).toBeNull();
  });
});
