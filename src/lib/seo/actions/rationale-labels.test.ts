import { describe, expect, it, vi } from "vitest";

// Ces tests restent purs : aucune base ne doit s'ouvrir.
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { lowEngagementIdeas, lowContentScoreIdeas, missingTopicsIdeas, scoreDocuments, trackedKeywordWithoutDocumentIdeas, type WritingDocInput } from "./generators-content";
import { linkIdeaCandidates, technicalIdeaCandidates } from "./generators-audit";
import { cannibalizationGscIdeas, cannibalizationRanksIdeas, lowCtrIdeas, serpFeatureGapIdeas, strikingDistanceIdeas } from "./generators-search";
import { describeRationale, RATIONALE_LABELS } from "./rationale-labels";
import type { IdeaCandidate } from "./idea-candidate";
import type { CannibalizationView } from "@/lib/seo/rank-metrics-types";
import { emptyBrief, type ContentScores, type TopicScore } from "@/lib/seo/writing/types";

const NBSP = " ";
const SNAKE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;

function topic(id: string, covered: boolean): TopicScore {
  return { topicId: id, label: `Sujet ${id}`, score: covered ? 80 : 10, covered, termsFound: [], termsMissing: [] };
}

function allCandidates(): IdeaCandidate[] {
  const brief = emptyBrief("mot clé");
  brief.topics = [{ id: "t1", label: "Sujet", terms: ["alpha"], urls: [], pageCount: 3 }];
  const doc: WritingDocInput = { id: "d1", title: "Guide", keyword: "mot clé", sourceUrl: "/p", content: "<p>Un texte court.</p>", brief, siteDomain: "exemple.com" };
  const perTopic = [...Array.from({ length: 7 }, (_, i) => topic(`m${i}`, false)), topic("c0", true)];
  const scores = { content: { score: 41, perTopic }, topics: { sentences: [], missingTopicIds: perTopic.filter((t) => !t.covered).map((t) => t.topicId) } } as unknown as ContentScores;
  const scored = scoreDocuments([doc], () => scores);

  const view: CannibalizationView = {
    rankedKeywords: 10,
    healthPct: 50,
    cannibalized: [
      {
        keywordId: "k",
        query: "plomberie",
        volume: 400,
        position: 7,
        targetPage: null,
        urls: ["u1", "u2", "u3", "u4"].map((url, i) => ({ url, bestPosition: 5 + i, lastWeek: "2026-10-12", weeks: 2, current: i === 0 })),
        estimatedTraffic: null,
      },
    ],
  };
  const stat = { query: "plomberie", clicks: 5, impressions: 1000, ctr: 0.005, position: 8 };
  const now = new Date("2026-10-21T12:00:00Z");
  const serp = (q: string) => ({ query: q, weekStart: "2026-10-19", features: ["video" as const], ownFeatures: [] as never[], volume: 100 });

  return [
    ...technicalIdeaCandidates({ totalPages: 40, issues: [{ checkId: "title-missing", severity: "WARNING", count: 15, pageCount: 12, label: "Titres manquants" }] }),
    ...linkIdeaCandidates({
      totalPages: 100,
      orphanCount: 5,
      orphanExamples: ["u1"],
      weakPages: [{ url: "https://exemple.com/a", statusCode: 200, indexable: true, inlinks: 1, depth: 2, inSitemap: true }],
      brokenTargets: [{ url: "https://exemple.com/x", status: 404, linkCount: 2, sourceCount: 2, sourceExamples: ["https://exemple.com/a"] }],
    }),
    ...lowEngagementIdeas([
      { landingPage: "/tarifs", sessions: 500, conversions: 2 },
      { landingPage: "/", sessions: 300, conversions: 30 },
    ]),
    ...lowContentScoreIdeas(scored),
    ...missingTopicsIdeas(scored),
    ...trackedKeywordWithoutDocumentIdeas([{ query: "plomberie lyon", page: "/plomberie", tags: [], volume: 320, position: 14 }], []),
    ...strikingDistanceIdeas([stat]),
    ...lowCtrIdeas([stat]),
    ...cannibalizationGscIdeas([
      { query: "plomberie", page: "/a", clicks: 10, impressions: 300, positionSum: 2400 },
      { query: "plomberie", page: "/b", clicks: 10, impressions: 300, positionSum: 3000 },
      { query: "plomberie", page: "/c", clicks: 10, impressions: 300, positionSum: 3000 },
    ]),
    ...cannibalizationRanksIdeas(view),
    ...serpFeatureGapIdeas([serp("a"), serp("b")], now),
  ];
}

