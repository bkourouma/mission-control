import { describe, expect, it, vi } from "vitest";

// Les tests unitaires n'ouvrent jamais de base : le module de base de données est remplacé.
vi.mock("@/lib/db", () => ({ prisma: {} }));
import {
  CONTENT_SCORE_THRESHOLD,
  WRITING_MAX_CONTENT_CHARS,
  WRITING_MAX_DOCUMENTS,
  filterGa4PagesByScope,
  lowContentScoreIdeas,
  lowEngagementIdeas,
  missingTopicsIdeas,
  scoreDocuments,
  trackedKeywordWithoutDocumentIdeas,
  type Ga4PageTotal,
  type TrackedKeywordInput,
  type WritingDocInput,
} from "@/lib/seo/actions/generators-content";
import { MAX_CANDIDATES_PER_RULE } from "@/lib/seo/actions/idea-candidate";
import { pageScopeRule } from "@/lib/seo/scope-filter";
import { parseIdeaRationale } from "@/lib/seo/actions/types";
import { emptyBrief, type ContentBrief, type ContentScores, type TopicScore } from "@/lib/seo/writing/types";

const rationaleOf = (c: { rationale: unknown }) => parseIdeaRationale(JSON.stringify(c.rationale));

// ── GA4 ─────────────────────────────────────────────────────

describe("lowEngagementIdeas", () => {
  it("signale une page à fort trafic dont le taux est sous la moitié de celui du site", () => {
    const pages: Ga4PageTotal[] = [
      { landingPage: "/tarifs", sessions: 500, conversions: 2 }, // 0,4 %
      { landingPage: "/", sessions: 300, conversions: 30 }, // 10 %
      ...Array.from({ length: 8 }, (_, i) => ({ landingPage: `/a${i}`, sessions: 20, conversions: 0 })),
    ];
    const ideas = lowEngagementIdeas(pages);
    expect(ideas).toHaveLength(1);
    const [c] = ideas;
    expect(c).toMatchObject({ type: "ux", source: "ga4", rule: "low-engagement", subject: "/tarifs", page: "/tarifs", keyword: null, priority: "high" });
    expect(c.title).toContain("/tarifs");
    const r = rationaleOf(c);
    expect(r).toMatchObject({ sessions: 500, conversions: 2, taux_conversion_page_pct: 0.4, taux_conversion_site_pct: 3.33, part_sessions_site_pct: 52.08 });
  });

  it("aucune conversion sur le site : aucune idée", () => {
    expect(lowEngagementIdeas([{ landingPage: "/a", sessions: 900, conversions: 0 }, { landingPage: "/b", sessions: 100, conversions: 0 }])).toEqual([]);
  });

  it("sans donnée GA4 : aucune idée", () => {
    expect(lowEngagementIdeas([])).toEqual([]);
  });

  it("seuil de sessions : 100 passe, 99 non", () => {
    const mk = (s: number): Ga4PageTotal[] => [
      { landingPage: "/cible", sessions: s, conversions: 0 },
      { landingPage: "/autre", sessions: 1, conversions: 50 },
    ];
    expect(lowEngagementIdeas(mk(100)).map((c) => c.subject)).toEqual(["/cible"]);
    expect(lowEngagementIdeas(mk(99))).toEqual([]);
  });

  it("seuil du taux : exactement la moitié du taux du site n'est pas signalé", () => {
    // Site : 1000 sessions, 40 conversions = 4 %. Page A : 500 sessions, 10 conversions = 2 % (= moitié) ; autre page : 500 sessions, 30.
    const pages: Ga4PageTotal[] = [
      { landingPage: "/egal", sessions: 500, conversions: 10 },
      { landingPage: "/reste", sessions: 500, conversions: 30 },
    ];
    expect(lowEngagementIdeas(pages)).toEqual([]);
    expect(lowEngagementIdeas([{ ...pages[0], conversions: 9 }, pages[1]]).map((c) => c.subject)).toEqual(["/egal"]);
  });

  it("seules les 20 % de pages les plus visitées comptent (au moins une page)", () => {
    // 10 pages => 2 pages dans le top 20 %. /p3 est 3e par sessions : écartée même sans conversion.
    const pages: Ga4PageTotal[] = [
      { landingPage: "/gros", sessions: 1000, conversions: 100 },
      { landingPage: "/moyen", sessions: 800, conversions: 0 },
      { landingPage: "/p3", sessions: 700, conversions: 0 },
      ...Array.from({ length: 7 }, (_, i) => ({ landingPage: `/x${i}`, sessions: 10, conversions: 0 })),
    ];
    expect(lowEngagementIdeas(pages).map((c) => c.subject)).toEqual(["/moyen"]);
    // Une seule page connue : elle est dans le top ; son taux égale celui du site => pas d'idée.
    expect(lowEngagementIdeas([{ landingPage: "/seule", sessions: 500, conversions: 5 }])).toEqual([]);
  });

  it("priorités selon la part des sessions du site : 10 % haute, 4 % moyenne, sinon basse", () => {
    // Total 2000 sessions : la page testée, une page très convertie (le complément), 20 petites pages sans conversion (800).
    const run = (sessions: number) => {
      const fillers = Array.from({ length: 20 }, (_, i) => ({ landingPage: `/f${i}`, sessions: 40, conversions: 0 }));
      const pages: Ga4PageTotal[] = [{ landingPage: "/cible", sessions, conversions: 0 }, { landingPage: "/conv", sessions: 1200 - sessions, conversions: 50 }, ...fillers];
      return lowEngagementIdeas(pages).find((c) => c.subject === "/cible");
    };
    expect(run(200)?.priority).toBe("high"); // 200/2000 = 10 %
    expect(run(199)?.priority).toBe("medium");
    expect(run(80)).toBeUndefined(); // sous 100 sessions
    // Basse : part < 4 % avec au moins 100 sessions, soit un site d'au moins 2500 sessions.
    const big: Ga4PageTotal[] = [
      { landingPage: "/a-cible", sessions: 100, conversions: 0 },
      ...Array.from({ length: 29 }, (_, i) => ({ landingPage: `/c${i}`, sessions: 100, conversions: 10 })),
    ];
    expect(lowEngagementIdeas(big)[0]?.priority).toBe("low");
  });

  it("garde le chemin GA4 tel quel", () => {
    const [c] = lowEngagementIdeas([{ landingPage: "/Tarifs?x=1", sessions: 300, conversions: 0 }, { landingPage: "/ok", sessions: 10, conversions: 10 }]);
    expect(c.subject).toBe("/Tarifs?x=1");
    expect(c.page).toBe("/Tarifs?x=1");
  });

  it("lignes invalides ignorées", () => {
    const ideas = lowEngagementIdeas([
      { landingPage: "/lente", sessions: 300, conversions: 0 },
      { landingPage: "/ok", sessions: 10, conversions: 10 },
      { landingPage: "", sessions: 500, conversions: 0 },
      { landingPage: "/nan", sessions: Number.NaN, conversions: 0 },
    ]);
    expect(ideas.map((c) => c.subject)).toEqual(["/lente"]);
  });
});

