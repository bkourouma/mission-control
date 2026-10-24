import { describe, expect, it } from "vitest";
import { buildAnchorContext } from "./anchors";
import { buildSnapshotData, parseDistributions, serializeDistributions, toSnapshotSummary } from "./snapshot-codec";
import type { AnchorItem, BacklinkItem, ReferringDomainItem, SurveyData } from "./types";

const ctx = buildAnchorContext({ name: "Exemple", domain: "exemple.com" }, ["audit seo"]);

const bl = (urlFrom: string, extra: Partial<BacklinkItem> = {}): BacklinkItem => ({
  urlFrom,
  urlTo: "https://exemple.com/",
  domainFrom: "src.com",
  anchor: "Exemple",
  dofollow: true,
  itemType: "anchor",
  firstSeen: "2026-01-01",
  lastSeen: "2026-10-01",
  isNew: false,
  isLost: false,
  domainFromRank: 420,
  pageFromRank: null,
  domainFromCountry: null,
  spamScore: null,
  ...extra,
});
const rd = (domain: string, extra: Partial<ReferringDomainItem> = {}): ReferringDomainItem => ({
  domain,
  rank: 300,
  backlinks: 3,
  referringPages: null,
  firstSeen: "2026-02-01",
  lostDate: null,
  country: "FR",
  spamScore: null,
  ...extra,
});
const anchor = (a: string, n: number | null): AnchorItem => ({ anchor: a, backlinks: n, referringDomains: 2, firstSeen: null, rank: null, spamScore: null });

function survey(extra: Partial<SurveyData> = {}): SurveyData {
  return {
    domain: "exemple.com",
    collectedAt: "2026-10-24T09:00:00.000Z",
    summary: {
      target: "exemple.com",
      rank: 456,
      backlinks: 120,
      referringDomains: 30,
      referringMainDomains: 28,
      referringPages: 90,
      referringIps: 20,
      nofollowBacklinks: 20,
      dofollowBacklinks: 100,
      brokenBacklinks: 4,
      spamScore: 7,
      firstSeen: null,
      countries: { FR: 5, CI: 40, SN: 5 },
      tlds: { com: 10, net: 30 },
      linkTypes: { anchor: 100, image: 20 },
    },
    referringDomains: { total: 3, items: [rd("a.com"), rd("lost.com", { lostDate: "2026-09-01" }), rd("b.com", { backlinks: null })] },
    backlinks: { total: 3, items: [bl("https://a.com/1"), bl("https://a.com/2", { isLost: true }), bl("https://b.com/1", { anchor: null, domainFromRank: null })] },
    anchors: { total: 2, items: [anchor("Exemple", 60), anchor("audit seo", 40)] },
    history: null,
    costUsd: 0.1234,
    cachedCalls: [],
    ...extra,
  };
}

