import { describe, expect, it } from "vitest";
import { auditStartOffsetMinutes } from "@/lib/seo/audit/types-settings";
import {
  buildSeverityCounts,
  chooseOverviewState,
  elapsedText,
  expandGroups,
  extractPartialAudit,
  extractTruncatedPages,
  formatAuditDateTime,
  issueHref,
  nextScheduledRun,
  pickActiveRun,
  partialAuditMessage,
  pickLastRun,
  reportHref,
  responseTimeToView,
  runToApi,
  scheduleLabel,
  variation,
} from "./overview-logic";
import { fixtureRun } from "./fixtures-overview-screen";

const NOW = new Date("2026-10-21T10:00:00.000Z"); // mercredi
const SITE = "site-test-1";

describe("planification", () => {
  it("manuel : « À la demande seulement » et aucun prochain passage", () => {
    const s = { frequency: "MANUAL" as const, hour: 2, minute: 0, weekday: 1 };
    expect(scheduleLabel(s, SITE, NOW)).toBe("À la demande seulement");
    expect(nextScheduledRun(s, SITE, NOW)).toBeNull();
  });

  it("quotidien : prochain passage dans les 24 h, à l'heure choisie plus le décalage du site", () => {
    const s = { frequency: "DAILY" as const, hour: 2, minute: 0, weekday: 1 };
    const next = nextScheduledRun(s, SITE, NOW);
    expect(next).not.toBeNull();
    const ms = (next as Date).getTime() - NOW.getTime();
    expect(ms).toBeGreaterThan(0);
    expect(ms).toBeLessThanOrEqual(24 * 3_600_000);
    // Abidjan = UTC : l'heure locale est l'heure UTC.
    const minutesOfDay = (next as Date).getUTCHours() * 60 + (next as Date).getUTCMinutes();
    expect(minutesOfDay).toBe(120 + auditStartOffsetMinutes(SITE));
    const text = scheduleLabel(s, SITE, NOW);
    expect(text).toMatch(/^Tous les jours vers 0[23] h \d{2} \(heure d'Abidjan, UTC\)\. Prochain audit : jeudi 22 octobre à 0[23] h \d{2}\.$/);
  });

  it("quotidien : si l'heure du jour n'est pas passée, le prochain passage est aujourd'hui", () => {
    const s = { frequency: "DAILY" as const, hour: 23, minute: 0, weekday: 1 };
    const next = nextScheduledRun(s, SITE, NOW) as Date;
    expect(next.toISOString().slice(0, 10)).toBe("2026-10-21");
  });

  it("hebdomadaire : le jour de semaine choisi", () => {
    const s = { frequency: "WEEKLY" as const, hour: 6, minute: 30, weekday: 1 };
    const next = nextScheduledRun(s, SITE, NOW) as Date;
    expect(next.getUTCDay()).toBe(1);
    expect(next.getTime() - NOW.getTime()).toBeLessThanOrEqual(7 * 24 * 3_600_000);
    expect(scheduleLabel(s, SITE, NOW)).toMatch(/^Chaque lundi vers 0[67] h \d{2} \(heure d'Abidjan, UTC\)\. Prochain audit : lundi 26 octobre à /);
  });
});

describe("variation et compteurs", () => {
  it("variation : null sans précédent ou valeur absente, arrondie à 0,1", () => {
    expect(variation(79, null)).toBeNull();
    expect(variation(null, 70)).toBeNull();
    expect(variation(undefined, undefined)).toBeNull();
    expect(variation(79, 74)).toBe(5);
    expect(variation(70.3, 74.1)).toBe(-3.8);
    expect(variation(50, 50)).toBe(0);
  });

  it("compteurs : précédent null sans audit précédent", () => {
    const cur = { errorCount: 12, warningCount: 30, noticeCount: 55 };
    expect(buildSeverityCounts(cur, null)).toEqual({
      ERROR: { value: 12, previous: null },
      WARNING: { value: 30, previous: null },
      NOTICE: { value: 55, previous: null },
    });
    const c = buildSeverityCounts(cur, { errorCount: 16, warningCount: 28, noticeCount: 0 });
    expect(c.ERROR).toEqual({ value: 12, previous: 16 });
    expect(c.NOTICE.previous).toBe(0); // 0 est une vraie valeur, pas « absent »
  });
});

describe("choix de l'état d'écran", () => {
  it("aucun audit, ou seulement annulés : « none »", () => {
    expect(chooseOverviewState([])).toEqual({ kind: "none" });
    expect(chooseOverviewState([fixtureRun({ status: "CANCELED" })])).toEqual({ kind: "none" });
    expect(chooseOverviewState([fixtureRun({ status: "RUNNING", finishedAt: null })])).toEqual({ kind: "none" });
  });

  it("dernier audit terminé en échec sans audit réussi : « failed » avec son message", () => {
    const state = chooseOverviewState([fixtureRun({ status: "FAILED", error: "Site injoignable." })]);
    expect(state).toEqual({ kind: "failed", message: "Site injoignable." });
  });

  it("dernier audit réussi purgé : « purged »", () => {
    expect(chooseOverviewState([fixtureRun({ detailsPurged: true })]).kind).toBe("purged");
  });

  it("données : le dernier audit réussi, même si un échec plus récent existe", () => {
    const ok = fixtureRun({ id: "ok", queuedAt: "2026-10-17T02:00:00.000Z" });
    const ko = fixtureRun({ id: "ko", status: "FAILED", queuedAt: "2026-10-18T02:00:00.000Z", error: "x" });
    const state = chooseOverviewState([ko, ok]);
    expect(state.kind).toBe("data");
    if (state.kind === "data") expect(state.run.id).toBe("ok");
  });

  it("un audit réussi ancien non purgé l'emporte sur un échec plus récent, un purgé plus récent l'emporte sur un ancien", () => {
    const vieux = fixtureRun({ id: "vieux", queuedAt: "2026-09-01T02:00:00.000Z" });
    const recentPurge = fixtureRun({ id: "recent", queuedAt: "2026-10-01T02:00:00.000Z", detailsPurged: true });
    expect(chooseOverviewState([vieux, recentPurge]).kind).toBe("purged");
  });

  it("audit actif et dernier terminé", () => {
    const actif = fixtureRun({ id: "a", status: "QUEUED", queuedAt: "2026-10-20T02:00:00.000Z", startedAt: null, finishedAt: null });
    const fini = fixtureRun({ id: "f", status: "FAILED", queuedAt: "2026-10-19T02:00:00.000Z" });
    const ok = fixtureRun({ id: "o", queuedAt: "2026-10-18T02:00:00.000Z" });
    expect(pickActiveRun([ok, fini, actif])?.id).toBe("a");
    expect(pickLastRun([actif, ok, fini])?.id).toBe("f");
    expect(pickActiveRun([ok])).toBeNull();
    expect(pickLastRun([actif])).toBeNull();
  });
});

describe("temps écoulé", () => {
  const t = (s: string) => `2026-10-18T${s}.000Z`;
  it("secondes, minutes, heures", () => {
    expect(elapsedText(t("02:00:00"), t("02:00:45"))).toBe("45 s");
    expect(elapsedText(t("02:00:00"), t("02:04:12"))).toBe("4 min 12 s");
    expect(elapsedText(t("02:00:00"), t("02:05:00"))).toBe("5 min");
    expect(elapsedText(t("02:00:00"), t("03:05:00"))).toBe("1 h 05 min");
  });
  it("dates absentes, illisibles ou inversées : null", () => {
    expect(elapsedText(null, t("02:00:00"))).toBeNull();
    expect(elapsedText(t("02:00:00"), null)).toBeNull();
    expect(elapsedText("nimporte quoi", t("02:00:00"))).toBeNull();
    expect(elapsedText(t("03:00:00"), t("02:00:00"))).toBeNull();
  });
  it("date d'audit : heure d'Abidjan en français ; illisible : tiret", () => {
    expect(formatAuditDateTime("2026-10-18T02:05:12.000Z")).toBe("18 octobre 2026 à 02 h 05");
    expect(formatAuditDateTime(null)).toBe("—");
    expect(formatAuditDateTime("pas une date")).toBe("—");
  });
});

describe("sérialisation d'un audit de la file", () => {
  it("dates → texte ISO, progression recopiée", () => {
    const api = runToApi({
      id: "r1",
      status: "RUNNING",
      trigger: "MANUAL",
      queuedAt: new Date("2026-10-20T01:00:00.000Z"),
      startedAt: new Date("2026-10-20T01:00:05.000Z"),
      finishedAt: null,
      pagesDiscovered: 40,
      pagesCrawled: 10,
      errorCount: 0,
      warningCount: 0,
      noticeCount: 0,
      healthScore: null,
      error: null,
      detailsPurged: false,
      progress: { pagesDiscovered: 40, pagesCrawled: 10, maxPages: 5000, percent: 25 },
    });
    expect(api.queuedAt).toBe("2026-10-20T01:00:00.000Z");
    expect(api.startedAt).toBe("2026-10-20T01:00:05.000Z");
    expect(api.finishedAt).toBeNull();
    expect(api.progress).toEqual({ pagesDiscovered: 40, pagesCrawled: 10, maxPages: 5000, percent: 25 });
    expect(JSON.parse(JSON.stringify(api))).toEqual(api); // sérialisable tel quel
  });
});

describe("pages tronquées (JSON brut)", () => {
  it("entier, objet { count, urls }", () => {
    expect(extractTruncatedPages(JSON.stringify({ crawl: { truncatedPages: 7 } }))).toBe(7);
    expect(extractTruncatedPages(JSON.stringify({ crawl: { truncatedPages: { count: 26, urls: ["https://a.test/"] } } }))).toBe(26);
  });
  it("absent, illisible ou invalide : 0", () => {
    for (const raw of [null, undefined, "", "{", "[]", "null", "{}", '{"crawl":null}', '{"crawl":{}}']) expect(extractTruncatedPages(raw)).toBe(0);
    for (const v of [-3, 2.5, "4", null, true, [], { count: "x" }]) expect(extractTruncatedPages(JSON.stringify({ crawl: { truncatedPages: v } }))).toBe(0);
    expect(extractTruncatedPages(JSON.stringify({ crawl: { truncatedPages: 0 } }))).toBe(0);
  });
});

describe("audit partiel (JSON brut)", () => {
  const raw = (crawl: unknown) => JSON.stringify({ crawl });
  it("arrêt par budget de temps avec pages non explorées", () => {
    expect(extractPartialAudit(raw({ stoppedByTimeBudget: true, pagesNotCrawled: 1234 }))).toEqual({ stoppedByTimeBudget: true, pagesNotCrawled: 1234, crawlDelayIncompatible: null });
  });
  it("Crawl-delay incompatible seul, message borné à 500 caractères", () => {
    expect(extractPartialAudit(raw({ crawlDelayIncompatible: "  Crawl-delay trop long.  " }))).toEqual({ stoppedByTimeBudget: false, pagesNotCrawled: 0, crawlDelayIncompatible: "Crawl-delay trop long." });
    const long = extractPartialAudit(raw({ crawlDelayIncompatible: "x".repeat(900) }));
    expect(long?.crawlDelayIncompatible).toHaveLength(500);
  });
  it("rien à signaler : null", () => {
    for (const r of [null, undefined, "", "{", "[]", "null", "{}", '{"crawl":null}', '{"crawl":[]}', '{"crawl":{}}']) expect(extractPartialAudit(r)).toBeNull();
    expect(extractPartialAudit(raw({ stoppedByTimeBudget: false, pagesNotCrawled: 50 }))).toBeNull();
    expect(extractPartialAudit(raw({ crawlDelayIncompatible: "   " }))).toBeNull();
    expect(extractPartialAudit(raw({ crawlDelayIncompatible: 12 }))).toBeNull();
    expect(extractPartialAudit(raw({ stoppedByTimeBudget: "true" }))).toBeNull();
  });
  it("types inattendus : valeurs sûres", () => {
    for (const v of [-3, 2.5, Number.NaN, "7", null, true, [], {}]) {
      expect(extractPartialAudit(raw({ stoppedByTimeBudget: true, pagesNotCrawled: v }))).toEqual({ stoppedByTimeBudget: true, pagesNotCrawled: 0, crawlDelayIncompatible: null });
    }
  });
  it("texte : pluriel, singulier, sans nombre, séparateur de milliers", () => {
    const n = (s: string) => s.replace(/[\u202f\u00a0]/g, " ");
    expect(partialAuditMessage({ stoppedByTimeBudget: true, pagesNotCrawled: 12, crawlDelayIncompatible: null })).toEqual(["Audit partiel : exploration arrêtée après 3 h ; 12 pages connues n'ont pas été explorées"]);
    expect(partialAuditMessage({ stoppedByTimeBudget: true, pagesNotCrawled: 1, crawlDelayIncompatible: null })).toEqual(["Audit partiel : exploration arrêtée après 3 h ; 1 page connue n'a pas été explorée"]);
    expect(partialAuditMessage({ stoppedByTimeBudget: true, pagesNotCrawled: 0, crawlDelayIncompatible: null })).toEqual(["Audit partiel : exploration arrêtée après 3 h"]);
    expect(partialAuditMessage({ stoppedByTimeBudget: true, pagesNotCrawled: 1234, crawlDelayIncompatible: null }).map(n)).toEqual(["Audit partiel : exploration arrêtée après 3 h ; 1 234 pages connues n'ont pas été explorées"]);
  });
  it("message du Crawl-delay repris tel quel, après la phrase du budget", () => {
    expect(partialAuditMessage({ stoppedByTimeBudget: true, pagesNotCrawled: 0, crawlDelayIncompatible: "Message <exact>." })).toEqual(["Audit partiel : exploration arrêtée après 3 h", "Message <exact>."]);
    expect(partialAuditMessage({ stoppedByTimeBudget: false, pagesNotCrawled: 0, crawlDelayIncompatible: "Seul." })).toEqual(["Seul."]);
  });
});

describe("répartitions et liens", () => {
  it("expandGroups : effectifs, valeurs nulles, borne", () => {
    expect(expandGroups([{ value: 0, count: 2 }, { value: null, count: 1 }, { value: 3, count: 0 }])).toEqual([0, 0, null]);
    expect(expandGroups([{ value: 1, count: 50 }], 10)).toHaveLength(10);
    expect(expandGroups([{ value: 1, count: -4 }])).toEqual([]);
  });
  it("temps de réponse : tons par rang, total", () => {
    const v = responseTimeToView([
      { id: "a", label: "A", count: 5 },
      { id: "b", label: "B", count: 3 },
      { id: "c", label: "C", count: 0 },
      { id: "d", label: "D", count: 2 },
    ]);
    expect(v.total).toBe(10);
    expect(v.buckets.map((b) => b.tone)).toEqual(["good", "good", "warn", "bad"]);
  });
  it("liens vers les problèmes et les rapports", () => {
    expect(issueHref("s1", "title-missing")).toBe("/seo/s1/audit/problemes?controle=title-missing");
    expect(issueHref("s1", "custom:abc")).toBe("/seo/s1/audit/problemes?controle=custom%3Aabc");
    expect(reportHref("s1", "maillage")).toBe("/seo/s1/audit/rapports?rapport=maillage");
  });
});