// ── Rédaction ───────────────────────────────────────────────

function brief(keyword = "mot clé", withTopics = true): ContentBrief {
  const b = emptyBrief(keyword);
  if (withTopics) b.topics = [{ id: "t1", label: "Sujet", terms: ["alpha"], urls: [], pageCount: 3 }];
  return b;
}

function doc(over: Partial<WritingDocInput> = {}): WritingDocInput {
  return {
    id: "d1",
    title: "Guide complet",
    keyword: "mot clé",
    sourceUrl: null,
    content: "<h1>Guide</h1><p>Un texte de quelques mots pour le test.</p>",
    brief: brief(),
    siteDomain: "exemple.com",
    ...over,
  };
}

function topic(id: string, covered: boolean): TopicScore {
  return { topicId: id, label: `Sujet ${id}`, score: covered ? 80 : 10, covered, termsFound: [], termsMissing: [] };
}

function scores(note: number, perTopic: TopicScore[] = []): ContentScores {
  return {
    content: { score: note, perTopic },
    topics: { sentences: [], missingTopicIds: perTopic.filter((t) => !t.covered).map((t) => t.topicId) },
  } as unknown as ContentScores;
}

const scorerReturning = (s: ContentScores) => () => s;

describe("scoreDocuments", () => {
  it("note chaque document avec le calcul fourni", () => {
    const calls: unknown[] = [];
    const scored = scoreDocuments([doc()], (input) => {
      calls.push(input);
      return scores(42);
    });
    expect(scored).toHaveLength(1);
    expect(scored[0].wordCount).toBeGreaterThan(0);
    expect(calls[0]).toMatchObject({ keyword: "mot clé", title: "Guide complet", siteDomain: "exemple.com" });
  });

  it("ignore contenu vide, brief vide, document sans mot-clé ni page, et le document dont le calcul échoue", () => {
    const docs = [
      doc({ id: "vide", content: "<p> </p>" }),
      doc({ id: "briefvide", brief: brief("x", false) }),
      doc({ id: "sans", keyword: " ", sourceUrl: null }),
      doc({ id: "plante", content: "<p>texte qui fait planter</p>" }),
      doc({ id: "bon" }),
    ];
    const scored = scoreDocuments(docs, (input) => {
      if (input.html.includes("planter")) throw new Error("boom");
      return scores(10);
    });
    expect(scored.map((s) => s.doc.id)).toEqual(["bon"]);
  });

  it("un document sans mot-clé mais lié à une page est conservé", () => {
    expect(scoreDocuments([doc({ keyword: "", sourceUrl: "/p" })], scorerReturning(scores(10)))).toHaveLength(1);
  });

  it("tronque le contenu avant le calcul et n'examine que 50 documents", () => {
    let seen = 0;
    let maxLen = 0;
    const big = "<p>" + "mot ".repeat(WRITING_MAX_CONTENT_CHARS) + "</p>";
    const docs = Array.from({ length: WRITING_MAX_DOCUMENTS + 5 }, (_, i) => doc({ id: `d${i}`, content: big }));
    const scored = scoreDocuments(docs, (input) => {
      seen++;
      maxLen = Math.max(maxLen, input.html.length);
      return scores(10);
    });
    expect(maxLen).toBe(WRITING_MAX_CONTENT_CHARS);
    expect(seen).toBe(WRITING_MAX_DOCUMENTS);
    expect(scored[0].truncated).toBe(true);
  });

  it("sans calcul disponible : liste vide", () => {
    expect(scoreDocuments([doc()], null)).toEqual([]);
  });

  it("calcul réel local : un texte court face à un brief riche reste sous le seuil", () => {
    const b = brief();
    b.topics = [
      { id: "a", label: "Prix", terms: ["tarif", "prix"], urls: [], pageCount: 5 },
      { id: "b", label: "Délais", terms: ["délai", "livraison"], urls: [], pageCount: 5 },
    ];
    const scored = scoreDocuments([doc({ brief: b })]);
    expect(scored).toHaveLength(1);
    expect(scored[0].scores.content.score).toBeLessThan(CONTENT_SCORE_THRESHOLD);
  });
});

