import { describe, expect, it } from "vitest";
import type { PlannedTask } from "@/lib/seo/rank-collect-logic";
import { buildRankTag, rankKeyString } from "@/lib/seo/rank-collect-logic";
import {
  DAILY_MIN_SPACING_MS,
  buildQuoteLines,
  dailyBudget,
  dailyKey,
  dailyStateMessage,
  estimateDailyQuote,
  limitEventMessage,
  planDailyCombos,
  quoteMatches,
  resolveDailyState,
} from "./logic";

const WEEK = "2026-10-19";
const NOW = new Date("2026-10-21T10:00:00Z");

function combo(k: string, device: "desktop" | "mobile" = "desktop"): PlannedTask {
  const key = { keywordId: k, device, locationCode: 2384, weekStart: WEEK };
  return { ...key, siteId: "s", query: k, languageCode: "fr", tag: buildRankTag(key) };
}

describe("estimateDailyQuote", () => {
  it("formule : mots-clés × appareils × 30 jours × 0,0066 $, arrondie", () => {
    const q = estimateDailyQuote({ keywords: 12, optionCapUsd: 10 });
    expect(q).toMatchObject({ keywords: 12, devices: 2, days: 30, tasksPerDay: 24, tasksPerMonth: 720, unitUsd: 0.0066, maxMonthlyUsd: 4.752, effectiveLimitUsd: 4.752, exceedsOptionCap: false });
    expect(estimateDailyQuote({ keywords: 10, optionCapUsd: 10 }).maxMonthlyUsd).toBe(3.96);
    expect(estimateDailyQuote({ keywords: 0, optionCapUsd: 2 })).toMatchObject({ tasksPerMonth: 0, maxMonthlyUsd: 0 });
  });

  it("plafond de l'option, devis confirmé et reste global limitent sans fausser le devis", () => {
    const q = estimateDailyQuote({ keywords: 10, optionCapUsd: 2, acceptedQuoteUsd: 1.5, globalRemainingUsd: 1, globalCapUsd: 50 });
    expect(q.maxMonthlyUsd).toBe(3.96);
    expect(q.effectiveLimitUsd).toBe(1.5);
    expect(q).toMatchObject({ exceedsOptionCap: true, exceedsAcceptedQuote: true, exceedsGlobalRemaining: true });
    expect(estimateDailyQuote({ keywords: 10, optionCapUsd: 2 }).effectiveLimitUsd).toBe(2);
    expect(estimateDailyQuote({ keywords: 1, optionCapUsd: 2, globalRemainingUsd: 5 }).exceedsGlobalRemaining).toBe(false);
  });

  it("expose les lieux distincts (jamais plus que les mots-clés) et compte les lieux dans les mots-clés", () => {
    expect(estimateDailyQuote({ keywords: 4, locations: 2, optionCapUsd: 2 }).locations).toBe(2);
    expect(estimateDailyQuote({ keywords: 2, locations: 9, optionCapUsd: 2 }).locations).toBe(2);
  });

  it("buildQuoteLines : phrase française du calcul, pluriels et mises en garde", () => {
    const lines = buildQuoteLines(estimateDailyQuote({ keywords: 12, optionCapUsd: 2, locations: 3 }));
    expect(lines[0]).toBe("12 mots-clés prioritaires × 2 appareils × 30 jours × 0,0066 $ = 4,75 $ au plus par mois.");
    expect(lines.join(" ")).toContain("plafond de l'option (2,00 $");
    expect(lines.join(" ")).toContain("3 lieux différents");
    expect(buildQuoteLines(estimateDailyQuote({ keywords: 1, optionCapUsd: 5 }))[0]).toBe("1 mot-clé prioritaire × 2 appareils × 30 jours × 0,0066 $ = 0,40 $ au plus par mois.");
  });

  it("quoteMatches : à 0,0005 $ près", () => {
    const q = estimateDailyQuote({ keywords: 12, optionCapUsd: 10 });
    expect(quoteMatches(4.752, q)).toBe(true);
    expect(quoteMatches(4.7524, q)).toBe(true);
    expect(quoteMatches(4.753, q)).toBe(false);
    expect(quoteMatches(Number.NaN, q)).toBe(false);
  });
});

