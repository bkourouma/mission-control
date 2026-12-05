import { describe, expect, it } from "vitest";
import {
  emptyStateMessage,
  evolution,
  formatGeneratedAt,
  formatUsd,
  isWeekKey,
  journalHref,
  normalizePublishState,
  parseReportData,
  PUBLISH_STATE_LABELS,
  reportHref,
  safeHttpUrl,
  supervisorHref,
  trafficSectionNote,
} from "./logic";
import { formatLongDate } from "@/components/seo/ui/format";
import { formatDayFr } from "@/lib/seo/period";

const full = {
  siteId: "s1",
  siteName: "Alpha",
  domain: "alpha.test",
  weekKey: "2026-W44",
  generatedAt: "2026-10-26T06:00:00.000Z",
  period: { from: "2026-09-28", to: "2026-10-25" },
  health: { score: 82.4, previous: 80, errors: 3, warnings: 12 },
  search: { clicks28d: 1200, clicksPrevious28d: 1000, impressions28d: 40000, averagePosition: 8.7 },
  ga4Sessions28d: 900,
  ga4SessionsPrevious28d: 800,
  positions: { tracked: 20, top3: 2, top10: 8, top100: 19, visibilityDelta: 1.5 },
  trackedKeywordMoves: { gains: [{ query: "<b>avocat</b>", from: 12, to: 6, delta: 6 }], losses: [{ query: "notaire", from: 3, to: 5, delta: -2 }] },
  recommendations: { PROPOSED: 4, APPROVED: 1, "EXTERNAL_MANUAL:PROPOSED": 2, NOPE: 9 },
  actionsOfTheWeek: [
    { at: "2026-10-27T10:00:00.000Z", type: "MERGED", message: "Fusionnée", prUrl: "https://github.com/o/r/pull/3" },
    { at: "2026-10-27T11:00:00.000Z", type: "TYPE_INCONNU", message: "x", prUrl: "javascript:alert(1)" },
  ],
  waitingForYou: [{ id: "r1", title: "Titre", reason: "CI_FAILING", prUrl: "https://github.com/o/r/pull/4" }],
  manualActions: [{ id: "m1", title: "Créer un compte" }],
  openAlerts: { count: 2, items: [{ title: "Chute", severity: "critical" }, { title: "Bruit", severity: "autre" }] },
  spend: { aiUsd: 1.234, dataForSeoUsd: 0.5 },
  spendDetail: { aiWeekByMode: { API: 1, SUBSCRIPTION: 0.234 }, aiMonthUsd: 4, dataForSeoWeekUsd: 0.5, dataForSeoMonthUsd: 2 },
};