describe("lowContentScoreIdeas", () => {
  const run = (note: number, d: Partial<WritingDocInput> = {}) =>
    lowContentScoreIdeas(scoreDocuments([doc(d)], scorerReturning(scores(note))));

  it("seuil exact : 60 n'est pas signalé, 59 oui", () => {
    expect(run(60)).toEqual([]);
    expect(run(59)).toHaveLength(1);
  });

  it("priorités : < 30 haute, < 45 moyenne, sinon basse (bornes exactes)", () => {
    expect(run(29)[0].priority).toBe("high");
    expect(run(30)[0].priority).toBe("medium");
    expect(run(44)[0].priority).toBe("medium");
    expect(run(45)[0].priority).toBe("low");
  });

  it("champs et titre", () => {
    const [c] = run(41, { id: "doc-9", sourceUrl: "/guide", title: "Mon guide" });
    expect(c).toMatchObject({ type: "content", source: "writing", rule: "low-content-score", subject: "doc-9", page: "/guide", keyword: "mot clé" });
    expect(c.title).toBe("Enrichir le document « Mon guide » (note de contenu 41/100)");
    expect(rationaleOf(c)).toMatchObject({ note_contenu: 41, seuil_note: 60, mot_cle: "mot clé", contenu_tronque: false });
    expect(rationaleOf(c).nombre_mots).toBeGreaterThan(0);
  });

  it("titre vide : le mot-clé en tient lieu", () => {
    expect(run(10, { title: "  " })[0].title).toContain("« mot clé »");
  });

  it("plafond de 25 candidates", () => {
    const docs = Array.from({ length: 40 }, (_, i) => doc({ id: `d${i}` }));
    const many = lowContentScoreIdeas(scoreDocuments(docs, scorerReturning(scores(10))));
    expect(many).toHaveLength(MAX_CANDIDATES_PER_RULE);
  });

  it("les notes les plus faibles passent d'abord au sein d'une priorité", () => {
    const notes: Record<string, number> = { a: 55, b: 50, c: 52 };
    const docs = Object.keys(notes).map((id) => doc({ id, content: `<p>texte ${id}</p>` }));
    const out = lowContentScoreIdeas(scoreDocuments(docs, (input) => scores(notes[input.html.slice(9, 10)])));
    expect(out.map((c) => c.subject)).toEqual(["b", "c", "a"]);
  });
});