describe("dailyBudget", () => {
  const base = { unitUsd: 0.006, optionCapUsd: 2, optionSpentUsd: 0, acceptedQuoteUsd: null, globalRemainingUsd: 50 };

  it("floor(min(...) / prix + epsilon), jamais négatif", () => {
    expect(dailyBudget(base)).toMatchObject({ count: 333, limitedBy: "option" });
    expect(dailyBudget({ ...base, optionCapUsd: 0.018 }).count).toBe(3); // 0,018 / 0,006 flotte juste sous 3
    expect(dailyBudget({ ...base, optionSpentUsd: 3 }).count).toBe(0);
    expect(dailyBudget({ ...base, optionSpentUsd: 1.994 }).count).toBe(1);
    expect(dailyBudget({ ...base, optionSpentUsd: 1.995 }).count).toBe(0);
  });

  it("le plus petit des trois plafonds gagne ; égalité : option, devis, global", () => {
    expect(dailyBudget({ ...base, acceptedQuoteUsd: 0.012 })).toMatchObject({ count: 2, limitedBy: "accepted_quote", acceptedRemainingUsd: 0.012 });
    expect(dailyBudget({ ...base, globalRemainingUsd: 0.03 })).toMatchObject({ count: 5, limitedBy: "global" });
    expect(dailyBudget({ ...base, optionCapUsd: 0.03, acceptedQuoteUsd: 0.03, globalRemainingUsd: 0.03 }).limitedBy).toBe("option");
    expect(dailyBudget({ ...base, acceptedQuoteUsd: 0.03, globalRemainingUsd: 0.03 }).limitedBy).toBe("accepted_quote");
  });

  it("le déjà réservé du passage réduit le reste global", () => {
    expect(dailyBudget({ ...base, globalRemainingUsd: 0.03, globalReservedUsd: 0.024 })).toMatchObject({ count: 1, limitedBy: "global", globalRemainingUsd: 0.006 });
    expect(dailyBudget({ ...base, globalRemainingUsd: 0.03, globalReservedUsd: 0.5 }).count).toBe(0);
  });

  it("le devis confirmé compte la dépense déjà faite", () => {
    expect(dailyBudget({ ...base, acceptedQuoteUsd: 0.03, optionSpentUsd: 0.024 }).count).toBe(1);
  });
});

describe("resolveDailyState et messages", () => {
  const ok = { count: 5, limitedBy: "option" as const };
  const full = { enabled: true, confirmed: true, priorityKeywords: 3, dataForSeoConfigured: true, budget: ok };
  it("ordre des états", () => {
    expect(resolveDailyState({ ...full, enabled: false })).toBe("off");
    expect(resolveDailyState({ ...full, confirmed: false })).toBe("not_confirmed");
    expect(resolveDailyState({ ...full, priorityKeywords: 0 })).toBe("no_priority_keywords");
    expect(resolveDailyState({ ...full, dataForSeoConfigured: false })).toBe("not_configured");
    expect(resolveDailyState(full)).toBe("active");
    expect(resolveDailyState({ ...full, budget: { count: 0, limitedBy: "option" } })).toBe("option_cap_reached");
    expect(resolveDailyState({ ...full, budget: { count: 0, limitedBy: "accepted_quote" } })).toBe("accepted_quote_reached");
    expect(resolveDailyState({ ...full, budget: { count: 0, limitedBy: "global" } })).toBe("global_cap_reached");
  });

  it("messages en français", () => {
    const ctx = { optionCapUsd: 2, acceptedQuoteUsd: 3.6, priorityTag: "prioritaire", maxMonthlyUsd: 3.6, globalCapUsd: 50 };
    expect(dailyStateMessage("option_cap_reached", ctx)).toBe("Plafond de l'option atteint ce mois-ci (2,00 $) : les relevés quotidiens reprennent le 1er du mois prochain.");
    expect(dailyStateMessage("global_cap_reached", ctx)).toContain("50,00 $");
    expect(limitEventMessage("option", 4, ctx)).toBe("Relevé quotidien limité : plafond de l'option (2,00 $) atteint, 4 relevé(s) non lancé(s) aujourd'hui.");
    expect(limitEventMessage("accepted_quote", 1, ctx)).toContain("devis confirmé (3,60 $)");
    expect(limitEventMessage("global", 1, ctx)).toContain("plafond mensuel DataForSEO");
  });
});

