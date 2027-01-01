import { describe, expect, it } from "vitest";
import { buildFingerprint, localDay, type FingerprintParts } from "./tick-fingerprint";

const base: FingerprintParts = {
  lastRankWeek: "2026-10-19",
  lastRankWeekChecks: 40,
  lastRankCheckAt: new Date("2026-10-19T08:00:00Z"),
  lastAuditId: "a1",
  lastAuditFinishedAt: new Date("2026-10-18T08:00:00Z"),
  lastGscDate: "2026-10-17",
  settingsUpdatedAt: null,
  ruleCount: 2,
  rulesUpdatedAt: new Date("2026-10-10T08:00:00Z"),
  keywordsUpdatedAt: new Date("2026-10-11T08:00:00Z"),
  competitorCount: 3,
  today: "2026-10-22",
};

describe("empreinte d'un site", () => {
  it("est identique pour des agrégats identiques", () => {
    expect(buildFingerprint(base)).toBe(buildFingerprint({ ...base, lastAuditFinishedAt: new Date(base.lastAuditFinishedAt!.getTime()) }));
  });
  it.each<[string, Partial<FingerprintParts>]>([
    ["semaine de relevé", { lastRankWeek: "2026-10-26" }],
    ["avancement de la collecte de la semaine", { lastRankWeekChecks: 41 }],
    ["relevé refait sur place", { lastRankCheckAt: new Date("2026-10-20T08:00:00Z") }],
    ["confirmation :cf datée", { lastRankConfirmedAt: new Date("2026-10-20T09:00:00Z") }],
    ["statut ou confirmStatus d'un relevé", { lastRankStatusSummary: "OK:CONFIRMED:1,OK:NONE:39" }],
    ["audit", { lastAuditId: "a2" }],
    ["fin d'audit", { lastAuditFinishedAt: new Date("2026-10-19T08:00:00Z") }],
    ["jour Search Console", { lastGscDate: "2026-10-18" }],
    ["import Search Console réussi (même sans nouveau jour)", { lastGscSyncAt: new Date("2026-10-22T06:00:00Z") }],
    ["réglages", { settingsUpdatedAt: new Date("2026-10-21T08:00:00Z") }],
    ["nombre de règles", { ruleCount: 3 }],
    ["modification d'une règle", { rulesUpdatedAt: new Date("2026-10-21T08:00:00Z") }],
    ["mot-clé", { keywordsUpdatedAt: new Date("2026-10-21T08:00:00Z") }],
    ["concurrents", { competitorCount: 4 }],
    ["jour courant", { today: "2026-10-23" }],
  ])("change quand %s change", (_nom, over) => {
    expect(buildFingerprint({ ...base, ...over })).not.toBe(buildFingerprint(base));
  });
  it("localDay formate le jour local", () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
});