describe("missingTopicsIdeas", () => {
  const topics = (missing: number, covered = 2): TopicScore[] => [
    ...Array.from({ length: missing }, (_, i) => topic(`m${i}`, false)),
    ...Array.from({ length: covered }, (_, i) => topic(`c${i}`, true)),
  ];
  const run = (missing: number, covered = 2) => missingTopicsIdeas(scoreDocuments([doc({ id: "d1", sourceUrl: "/p" })], scorerReturning(scores(70, topics(missing, covered)))));

  it("moins de 3 sujets manquants : rien ; 3 : priorité basse ; 6 : moyenne", () => {
    expect(run(2)).toEqual([]);
    expect(run(3)[0].priority).toBe("low");
    expect(run(5)[0].priority).toBe("low");
    expect(run(6)[0].priority).toBe("medium");
  });

  it("justification : nombre, 5 sujets au plus, couverture", () => {
    const [c] = run(7, 3);
    expect(c).toMatchObject({ type: "semantic", source: "writing", rule: "missing-topics", subject: "d1", page: "/p", keyword: "mot clé" });
    const r = rationaleOf(c);
    expect(r.sujets_manquants).toBe(7);
    expect(String(r.sujets).split(", ")).toHaveLength(5);
    expect(r.couverture_pct).toBe(30);
    expect(c.title).toContain("7 sujets manquants");
  });

  it("sans sujet dans le détail : aucune idée, pas d'exception", () => {
    expect(missingTopicsIdeas(scoreDocuments([doc()], scorerReturning(scores(70, []))))).toEqual([]);
  });

  it("plafond de 25", () => {
    const docs = Array.from({ length: 40 }, (_, i) => doc({ id: `d${i}` }));
    expect(missingTopicsIdeas(scoreDocuments(docs, scorerReturning(scores(70, topics(4)))))).toHaveLength(MAX_CANDIDATES_PER_RULE);
  });
});