describe("planDailyCombos", () => {
  const combos = [combo("k1"), combo("k1", "mobile"), combo("k2"), combo("k2", "mobile")];
  const old = new Date(NOW.getTime() - 20 * 3_600_000); // hier 14 h
  const weekly = (entries: Array<[PlannedTask, Date]>) => new Map(entries.map(([c, d]) => [rankKeyString(c), d]));
  const all = weekly(combos.map((c) => [c, old]));
  const run = (over: Partial<Parameters<typeof planDailyCombos>[0]> = {}) =>
    planDailyCombos({ combos, now: NOW, reservedToday: new Set(), checkedAtByKey: all, pendingBaseTags: new Set(), cooldown: new Map(), ...over });

  it("tout est éligible quand les lignes de la semaine sont anciennes", () => {
    expect(run().selected).toHaveLength(4);
  });

  it("saute : déjà réservé, ligne absente, relevé aujourd'hui ou < 12 h, marqueur, refroidissement", () => {
    const r = run({
      reservedToday: new Set([dailyKey(combos[0]!)]),
      checkedAtByKey: weekly([
        [combos[1]!, new Date("2026-10-21T00:00:00Z")], // aujourd'hui (début du jour)
        [combos[2]!, new Date(NOW.getTime() - DAILY_MIN_SPACING_MS + 60_000)], // 11 h 59
        // combos[3] : ligne absente... remplacée ci-dessous
      ]),
    });
    expect(r.selected).toHaveLength(0);
    expect(r.skipped).toMatchObject({ reserved: 1, spacing: 2, noWeeklyRow: 1 });
  });

  it("une ligne relevée il y a exactement 12 h (hier) est éligible", () => {
    const hier = new Date(NOW.getTime() - DAILY_MIN_SPACING_MS); // 2026-10-20 22:00
    expect(run({ combos: [combos[0]!], checkedAtByKey: weekly([[combos[0]!, hier]]) }).selected).toHaveLength(1);
  });

  it("marqueur hebdomadaire ou `:od` en cours : saute ; refroidissement : saute jusqu'à son terme", () => {
    const r = run({ pendingBaseTags: new Set([combos[0]!.tag, combos[3]!.tag]), cooldown: new Map([[combos[1]!.tag, NOW.getTime() + 1000]]) });
    expect(r.skipped).toMatchObject({ pending: 2, cooldown: 1 });
    expect(r.selected.map((c) => c.tag)).toEqual([combos[2]!.tag]);
    expect(run({ cooldown: new Map([[combos[1]!.tag, NOW.getTime()]]) }).selected).toHaveLength(4);
  });

  it("maxTasks : les N premières, le reste est compté non lancé", () => {
    const r = run({ maxTasks: 3 });
    expect(r.selected.map((c) => c.tag)).toEqual(combos.slice(0, 3).map((c) => c.tag));
    expect(r.notLaunched).toBe(1);
    expect(run({ maxTasks: 0 }).selected).toHaveLength(0);
    expect(run({ maxTasks: 0 }).notLaunched).toBe(4);
  });
});