describe("clés des justifications des générateurs", () => {
  const candidates = allCandidates();

  it("couvre toutes les règles", () => {
    const rules = new Set(candidates.map((c) => c.rule));
    for (const r of ["audit-issue", "orphan-pages", "weakly-linked", "broken-internal-links", "low-engagement", "low-content-score", "missing-topics", "tracked-keyword-without-document", "striking-distance", "low-ctr", "cannibalization", "serp-feature-gap"]) {
      expect(rules.has(r), r).toBe(true);
    }
  });

  it("toutes les clés sont en snake_case sans accent", () => {
    for (const c of candidates) for (const key of Object.keys(c.rationale)) expect(key, `${c.rule} : ${key}`).toMatch(SNAKE);
  });

  it("toutes les clés ont un libellé", () => {
    for (const c of candidates) for (const key of Object.keys(c.rationale)) expect(RATIONALE_LABELS[key], `${c.rule} : ${key}`).toBeDefined();
  });

  it("les clés du dictionnaire sont aussi en snake_case", () => {
    for (const key of Object.keys(RATIONALE_LABELS)) expect(key).toMatch(SNAKE);
  });

  it("les clés en pourcentage sont toutes en 0-100 (suffixe _pct)", () => {
    for (const [key, def] of Object.entries(RATIONALE_LABELS)) if (def.unit === "percent") expect(key.endsWith("_pct"), key).toBe(true);
  });
});

describe("impact Search Console des contrôles d'audit", () => {
  it("libellés, unités et valeur inconnue", () => {
    const rows = describeRationale({ impressions_concernees: 1250, clics_concernes: 1, ...{} });
    expect(rows.map((r) => [r.label, r.value])).toEqual([["Impressions concernées", `1${NBSP}250${NBSP}impressions`], ["Clics concernés", `1${NBSP}clic`]]);
    expect(describeRationale({ impressions_concernees: null, clics_concernes: null }).map((r) => r.value)).toEqual(["—", "—"]);
  });
});

describe("describeRationale", () => {
  const one = (key: string, value: string | number | boolean | null) => describeRationale({ [key]: value })[0];

  it("garde l'ordre des clés et renvoie clé, libellé et valeur", () => {
    expect(describeRationale({ impressions: 12345, position_moyenne: 7.25 })).toEqual([
      { key: "impressions", label: "Impressions", value: `12${NBSP}345${NBSP}impressions` },
      { key: "position_moyenne", label: "Position moyenne", value: "7,25" },
    ]);
  });

  it("pourcentage en 0-100", () => {
    expect(one("ctr_pct", 12.5).value).toBe(`12,5${NBSP}%`);
    expect(one("part_pages_pct", 66.67).value).toBe(`66,67${NBSP}%`);
    expect(one("couverture_pct", 0).value).toBe(`0${NBSP}%`);
  });

  it("séparateur de milliers insécable et virgule décimale", () => {
    expect(one("volume_mensuel", 1234567.5).value).toBe(`1${NBSP}234${NBSP}567,5`);
    expect(one("volume_mensuel", 999).value).toBe("999");
  });

  it("pluriels selon l'unité", () => {
    expect(one("pages", 1).value).toBe(`1${NBSP}page`);
    expect(one("pages", 0).value).toBe(`0${NBSP}page`);
    expect(one("pages", 2).value).toBe(`2${NBSP}pages`);
    expect(one("mots_cles", 1).value).toBe(`1${NBSP}mot-clé`);
    expect(one("mots_cles", 3).value).toBe(`3${NBSP}mots-clés`);
    expect(one("clics", 1).value).toBe(`1${NBSP}clic`);
    expect(one("periode_jours", 28).value).toBe(`28${NBSP}jours`);
    expect(one("sessions", 1).value).toBe(`1${NBSP}session`);
  });

  it("note sur 100", () => {
    expect(one("note_contenu", 41).value).toBe(`41${NBSP}/${NBSP}100`);
  });

  it("null, booléen et texte brut", () => {
    expect(one("volume_cumule", null).value).toBe("—");
    expect(one("dans_sitemap", true).value).toBe("Oui");
    expect(one("contenu_tronque", false).value).toBe("Non");
    expect(one("exemples", "<b>a</b> ; b").value).toBe("<b>a</b> ; b");
    expect(one("statut_http", 404).value).toBe("404");
  });

  it("gravité d'audit en français (brute ou déjà traduite)", () => {
    expect(describeRationale({ gravite: "ERROR" })).toEqual([{ key: "gravite", label: "Gravité", value: "Erreur" }]);
    expect(describeRationale({ gravite: "WARNING" })[0].value).toBe("Avertissement");
    expect(describeRationale({ gravite: "NOTICE" })[0].value).toBe("Information");
    expect(describeRationale({ gravite: "Avertissement" })[0].value).toBe("Avertissement");
  });

  it("la gravité et le contrôle produits par le générateur d'audit sont lisibles", () => {
    const [c] = technicalIdeaCandidates({ totalPages: 10, issues: [{ checkId: "title-missing", severity: "ERROR", count: 3, pageCount: 3, label: "Titres manquants" }] });
    const rows = describeRationale(c.rationale);
    expect(rows.find((r) => r.key === "controle")?.value).toBe("Titres manquants");
    expect(rows.find((r) => r.key === "gravite")?.value).toBe("Erreur");
  });

  it("clé inconnue : libellé dérivé lisible", () => {
    expect(one("cle_inconnue", "x")).toEqual({ key: "cle_inconnue", label: "Cle inconnue", value: "x" });
    expect(one("autre_cle", 1500).value).toBe(`1${NBSP}500`);
  });

  it("pages listées au-delà de la liste prévue", () => {
    expect(one("page_9", "/x (10 %)").label).toBe("Page 9");
  });
});