describe("trackedKeywordWithoutDocumentIdeas", () => {
  const kw = (over: Partial<TrackedKeywordInput> = {}): TrackedKeywordInput => ({ query: "plomberie lyon", page: "/plomberie", tags: [], volume: null, position: null, ...over });

  it("ne propose pas un mot-clé qui a déjà un document, quelle que soit la casse ou les espaces", () => {
    expect(trackedKeywordWithoutDocumentIdeas([kw()], ["  Plomberie   LYON "])).toEqual([]);
    expect(trackedKeywordWithoutDocumentIdeas([kw()], ["autre"])).toHaveLength(1);
  });

  it("champs, titre et justification", () => {
    const [c] = trackedKeywordWithoutDocumentIdeas([kw({ volume: 320, position: 14 })], []);
    expect(c).toMatchObject({ type: "content", source: "writing", rule: "tracked-keyword-without-document", subject: "plomberie lyon", keyword: "plomberie lyon", page: "/plomberie" });
    expect(c.title).toBe("Optimiser la page /plomberie pour « plomberie lyon »");
    expect(rationaleOf(c)).toEqual({ mot_cle: "plomberie lyon", page_cible: "/plomberie", volume_mensuel: 320, position_actuelle: 14 });
  });

  it("avec page cible : titre « Optimiser », sans page cible : titre « Créer un contenu » ; règle et sujet identiques", () => {
    const [withPage] = trackedKeywordWithoutDocumentIdeas([kw({ page: "https://exemple.com/plomberie" })], []);
    const [noPage] = trackedKeywordWithoutDocumentIdeas([kw({ page: null })], []);
    expect(withPage.title).toBe("Optimiser la page https://exemple.com/plomberie pour « plomberie lyon »");
    expect(noPage.title).toBe("Créer un contenu pour « plomberie lyon »");
    expect([withPage.rule, withPage.subject]).toEqual([noPage.rule, noPage.subject]);
  });

  it("page cible vide : « à créer », page nulle", () => {
    const [c] = trackedKeywordWithoutDocumentIdeas([kw({ page: "  " })], []);
    expect(c.page).toBeNull();
    expect(c.title).toBe("Créer un contenu pour « plomberie lyon »");
    expect(rationaleOf(c).page_cible).toBe("à créer");
    expect(c.priority).toBe("medium");
  });

  it("priorités : volume 1000 ou étiquette (casse libre) haute ; 200 moyenne ; sinon basse", () => {
    const p = (o: Partial<TrackedKeywordInput>) => trackedKeywordWithoutDocumentIdeas([kw(o)], [])[0].priority;
    expect(p({ volume: 1000 })).toBe("high");
    expect(p({ volume: 999 })).toBe("medium");
    expect(p({ volume: 200 })).toBe("medium");
    expect(p({ volume: 199 })).toBe("low");
    expect(p({ volume: null })).toBe("low");
    expect(p({ tags: ["Prioritaire"] })).toBe("high");
    expect(p({ tags: ["autre"] })).toBe("low");
  });

  it("étiquette prioritaire du site : remplace le défaut, casse et espaces ignorés", () => {
    const p = (tags: string[], tag?: string) => trackedKeywordWithoutDocumentIdeas([kw({ tags })], [], tag)[0].priority;
    expect(p(["  Cible  "], " cible ")).toBe("high");
    expect(p(["prioritaire"], "cible")).toBe("low");
    expect(p(["Prioritaire"])).toBe("high");
    expect(p(["prioritaire"], "   ")).toBe("high"); // étiquette vide : défaut
  });

  it("doublons de mot-clé fusionnés, plafond de 25, plus gros volumes d'abord", () => {
    const many = Array.from({ length: 40 }, (_, i) => kw({ query: `mot ${i}`, volume: i, page: "/p" }));
    const out = trackedKeywordWithoutDocumentIdeas([...many, kw({ query: "MOT 3", volume: 3, page: "/p" })], []);
    expect(out).toHaveLength(MAX_CANDIDATES_PER_RULE);
    expect(out[0].subject).toBe("mot 39");
    expect(new Set(out.map((c) => c.subject)).size).toBe(out.length);
  });
});

describe("filterGa4PagesByScope", () => {
  const pages: Ga4PageTotal[] = [
    { landingPage: "/blog", sessions: 10, conversions: 1 },
    { landingPage: "/blog/article?x=1", sessions: 20, conversions: 2 },
    { landingPage: "/blogger", sessions: 30, conversions: 3 },
    { landingPage: "/boutique", sessions: 40, conversions: 4 },
  ];

  it("sans restriction : toutes les pages", () => {
    expect(filterGa4PagesByScope(pages, null)).toEqual(pages);
  });

  it("sous-dossier : seules les pages du dossier, sans piège de préfixe", () => {
    const rule = pageScopeRule("SUBFOLDER", "exemple.com/blog");
    expect(filterGa4PagesByScope(pages, rule).map((p) => p.landingPage)).toEqual(["/blog", "/blog/article?x=1"]);
  });

  it("les totaux du site se calculent sur la portée : une page hors portée ne fausse plus le taux", () => {
    const rule = pageScopeRule("SUBFOLDER", "exemple.com/blog");
    const all = [
      { landingPage: "/blog/a", sessions: 500, conversions: 0 },
      { landingPage: "/blog/b", sessions: 100, conversions: 10 },
      { landingPage: "/boutique", sessions: 5000, conversions: 1000 },
    ];
    expect(lowEngagementIdeas(all).map((i) => i.subject)).toEqual([]);
    expect(lowEngagementIdeas(filterGa4PagesByScope(all, rule)).map((i) => i.subject)).toEqual(["/blog/a"]);
  });
});

