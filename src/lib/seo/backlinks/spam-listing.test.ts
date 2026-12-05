import { describe, expect, it } from "vitest";
import { listDomainViews, listLinkViews, withDomainScores, withLinkScores } from "./spam-listing";
import { domainKey, emptySpamScores, linkKey } from "./spam-scores";
import type { BacklinkRow, ReferringDomainRow } from "./types";

const dom = (domain: string, rank: number | null, backlinks = 1, firstSeen: string | null = null): ReferringDomainRow => ({ domain, rank, backlinks, firstSeen, country: null });
const lnk = (from: string, over: Partial<BacklinkRow> = {}): BacklinkRow => ({ urlFrom: from, urlTo: "https://exemple.com/", domainFrom: new URL(from).hostname, anchor: null, dofollow: true, firstSeen: null, lastSeen: null, domainRank: 100, ...over });

const scores = emptySpamScores();
scores.domains.set(domainKey("a.com"), 80);
scores.domains.set(domainKey("b.com"), 30);
scores.domains.set(domainKey("c.com"), 29);
scores.links.set(linkKey("https://a.com/1", "https://exemple.com/"), 60);

describe("jointure", () => {
  it("score null quand inconnu, jamais 0", () => {
    const rows = withDomainScores([dom("a.com", 1), dom("z.com", 1)], scores);
    expect(rows.map((r) => r.spamScore)).toEqual([80, null]);
    expect(withDomainScores([dom("a.com", 1)], null)[0].spamScore).toBeNull();
    expect(withLinkScores([lnk("https://a.com/1"), lnk("https://a.com/2")], scores).map((r) => r.spamScore)).toEqual([60, null]);
  });
});

describe("domaines", () => {
  const rows = withDomainScores([dom("c.com", 500), dom("a.com", 100), dom("b.com", 300), dom("z.com", 900)], scores);
  it("filtre « à surveiller » : score >= 30 seulement, inconnus exclus", () => {
    const r = listDomainViews(rows, "rang", { surveiller: true });
    expect(r.items.map((i) => i.domain)).toEqual(["b.com", "a.com"]);
    expect(r.total).toBe(2);
  });
  it("tri par score, inconnus toujours en dernier", () => {
    expect(listDomainViews(rows, "spam", { ordre: "desc" }).items.map((i) => i.domain)).toEqual(["a.com", "b.com", "c.com", "z.com"]);
    expect(listDomainViews(rows, "spam", { ordre: "asc" }).items.map((i) => i.domain)).toEqual(["c.com", "b.com", "a.com", "z.com"]);
  });
  it("recherche et pagination", () => {
    const r = listDomainViews(rows, "domaine", { q: ".COM", taille: 2, page: 2 });
    expect(r).toMatchObject({ total: 4, page: 2, pageSize: 2 });
    expect(r.items.map((i) => i.domain)).toEqual(["c.com", "z.com"]);
  });
});

describe("liens", () => {
  const rows = withLinkScores([lnk("https://a.com/1"), lnk("https://b.com/2", { dofollow: false, anchor: "Exemple" })], scores);
  it("filtre surveiller et dofollow", () => {
    expect(listLinkViews(rows, "rang", { surveiller: true }).items.map((i) => i.urlFrom)).toEqual(["https://a.com/1"]);
    expect(listLinkViews(rows, "rang", { dofollow: "non" }).items.map((i) => i.urlFrom)).toEqual(["https://b.com/2"]);
    expect(listLinkViews(rows, "rang", { surveiller: true, dofollow: "non" }).total).toBe(0);
  });
  it("recherche sur l'ancre", () => {
    expect(listLinkViews(rows, "source", { q: "exemple" }).total).toBe(2);
    expect(listLinkViews(rows, "source", { q: "zzz" }).total).toBe(0);
  });
});

describe("score de domaine dérivé des liens", () => {
  const derived = emptySpamScores();
  derived.domains.set(domainKey("d.com"), 75); // dérivé du lien le plus noté de d.com
  const rows = withDomainScores([dom("d.com", 100), dom("e.com", 200)], derived);

  it("le filtre « à surveiller » et le tri par score suivent le score dérivé", () => {
    expect(listDomainViews(rows, "rang", { surveiller: true }).items.map((i) => i.domain)).toEqual(["d.com"]);
    expect(listDomainViews(rows, "spam", { ordre: "desc" }).items.map((i) => i.domain)).toEqual(["d.com", "e.com"]);
  });
});