describe("parseReportData", () => {
  it("relit un JSON complet", () => {
    const r = parseReportData(JSON.stringify(full));
    expect(r.siteName).toBe("Alpha");
    expect(r.period).toEqual({ from: "2026-09-28", to: "2026-10-25" });
    expect(r.health).toEqual({ score: 82.4, previous: 80, errors: 3, warnings: 12 });
    expect(r.search?.clicks).toBe(1200);
    expect(r.ga4).toEqual({ sessions: 900, previous: 800 });
    expect(r.positions?.top10).toBe(8);
    expect(r.moves?.gains[0]).toEqual({ query: "<b>avocat</b>", from: 12, to: 6, delta: 6 });
    expect(r.recommendations.map((x) => [x.status, x.count, x.manualCount])).toEqual([["PROPOSED", 4, 2], ["APPROVED", 1, 0]]);
    expect(r.actions[0]).toMatchObject({ typeLabel: "Proposition de modification (PR) fusionnée", prUrl: "https://github.com/o/r/pull/3" });
    expect(r.actions[1]).toMatchObject({ typeLabel: "Action de l'autopilote", prUrl: null });
    expect(r.waiting[0]).toMatchObject({ title: "Titre", reasonLabel: expect.stringContaining("contrôles automatiques") });
    expect(r.manual).toEqual([{ title: "Créer un compte" }]);
    expect(r.alerts?.items.map((a) => a.severityLabel)).toEqual(["Critique", "Information"]);
    expect(r.spend).toMatchObject({ aiUsd: 1.234, aiMonthUsd: 4, dataForSeoMonthUsd: 2 });
    expect(r.spend?.aiByMode.map((m) => m.label)).toEqual(["Clé API", "Abonnement (valeur au tarif API)"]);
  });

  it("ne lève jamais : JSON illisible, null, tableau, types faux", () => {
    for (const raw of ["{pas du json", null, undefined, 42, "[]", [], "null", { health: "x", search: 3, positions: [], recommendations: 5, actionsOfTheWeek: "a", waitingForYou: [1, null, {}], manualActions: {}, openAlerts: [], spend: 1 }]) {
      const r = parseReportData(raw);
      expect(r.health).toBeNull();
      expect(r.search).toBeNull();
      expect(r.positions).toBeNull();
      expect(r.recommendations).toEqual([]);
      expect(r.actions).toEqual([]);
      expect(r.waiting).toEqual([]);
      expect(r.manual).toEqual([]);
      expect(r.alerts).toBeNull();
      expect(r.spend).toBeNull();
      expect(r.ga4).toBeNull();
    }
  });

  it("un ancien JSON sans champs étendus reste lisible", () => {
    const { period, ga4Sessions28d, ga4SessionsPrevious28d, trackedKeywordMoves, openAlerts, spendDetail, ...old } = full;
    void period; void ga4Sessions28d; void ga4SessionsPrevious28d; void trackedKeywordMoves; void openAlerts; void spendDetail;
    const r = parseReportData(old);
    expect(r.period).toBeNull();
    expect(r.ga4).toBeNull();
    expect(r.moves).toBeNull();
    expect(r.alerts).toBeNull();
    expect(r.spend).toMatchObject({ aiUsd: 1.234, aiMonthUsd: null, aiByMode: [] });
    expect(r.health?.score).toBe(82.4);
  });

  it("refuse les nombres non finis et borne les listes et les textes", () => {
    const r = parseReportData({ health: { score: "82", previous: Number.NaN, errors: 1, warnings: Infinity }, manualActions: Array.from({ length: 500 }, (_, i) => ({ title: "t".repeat(1000) + i })) });
    expect(r.health).toEqual({ score: null, previous: null, errors: 1, warnings: null });
    expect(r.manual).toHaveLength(100);
    expect(r.manual[0].title.length).toBe(200);
  });

  it("applique le nettoyage injecté aux textes externes", () => {
    const r = parseReportData(full, (t) => t.replace(/avocat/g, "[masqué]"));
    expect(r.moves?.gains[0].query).toBe("<b>[masqué]</b>");
  });

  it("n'utilise pas les clés héritées d'Object comme libellés", () => {
    const r = parseReportData({ actionsOfTheWeek: [{ type: "constructor", message: "m" }], waitingForYou: [{ title: "t", reason: "toString" }], openAlerts: { items: [{ title: "a", severity: "__proto__" }] } });
    expect(r.actions[0].typeLabel).toBe("Action de l'autopilote");
    expect(r.waiting[0].reasonLabel).toBe("Validation demandée");
    expect(r.alerts?.items[0].severityLabel).toBe("Information");
  });
});

describe("libellés de versement", () => {
  it("5 états en français", () => {
    expect(PUBLISH_STATE_LABELS).toEqual({
      NONE: "Pas encore versé",
      PR_OPEN: "Proposition de modification (PR) ouverte",
      MERGED: "Versé dans le dépôt",
      FAILED: "Échec du versement",
      SKIPPED: "Pas de dépôt relié",
    });
  });
  it("valeur inconnue = Pas encore versé", () => {
    expect(normalizePublishState("MERGED")).toBe("MERGED");
    expect(normalizePublishState("???")).toBe("NONE");
    expect(normalizePublishState(null)).toBe("NONE");
  });
});