describe("buildSnapshotData", () => {
  it("copie les indicateurs du résumé", () => {
    const s = buildSnapshotData(survey(), ctx);
    expect(s).toMatchObject({ date: "2026-10-24T09:00:00.000Z", totalBacklinks: 120, referringDomains: 30, dofollow: 100, nofollow: 20, rank: 456, costUsd: 0.1234 });
  });
  it("répartitions", () => {
    const d = buildSnapshotData(survey(), ctx).distributions;
    expect(d.v).toBe(1);
    expect(d.anchors.map((a) => a.percent)).toEqual([60, 0, 0, 40, 0]);
    expect(d.topAnchors.map((a) => a.anchor)).toEqual(["Exemple", "audit seo"]);
    expect(d.countries).toEqual([{ code: "CI", count: 40 }, { code: "FR", count: 5 }, { code: "SN", count: 5 }]);
    expect(d.tlds).toEqual([{ tld: "net", count: 30 }, { tld: "com", count: 10 }]);
    expect(d.linkTypes[0]).toEqual({ type: "anchor", count: 100 });
    expect(d.history).toEqual([]);
    expect(d).toMatchObject({ spamScore: 7, brokenBacklinks: 4, referringPages: 90 });
  });
  it("lignes : liens perdus et domaines perdus écartés, rang du domaine source conservé", () => {
    const s = buildSnapshotData(survey(), ctx);
    expect(s.backlinks.map((b) => b.urlFrom)).toEqual(["https://a.com/1", "https://b.com/1"]);
    expect(s.backlinks[0]).toMatchObject({ domainRank: 420, anchor: "Exemple", dofollow: true });
    expect(s.backlinks[1]).toMatchObject({ domainRank: null, anchor: null });
    expect(s.referringDomainRows.map((r) => r.domain)).toEqual(["a.com", "b.com"]);
    expect(s.referringDomainRows[1].backlinks).toBe(0);
  });
  it("troncature détectée sur les totaux avant filtrage", () => {
    expect(buildSnapshotData(survey(), ctx).distributions.truncated).toEqual({ backlinks: false, referringDomains: false });
    const s = buildSnapshotData(survey({ backlinks: { total: 5000, items: [bl("https://a.com/1")] } }), ctx);
    expect(s.distributions.truncated).toEqual({ backlinks: true, referringDomains: false });
    const t = buildSnapshotData(survey({ referringDomains: { total: 900, items: [rd("a.com")] } }), ctx);
    expect(t.distributions.truncated).toEqual({ backlinks: false, referringDomains: true });
  });
  it("historique recopié", () => {
    const h = [{ date: "2026-09-01", rank: 100, backlinks: 1, referringDomains: 1, newBacklinks: null, lostBacklinks: null, newReferringDomains: null, lostReferringDomains: null }];
    expect(buildSnapshotData(survey({ history: h }), ctx).distributions.history).toEqual(h);
  });
  it("relevé vide", () => {
    const s = buildSnapshotData(
      survey({ referringDomains: { total: 0, items: [] }, backlinks: { total: 0, items: [] }, anchors: { total: 0, items: [] } }),
      ctx,
    );
    expect(s.backlinks).toEqual([]);
    expect(s.distributions.anchors.every((a) => a.percent === 0)).toBe(true);
    expect(s.distributions.truncated).toEqual({ backlinks: false, referringDomains: false });
  });
});

describe("toSnapshotSummary", () => {
  it("calcule l'autorité", () => {
    const data = buildSnapshotData(survey(), ctx);
    expect(toSnapshotSummary("abc", data)).toEqual({
      id: "abc",
      date: data.date,
      totalBacklinks: 120,
      referringDomains: 30,
      dofollow: 100,
      nofollow: 20,
      rank: 456,
      authority: 46,
      costUsd: 0.1234,
    });
    expect(toSnapshotSummary("x", { ...data, rank: null }).authority).toBeNull();
  });
});

describe("parseDistributions", () => {
  it("aller-retour", () => {
    const d = buildSnapshotData(survey(), ctx).distributions;
    expect(parseDistributions(serializeDistributions(d))).toEqual(d);
    expect(parseDistributions(JSON.parse(serializeDistributions(d)))).toEqual(d);
  });
  it("illisible => null", () => {
    for (const raw of [null, undefined, 42, "pas du json", "[]", "null", "{}", { v: 2 }, { v: "1" }, []]) {
      expect(parseDistributions(raw)).toBeNull();
    }
  });
  it("tolérant : champs manquants ou mal formés", () => {
    const d = parseDistributions({
      v: 1,
      anchors: [{ category: "brand", backlinks: 3, percent: 100 }, { category: "inconnue", backlinks: 1, percent: 1 }, "x", { category: "other", backlinks: "2", percent: 0 }],
      topAnchors: [{ anchor: "a", category: "brand", backlinks: 3 }, { anchor: 5 }],
      countries: [{ code: "FR", count: 1 }, { code: "XX" }],
      history: [{ date: "2026-09-01", rank: "x", backlinks: 4 }, { rank: 1 }],
      truncated: { backlinks: true },
      spamScore: "7",
    });
    expect(d).not.toBeNull();
    expect(d?.anchors).toEqual([{ category: "brand", backlinks: 3, percent: 100 }]);
    expect(d?.topAnchors).toEqual([{ anchor: "a", category: "brand", backlinks: 3, referringDomains: null }]);
    expect(d?.countries).toEqual([{ code: "FR", count: 1 }]);
    expect(d?.tlds).toEqual([]);
    expect(d?.history).toHaveLength(1);
    expect(d?.history[0]).toMatchObject({ date: "2026-09-01", rank: null, backlinks: 4 });
    expect(d?.truncated).toEqual({ backlinks: true, referringDomains: false });
    expect(d?.spamScore).toBeNull();
  });
});
