import { describe, expect, it } from "vitest";
import { diffCounts, diffSnapshots, linkKey, type SnapshotDiffSide } from "./diff";
import type { BacklinkRow, ReferringDomainRow } from "./types";

const link = (urlFrom: string, urlTo = "https://site.com/", domainRank: number | null = null): BacklinkRow => ({
  urlFrom,
  urlTo,
  domainFrom: "src.com",
  anchor: null,
  dofollow: true,
  firstSeen: null,
  lastSeen: null,
  domainRank,
});
const dom = (domain: string, rank: number | null = null): ReferringDomainRow => ({ domain, rank, backlinks: 1, firstSeen: null, country: null });
const side = (backlinks: BacklinkRow[], domains: ReferringDomainRow[], t = { backlinks: false, referringDomains: false }): SnapshotDiffSide => ({
  backlinks,
  referringDomainRows: domains,
  truncated: t,
});

describe("linkKey", () => {
  it("retire espaces et fragment", () => {
    expect(linkKey({ urlFrom: " https://a.com/p #x", urlTo: "https://s.com/#top" })).toBe(linkKey({ urlFrom: "https://a.com/p", urlTo: "https://s.com/" }));
  });
  it("distingue les liens", () => {
    expect(linkKey({ urlFrom: "https://a.com/1", urlTo: "https://s.com/" })).not.toBe(linkKey({ urlFrom: "https://a.com/2", urlTo: "https://s.com/" }));
  });
});

describe("diffSnapshots", () => {
  it("nouveaux et perdus, triés par rang décroissant (inconnu en dernier)", () => {
    const previous = side([link("https://a.com/1"), link("https://b.com/1", undefined, 100), link("https://c.com/1", undefined, 500)], [dom("a.com"), dom("old.com", 10), dom("older.com", 300)]);
    const current = side(
      [link("https://a.com/1"), link("https://n1.com/", undefined, null), link("https://n2.com/", undefined, 800), link("https://n3.com/", undefined, 200)],
      [dom("a.com"), dom("n1.com"), dom("n2.com", 900), dom("n3.com", 100)],
    );
    const d = diffSnapshots(previous, current);
    expect(d.newLinks.map((l) => l.urlFrom)).toEqual(["https://n2.com/", "https://n3.com/", "https://n1.com/"]);
    expect(d.lostLinks.map((l) => l.urlFrom)).toEqual(["https://c.com/1", "https://b.com/1"]);
    expect(d.newDomains.map((x) => x.domain)).toEqual(["n2.com", "n3.com", "n1.com"]);
    expect(d.lostDomains.map((x) => x.domain)).toEqual(["older.com", "old.com"]);
    expect(d.approximate).toBe(false);
  });
  it("un fragment ou une casse de domaine ne crée pas de faux changement", () => {
    const d = diffSnapshots(
      side([link("https://a.com/p#x")], [dom("WWW.A.com")]),
      side([link("https://a.com/p")], [dom("a.com")]),
    );
    expect(diffCounts(d, "2026-09-01")).toMatchObject({ newLinks: 0, lostLinks: 0, newDomains: 0, lostDomains: 0 });
  });
  it("dédoublonne les entrées", () => {
    const d = diffSnapshots(side([], []), side([link("https://a.com/"), link("https://a.com/")], [dom("a.com"), dom("a.com")]));
    expect(d.newLinks).toHaveLength(1);
    expect(d.newDomains).toHaveLength(1);
  });
  it("listes vides", () => {
    const d = diffSnapshots(side([], []), side([], []));
    expect(d).toEqual({ newLinks: [], lostLinks: [], newDomains: [], lostDomains: [], approximate: false });
  });
  it("approximatif si l'un des côtés est tronqué", () => {
    const t = (backlinks: boolean, referringDomains: boolean) => ({ backlinks, referringDomains });
    expect(diffSnapshots(side([], [], t(true, false)), side([], [])).approximate).toBe(true);
    expect(diffSnapshots(side([], []), side([], [], t(false, true))).approximate).toBe(true);
    expect(diffSnapshots(side([], [], t(false, true)), side([], [], t(true, false))).approximate).toBe(true);
  });
});

describe("diffCounts", () => {
  it("compte et recopie la date", () => {
    const d = diffSnapshots(side([link("https://x.com/")], [dom("x.com")], { backlinks: true, referringDomains: false }), side([link("https://y.com/")], [dom("y.com")]));
    expect(diffCounts(d, "2026-09-01T00:00:00.000Z")).toEqual({
      newLinks: 1,
      lostLinks: 1,
      newDomains: 1,
      lostDomains: 1,
      approximate: true,
      previousDate: "2026-09-01T00:00:00.000Z",
    });
  });
});
