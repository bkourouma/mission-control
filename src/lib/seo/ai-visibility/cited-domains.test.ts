import { describe, expect, it } from "vitest";
import { aggregateCitedDomains, hostsOfSources, MAX_CITED_DOMAINS } from "./cited-domains";

const src = (...hosts: string[]) => JSON.stringify(hosts.map((host, i) => ({ url: `https://${host}/p`, host, title: null, rank: i + 1 })));

describe("hostsOfSources", () => {
  it("lit les hôtes, une fois chacun", () => {
    expect(hostsOfSources(src("a.com", "b.com", "a.com"))).toEqual(["a.com", "b.com"]);
  });
  it("JSON illisible, vide ou de mauvaise forme : aucune source, sans exception", () => {
    expect(hostsOfSources("{pas du json")).toEqual([]);
    expect(hostsOfSources("")).toEqual([]);
    expect(hostsOfSources(null)).toEqual([]);
    expect(hostsOfSources('{"a":1}')).toEqual([]);
    expect(hostsOfSources('[1, null, "x", {"host": 5}, {"host": "ok.com"}]')).toEqual(["ok.com"]);
  });
});

describe("aggregateCitedDomains", () => {
  const input = {
    answers: [["wikipedia.org", "exemple.ci", "www.rival.com"], ["wikipedia.org", "blog.exemple.ci"], ["wikipedia.org", "wikipedia.org", "autre.net"], []],
    siteDomain: "exemple.ci",
    competitorDomains: ["rival.com", "Rival.com", "exemple.ci"],
    runs: 2,
  };

  it("compte les réponses (une fois par réponse), trie, calcule la part sur toutes les réponses OK", () => {
    const r = aggregateCitedDomains(input);
    expect(r.totalAnswers).toBe(4);
    expect(r.runs).toBe(2);
    expect(r.rows[0]).toEqual({ domain: "wikipedia.org", answers: 3, sharePercent: 75, isSite: false, isCompetitor: false });
    expect(r.rows.map((x) => x.domain)).toEqual(["wikipedia.org", "exemple.ci", "autre.net", "rival.com"]);
  });

  it("un sous-domaine du site compte pour le site (une seule fois par réponse) ; le concurrent est marqué", () => {
    const r = aggregateCitedDomains(input);
    expect(r.rows.find((x) => x.domain === "exemple.ci")).toMatchObject({ answers: 2, isSite: true, isCompetitor: false });
    expect(r.rows.find((x) => x.domain === "rival.com")).toMatchObject({ answers: 1, isSite: false, isCompetitor: true });
  });

  it("top 20 par défaut", () => {
    const answers = [Array.from({ length: 40 }, (_, i) => `site${i}.com`)];
    expect(aggregateCitedDomains({ answers, siteDomain: "x.com", competitorDomains: [], runs: 1 }).rows).toHaveLength(MAX_CITED_DOMAINS);
  });

  it("aucune réponse : liste vide, pas de part", () => {
    expect(aggregateCitedDomains({ answers: [], siteDomain: "x.com", competitorDomains: [], runs: 0 })).toEqual({ rows: [], totalAnswers: 0, runs: 0 });
  });

  it("des réponses sans source : liste vide mais dénominateur conservé", () => {
    expect(aggregateCitedDomains({ answers: [[], []], siteDomain: "x.com", competitorDomains: [], runs: 1 })).toEqual({ rows: [], totalAnswers: 2, runs: 1 });
  });
});