describe("trackedKeywordWithoutDocumentIdeas : marque et page existante (lot 6)", () => {
  const site = { name: "École Digitale", domain: "ecoledigitale.net" };
  const kw = (over: Partial<TrackedKeywordInput> = {}): TrackedKeywordInput => ({ query: "formation cm1", page: null, tags: [], volume: null, position: null, ...over });
  const run = (keywords: TrackedKeywordInput[], pages: Parameters<typeof trackedKeywordWithoutDocumentIdeas>[3] = {}) =>
    trackedKeywordWithoutDocumentIdeas(keywords, [], "prioritaire", { site, ...pages });

  it.each(["ecole digitale", "ecoledigitale", "école-digitale", "ecoledigitale.net", "ECOLE  DIGITALE avis"])("requête de marque « %s » mal classée : jamais « Créer un contenu », on travaille l'accueil", (query) => {
    const list = run([kw({ query, position: 12 })]);
    expect(list).toHaveLength(1);
    expect(list[0].title).not.toMatch(/Créer un contenu/);
    expect(list[0].title).toContain("page d'accueil");
    expect(list[0].page).toBe("/");
    expect(list[0].rationale.page_cible).toBe("page d'accueil");
    expect(list[0].priority).not.toBe("low");
  });
  it("requête de marque sans position connue : l'accueil est à travailler", () => {
    expect(run([kw({ query: "ecole digitale", position: null })])[0].title).toContain("page d'accueil");
  });
  it("requête de marque déjà bien classée : aucune idée", () => {
    expect(run([kw({ query: "ecole digitale", position: 1 })])).toEqual([]);
  });
  it("requête de marque : même clé de dédoublonnage qu'avant (règle et sujet inchangés)", () => {
    const [c] = run([kw({ query: "ecole digitale", position: 9 })]);
    expect([c.rule, c.subject]).toEqual(["tracked-keyword-without-document", "ecole digitale"]);
  });
  it("sans information sur le site : comportement d'origine", () => {
    const [c] = trackedKeywordWithoutDocumentIdeas([kw({ query: "ecole digitale" })], []);
    expect(c.title).toBe("Créer un contenu pour « ecole digitale »");
  });
  it("page du site qui correspond : « Optimiser la page existante » en nommant la page", () => {
    const [c] = run([kw()], { pages: [{ url: "https://ecoledigitale.net/formation-cm1", title: "Formation CM1", h1: null, source: "audit" }] });
    expect(c.title).toBe("Optimiser la page existante /formation-cm1 pour « formation cm1 »");
    expect(c.page).toBe("https://ecoledigitale.net/formation-cm1");
    expect(c.rationale.page_existante).toBe("/formation-cm1");
  });
  it("page classée d'après les relevés : même résultat", () => {
    const [c] = run([kw({ position: 18, rankedPage: "https://ecoledigitale.net/cours/cm1" })]);
    expect(c.title).toBe("Optimiser la page existante /cours/cm1 pour « formation cm1 »");
  });
  it("correspondance douteuse : on garde « Créer un contenu » mais on cite la page proche", () => {
    const [c] = run([kw({ query: "formation cm1 abidjan" })], { pages: [{ url: "https://ecoledigitale.net/formation-cm1", title: "Formation CM1", h1: null, source: "audit" }] });
    expect(c.title).toBe("Créer un contenu pour « formation cm1 abidjan » (page proche : /formation-cm1)");
    expect(c.page).toBeNull();
    expect(c.rationale.page_proche).toBe("/formation-cm1");
  });
  it("aucune page ne correspond : « Créer un contenu » comme avant", () => {
    const [c] = run([kw()], { pages: [{ url: "https://ecoledigitale.net/contact", title: "Contact", h1: null, source: "audit" }] });
    expect(c.title).toBe("Créer un contenu pour « formation cm1 »");
  });
  it("page cible déjà choisie : « Optimiser la page … » inchangé", () => {
    const [c] = run([kw({ page: "/formation" })], { pages: [{ url: "https://ecoledigitale.net/formation-cm1", title: "Formation CM1", h1: null, source: "audit" }] });
    expect(c.title).toBe("Optimiser la page /formation pour « formation cm1 »");
  });
});