describe("formatage", () => {
  it("date de génération en UTC", () => {
    expect(formatGeneratedAt("2026-10-26T23:30:00.000Z")).toBe("26 oct. 2026 à 23:30 UTC");
    expect(formatGeneratedAt("nope")).toBe("—");
    expect(formatGeneratedAt(null)).toBe("—");
  });
  it("dollars", () => {
    expect(formatUsd(1.2)).toBe("1,20 $");
    expect(formatUsd(null)).toBe("—");
  });
  it("évolution relative", () => {
    expect(evolution(120, 100)).toBeCloseTo(0.2);
    expect(evolution(5, 0)).toBeNull();
    expect(evolution(null, 3)).toBeNull();
  });
  it("adresses sûres", () => {
    expect(safeHttpUrl("https://github.com/o/r/pull/1")).toBe("https://github.com/o/r/pull/1");
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,x")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
    expect(safeHttpUrl(12)).toBeNull();
  });
  it("semaines et liens", () => {
    expect(isWeekKey("2026-W44")).toBe(true);
    for (const bad of ["2026-W00", "2026-W54", "2026W44", "../x", "", undefined]) expect(isWeekKey(bad)).toBe(false);
    expect(reportHref("s 1")).toBe("/seo/s%201/autopilote");
    expect(reportHref("s1", "2026-W44")).toBe("/seo/s1/autopilote?semaine=2026-W44");
    expect(journalHref("s1")).toBe("/seo/autopilote?site=s1");
    expect(supervisorHref("s1")).toBe("/seo/superviseur?site=s1&etape=tout");
  });
  it("état vide selon la situation", () => {
    expect(emptyStateMessage("READY").body).toBe("Le premier état des lieux sera produit lundi.");
    expect(emptyStateMessage("ENV_DISABLED").body).toContain("désactivé");
    expect(emptyStateMessage("SITE_INACTIVE").body).toContain("n'est pas actif");
  });
});

describe("fin des données Search Console (searchDataEnd)", () => {
  const OLD_NOTE = `Période : du ${formatLongDate("2026-09-28")} au ${formatLongDate("2026-10-25")} (28 jours), comparée aux 28 jours d'avant.`;

  it("ancien rapport sans le champ : searchDataEnd null et note IDENTIQUE à avant", () => {
    const r = parseReportData(full);
    expect(r.searchDataEnd).toBeNull();
    expect(trafficSectionNote(r)).toBe(OLD_NOTE);
  });

  it("données à jour (aucun recul) : note IDENTIQUE à avant", () => {
    const r = parseReportData({ ...full, searchDataEnd: { latest: "2026-10-25", shiftedDays: 0, stale: false } });
    expect(r.searchDataEnd).toEqual({ latest: "2026-10-25", shiftedDays: 0, stale: false });
    expect(trafficSectionNote(r)).toBe(OLD_NOTE);
  });

  it("retard normal : la période reste comparée, la fin des données est dite", () => {
    const r = parseReportData({ ...full, searchDataEnd: { latest: "2026-10-25", shiftedDays: 2, stale: false } });
    expect(trafficSectionNote(r)).toBe(`${OLD_NOTE} Données Search Console jusqu'au ${formatDayFr("2026-10-25")} : Google livre ses chiffres avec quelques jours de retard, la période et sa comparaison finissent donc à ce jour.`);
  });

  it("collecte arrêtée : plus de « comparée aux 28 jours d'avant », phrase « aucune donnée plus récente »", () => {
    const r = parseReportData({ ...full, searchDataEnd: { latest: "2026-10-15", shiftedDays: 0, stale: true } });
    const note = trafficSectionNote(r) ?? "";
    expect(note).toContain("(28 jours).");
    expect(note).not.toContain("comparée aux 28 jours d'avant");
    expect(note).toContain(`Données Search Console jusqu'au ${formatDayFr("2026-10-15")} : aucune donnée plus récente n'a été importée. Les clics ne sont pas comparés aux 28 jours d'avant.`);
    expect(note).not.toContain("—");
  });

  it("valeurs illisibles ignorées (validation searchDataEndOf) ; sans période ni fin : aucune note", () => {
    for (const bad of ["2026-10-15", [1], null, { latest: "2026-02-30" }, { latest: "<script>" }, { latest: 20261015 }]) {
      const r = parseReportData({ ...full, searchDataEnd: bad });
      expect(r.searchDataEnd).toBeNull();
      expect(trafficSectionNote(r)).toBe(OLD_NOTE);
    }
    expect(trafficSectionNote({ period: null, searchDataEnd: null })).toBeUndefined();
    expect(parseReportData({ ...full, searchDataEnd: { latest: "2026-10-15", shiftedDays: -4, stale: "oui" } }).searchDataEnd).toEqual({ latest: "2026-10-15", shiftedDays: 0, stale: false });
  });
});
