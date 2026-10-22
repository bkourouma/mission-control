import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { estimateIdeasCost, estimateKeywordCardCost, estimateStrategyCost } from "@/lib/seo/keywords-research/cost";
import {
  DEFAULT_EXPORT_COLUMNS,
  IDEA_MODE_IDS,
  KEYWORD_EXPORT_COLUMNS,
  SERP_FEATURES,
  type IdeaMode,
  type KeywordIdea,
} from "@/lib/seo/keywords-research/types";
import { USE_DEMO_DATA, createKeywordsApi } from "./api-source";
import {
  DEMO_IDEAS,
  DEMO_LISTS,
  DEMO_OVERVIEWS,
  DEMO_SERP,
  DEMO_STRATEGY,
  createDemoKeywordsApi,
  demoIdeasFor,
  demoOverviewFor,
  demoSerpFor,
} from "./keywords-demo";

const PARAMS = { query: "audit seo", locationCode: 2250, languageCode: "fr" };
const ideasQuery = (mode: IdeaMode, query = "audit seo") => ({ mode, query, locationCode: 2250, languageCode: "fr" });

function api(options: Parameters<typeof createDemoKeywordsApi>[0] = {}) {
  return createDemoKeywordsApi({ latencyMs: 0, ...options });
}

async function error(promise: Promise<unknown>): Promise<ApiError> {
  const caught = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(caught).toBeInstanceOf(ApiError);
  return caught as ApiError;
}

describe("jeux de données", () => {
  it("fiches : au moins 3, tendance de 12 mois, un mois inconnu, une sans potentiel", () => {
    expect(DEMO_OVERVIEWS.length).toBeGreaterThanOrEqual(3);
    for (const o of DEMO_OVERVIEWS) expect(o.trend).toHaveLength(12);
    expect(DEMO_OVERVIEWS.some((o) => o.trend.includes(null))).toBe(true);
    expect(DEMO_OVERVIEWS.some((o) => o.trafficPotential === null)).toBe(true);
  });

  it("dix premiers résultats : domaines fictifs et valeurs nulles", () => {
    expect(DEMO_SERP).toHaveLength(10);
    expect(DEMO_SERP.map((r) => r.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const row of DEMO_SERP) expect(row.domain).toMatch(/\.example$/);
    expect(DEMO_SERP.some((r) => r.estimatedTraffic === null)).toBe(true);
    expect(DEMO_SERP.some((r) => r.keywordsCount === null)).toBe(true);
  });

  it("idées : au moins 90, volumes de 10 à 40 000, six niveaux de difficulté, quatre intentions", () => {
    expect(DEMO_IDEAS.length).toBeGreaterThanOrEqual(90);
    const volumes = DEMO_IDEAS.map((i) => i.volume).filter((v): v is number => v !== null);
    expect(Math.min(...volumes)).toBe(10);
    expect(Math.max(...volumes)).toBe(40000);
    expect(new Set(DEMO_IDEAS.map((i) => i.difficultyLevel).filter(Boolean)).size).toBe(6);
    expect(new Set(DEMO_IDEAS.map((i) => i.intent).filter(Boolean)).size).toBe(4);
    expect(new Set(DEMO_IDEAS.flatMap((i) => i.serpFeatures)).size).toBe(SERP_FEATURES.length);
    expect(new Set(DEMO_IDEAS.map((i) => i.keyword)).size).toBe(DEMO_IDEAS.length);
    const questions = DEMO_IDEAS.filter((i) => /^(comment|pourquoi|quel|quelle|combien)\b/.test(i.keyword));
    expect(questions.length).toBeGreaterThanOrEqual(8);
  });

  it("stratégie : quatre sujets avec pilier, sous-pages et mots-clés non rattachés", () => {
    expect(DEMO_STRATEGY.topics).toHaveLength(4);
    for (const t of DEMO_STRATEGY.topics) {
      expect(t.keywords[0]?.keyword).toBe(t.pillar.keyword);
      expect(t.subpages.length).toBeGreaterThan(0);
    }
    expect(DEMO_STRATEGY.unassigned.length).toBeGreaterThan(0);
  });

  it("listes : deux listes avec éléments et étiquettes", () => {
    expect(DEMO_LISTS).toHaveLength(2);
    for (const d of DEMO_LISTS) {
      expect(d.list.itemCount).toBe(d.items.length);
      expect(d.items.some((i) => i.tags.length > 0)).toBe(true);
    }
  });
});

describe("fiche d'un mot-clé", () => {
  it("renvoie la fiche et les dix premiers résultats connus", async () => {
    const card = await api().fetchCard(PARAMS);
    expect(card.overview).toMatchObject({ query: "audit seo", volume: 6600, locationCode: 2250 });
    expect(card.serp.rows).toHaveLength(10);
    expect(card.fromCache).toBe(false);
    expect(card.actualCostUsd).toBe(estimateKeywordCardCost().usd);
  });

  it("répond pour un mot-clé inconnu, de façon déterministe", async () => {
    const a = await api().fetchCard({ ...PARAMS, query: "plomberie urgence" });
    const b = await api().fetchCard({ ...PARAMS, query: "Plomberie  Urgence" });
    expect(a.overview).toEqual(b.overview);
    expect(a.serp).toEqual(b.serp);
    expect(a.serp.rows).toHaveLength(10);
    for (const row of a.serp.rows) expect(row.domain).toMatch(/\.example$/);
  });

  it("devis : coût de la fiche, dépense 3,42 $ sur 50 $, pas de cache au départ", async () => {
    const quote = await api().quoteCard(PARAMS);
    expect(quote).toEqual({
      estimate: { usd: estimateKeywordCardCost().usd, parts: expect.any(Array) },
      fromCache: false,
      cachedAt: null,
      spentUsd: 3.42,
      capUsd: 50,
      exceedsCap: false,
    });
  });

  it("cache de 30 jours simulé : 2e recherche gratuite, force refacture", async () => {
    const stamp = new Date("2026-10-22T09:00:00.000Z");
    const demo = api({ now: () => stamp });
    expect((await demo.fetchCard(PARAMS)).fromCache).toBe(false);
    const quote = await demo.quoteCard(PARAMS);
    expect(quote.fromCache).toBe(true);
    expect(quote.cachedAt).toBe(stamp.toISOString());
    const again = await demo.fetchCard(PARAMS);
    expect(again.fromCache).toBe(true);
    expect(again.actualCostUsd).toBe(0);
    const forced = await demo.fetchCard(PARAMS, { force: true });
    expect(forced.fromCache).toBe(false);
    expect(forced.actualCostUsd).toBe(estimateKeywordCardCost().usd);
  });

  it("le cache est propre à chaque lieu et à chaque instance", async () => {
    const demo = api();
    await demo.fetchCard(PARAMS);
    expect((await demo.quoteCard({ ...PARAMS, locationCode: 2840 })).fromCache).toBe(false);
    expect((await api().quoteCard(PARAMS)).fromCache).toBe(false);
  });

  it("« plafond » : devis au-dessus du plafond et refus 402", async () => {
    const demo = api();
    const quote = await demo.quoteCard({ ...PARAMS, query: "plafond" });
    expect(quote.exceedsCap).toBe(true);
    expect(quote.spentUsd + quote.estimate.usd).toBeGreaterThan(quote.capUsd);
    const failure = await error(demo.fetchCard({ ...PARAMS, query: "Plafond" }));
    expect(failure.status).toBe(402);
    expect(failure.message).toContain("plafond mensuel");
  });

  it("« erreur » : ApiError 503", async () => {
    const demo = api();
    expect((await error(demo.quoteCard({ ...PARAMS, query: "erreur" }))).status).toBe(503);
    expect((await error(demo.fetchCard({ ...PARAMS, query: "erreur" }))).status).toBe(503);
  });
});

describe("absence de valeur inventée", () => {
  const unknownKeywords = Array.from({ length: 150 }, (_, i) => `produit exemple ${i}`);

  it("les chiffres inconnus restent nuls, jamais 0", () => {
    let nullVolumes = 0;
    let nullCpc = 0;
    let nullKd = 0;
    for (const query of unknownKeywords) {
      const o = demoOverviewFor({ query, locationCode: 2250, languageCode: "fr" });
      if (o.volume === null) {
        nullVolumes += 1;
        expect(o.globalVolume).toBeNull();
        expect(o.trafficPotential).toBeNull();
        expect(o.trend).toEqual([]);
      } else {
        expect(o.volume).toBeGreaterThanOrEqual(10);
        expect(o.trend).toHaveLength(12);
      }
      if (o.cpc === null) nullCpc += 1;
      else expect(o.cpc).toBeGreaterThan(0);
      if (o.difficulty === null) {
        nullKd += 1;
        expect(o.difficultyLevel).toBeNull();
      }
    }
    expect(nullVolumes).toBeGreaterThan(0);
    expect(nullCpc).toBeGreaterThan(0);
    expect(nullKd).toBeGreaterThan(0);
  });

  it("les idées connues sans chiffre gardent null", () => {
    const unknown = DEMO_IDEAS.find((i) => i.keyword === "audit seo ia");
    expect(unknown).toMatchObject({ volume: null, difficulty: null, difficultyLevel: null, cpc: null, competition: null });
    expect(demoSerpFor({ ...PARAMS, query: "autre sujet" }).rows.some((r) => r.estimatedTraffic === null)).toBe(true);
  });
});

describe("idées par mode", () => {
  const demo = api();

  it("les six modes répondent avec des idées plausibles", async () => {
    for (const mode of IDEA_MODE_IDS) {
      const result = await demo.fetchIdeas(ideasQuery(mode));
      expect(result.mode).toBe(mode);
      expect(result.seed).toBe("audit seo");
      expect(result.ideas.length).toBeGreaterThan(0);
      expect(result.total).toBe(result.ideas.length);
      expect(result.actualCostUsd).toBe(estimateIdeasCost(mode).usd);
    }
  });

  it("exact : le mot seul", () => {
    expect(demoIdeasFor("exact", "audit seo").map((i) => i.keyword)).toEqual(["audit seo"]);
    expect(demoIdeasFor("exact", "mot inconnu").map((i) => i.keyword)).toEqual(["mot inconnu"]);
  });

  it("large : tous les mots, dans n'importe quel ordre ; expression : dans l'ordre", () => {
    const broad = demoIdeasFor("broad", "seo audit").map((i) => i.keyword);
    expect(broad).toContain("audit seo gratuit");
    expect(broad).toContain("comment faire un audit seo");
    const phrase = demoIdeasFor("phrase", "audit seo").map((i) => i.keyword);
    expect(phrase).toContain("audit seo gratuit");
    expect(demoIdeasFor("phrase", "seo audit").every((i) => i.keyword.includes("seo audit"))).toBe(true);
  });

  it("termes associés : hors des mots saisis", () => {
    const related = demoIdeasFor("related", "audit seo");
    expect(related.length).toBeGreaterThan(5);
    expect(related.some((i) => /\baudit\b|\bseo\b/.test(i.keyword))).toBe(false);
  });

  it("suggestions : commencent par le mot saisi", () => {
    const suggestions = demoIdeasFor("suggestions", "agence seo");
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.every((i) => i.keyword.startsWith("agence seo"))).toBe(true);
  });

  it("questions : uniquement des interrogatives", () => {
    const questions = demoIdeasFor("questions", "audit seo");
    expect(questions.length).toBeGreaterThan(0);
    expect(questions.every((i) => /^(comment|pourquoi|quand|quel|quelle|quels|quelles|combien)\b/.test(i.keyword))).toBe(true);
    const generated = demoIdeasFor("questions", "plomberie");
    expect(generated.length).toBeGreaterThan(0);
    expect(generated.every((i) => i.keyword.includes("plomberie"))).toBe(true);
  });

  it("un mot de départ inconnu reçoit des idées calculées, triées par volume", () => {
    const ideas = demoIdeasFor("broad", "plomberie");
    expect(ideas.length).toBeGreaterThanOrEqual(12);
    expect(ideas.every((i) => i.keyword.includes("plomberie"))).toBe(true);
    const volumes = ideas.map((i) => i.volume ?? -1);
    expect(volumes).toEqual([...volumes].sort((a, b) => b - a));
  });

  it("limite de résultats respectée", async () => {
    const result = await demo.fetchIdeas({ ...ideasQuery("broad", "seo"), limit: 5 });
    expect(result.ideas).toHaveLength(5);
    expect(result.total).toBeGreaterThan(5);
  });

  it("devis, cache, plafond et erreur", async () => {
    const d = api();
    const query = ideasQuery("related");
    const quote = await d.quoteIdeas(query);
    expect(quote.estimate.usd).toBe(estimateIdeasCost("related").usd);
    expect(quote.fromCache).toBe(false);
    await d.fetchIdeas(query);
    expect((await d.quoteIdeas(query)).fromCache).toBe(true);
    const cached = await d.fetchIdeas(query);
    expect(cached).toMatchObject({ fromCache: true, actualCostUsd: 0 });
    expect(cached.collectedAt).toBeTruthy();
    expect((await d.fetchIdeas(query, { force: true })).actualCostUsd).toBe(quote.estimate.usd);
    expect((await d.quoteIdeas(ideasQuery("related", "plafond"))).exceedsCap).toBe(true);
    expect((await error(d.fetchIdeas(ideasQuery("broad", "plafond")))).status).toBe(402);
    expect((await error(d.fetchIdeas(ideasQuery("broad", "erreur")))).status).toBe(503);
  });

  it("résultat identique d'une instance à l'autre, sans partage d'état", async () => {
    const a = await api().fetchIdeas({ ...ideasQuery("broad"), limit: 20 });
    a.ideas[0]!.keyword = "modifié";
    const b = await api().fetchIdeas({ ...ideasQuery("broad"), limit: 20 });
    expect(b.ideas[0]?.keyword).not.toBe("modifié");
    expect(DEMO_IDEAS.some((i) => i.keyword === "modifié")).toBe(false);
  });

  it("groupIdeas : arbre local sans mot-clé en double", () => {
    const ideas: KeywordIdea[] = demoIdeasFor("broad", "seo");
    const tree = demo.groupIdeas(ideas);
    const keywords: string[] = [];
    const walk = (cs: typeof tree): void => cs.forEach((c) => (keywords.push(...c.keywords.map((k) => k.keyword)), walk(c.children)));
    walk(tree);
    expect(keywords).toHaveLength(ideas.length);
    expect(new Set(keywords).size).toBe(keywords.length);
  });
});

describe("stratégie", () => {
  const request = { seeds: ["audit seo", "agence seo"], locationCode: 2250, languageCode: "fr" };

  it("devis selon le nombre de mots de départ", async () => {
    const quote = await api().quoteStrategy(request);
    expect(quote.estimate.usd).toBe(estimateStrategyCost(2).usd);
    expect(quote.fromCache).toBe(false);
    expect((await api().quoteStrategy({ ...request, seeds: ["plafond"] })).exceedsCap).toBe(true);
    expect((await error(api().quoteStrategy({ ...request, seeds: ["erreur"] }))).status).toBe(503);
  });

  it("aucune stratégie au départ, puis EN COURS, puis TERMINÉE après deux lectures", async () => {
    const demo = api();
    expect(await demo.latestStrategy()).toBeNull();
    const started = await demo.startStrategy(request);
    expect(started.strategy).toMatchObject({ status: "RUNNING", result: null, siteId: "demo", seeds: ["audit seo", "agence seo"] });
    expect(started.resumable).toBe(false);
    expect((await demo.latestStrategy())?.strategy).toMatchObject({ id: started.strategy.id, status: "RUNNING" });
    expect((await demo.getStrategy(started.strategy.id)).strategy.status).toBe("RUNNING");
    const done = (await demo.getStrategy(started.strategy.id)).strategy;
    expect(done.status).toBe("DONE");
    expect(done.result).toEqual(DEMO_STRATEGY);
    expect(done.costUsd).toBe(estimateStrategyCost(2).usd);
    expect(done.completedAt).not.toBeNull();
    expect((await demo.latestStrategy())?.strategy).toMatchObject({ status: "DONE" });
  });

  it("terminée aussi après 1,5 s, selon l'horloge", async () => {
    let ms = Date.parse("2026-10-22T09:00:00.000Z");
    const demo = api({ now: () => new Date(ms) });
    const started = await demo.startStrategy(request);
    ms += 1600;
    expect((await demo.latestStrategy())?.strategy.status).toBe("DONE");
    expect((await demo.getStrategy(started.strategy.id)).strategy.status).toBe("DONE");
  });

  it("stratégie inconnue : 404 ; plafond : 402 ; erreur : 503", async () => {
    const demo = api();
    expect((await error(demo.getStrategy("nope"))).status).toBe(404);
    expect((await error(demo.startStrategy({ ...request, seeds: ["plafond"] }))).status).toBe(402);
    expect((await error(demo.startStrategy({ ...request, seeds: ["erreur"] }))).status).toBe(503);
  });
});

describe("listes", () => {
  it("liste les deux listes de démonstration", async () => {
    const summaries = await api().listLists();
    expect(summaries.map((s) => s.name).sort()).toEqual(["Audit et diagnostic", "Idées de blog"]);
    expect(summaries.find((s) => s.name === "Idées de blog")?.itemCount).toBe(3);
  });

  it("création, nom déjà pris (409), nom vide (400)", async () => {
    const demo = api({ siteId: "s1" });
    const created = await demo.createList({ name: "  Nouvelle   liste ", tags: ["Blog", "blog", " "] });
    expect(created).toMatchObject({ name: "Nouvelle liste", tags: ["blog"], itemCount: 0, siteId: "s1" });
    const dup = await error(demo.createList({ name: "nouvelle liste", tags: [] }));
    expect(dup).toMatchObject({ status: 409, message: "Une liste porte déjà ce nom." });
    expect((await error(demo.createList({ name: "   ", tags: [] }))).status).toBe(400);
    expect(await demo.listLists()).toHaveLength(3);
  });

  it("modification, conflit de nom, suppression, 404", async () => {
    const demo = api();
    const renamed = await demo.updateList("demo-list-1", { name: "Mon audit", tags: ["Urgent"] });
    expect(renamed).toMatchObject({ name: "Mon audit", tags: ["urgent"] });
    expect((await error(demo.updateList("demo-list-1", { name: "Idées de blog" }))).status).toBe(409);
    expect((await demo.updateList("demo-list-1", { name: "MON AUDIT" })).name).toBe("MON AUDIT");
    await demo.deleteList("demo-list-2");
    expect((await error(demo.getList("demo-list-2"))).status).toBe(404);
    expect((await error(demo.deleteList("demo-list-2"))).status).toBe(404);
    expect((await error(demo.updateList("nope", { name: "x" }))).status).toBe(404);
  });

  it("les modifications d'une instance ne touchent ni les données ni les autres instances", async () => {
    const a = api();
    await a.deleteList("demo-list-1");
    expect(DEMO_LISTS).toHaveLength(2);
    expect(await api().listLists()).toHaveLength(2);
  });

  it("ajout : doublons ignorés et comptés dans skipped", async () => {
    const demo = api();
    const overview = demoOverviewFor({ query: "seo local", locationCode: 2250, languageCode: "fr" });
    const result = await demo.addItems("demo-list-1", [
      { keyword: "SEO local", locationCode: 2250, languageCode: "fr", data: overview, tags: ["Local"], note: null },
      { keyword: "audit seo", locationCode: 2250, languageCode: "fr", tags: [], note: null },
      { keyword: "seo local", locationCode: 2250, languageCode: "fr", tags: [], note: null },
    ]);
    expect(result).toEqual({ added: 1, skipped: 2 });
    const detail = await demo.getList("demo-list-1");
    expect(detail.list.itemCount).toBe(5);
    const added = detail.items.find((i) => i.keyword === "seo local");
    expect(added).toMatchObject({ locationLabel: "France", tags: ["local"], dataAt: overview.collectedAt });
    // Même mot-clé dans un autre lieu : ce n'est pas un doublon.
    expect(await demo.addItems("demo-list-1", [{ keyword: "audit seo", locationCode: 2840, languageCode: "en", tags: [], note: null }])).toEqual({ added: 1, skipped: 0 });
  });

  it("modification et retrait d'un élément", async () => {
    const demo = api();
    const updated = await demo.updateItem("demo-list-1", "demo-item-1-1", { tags: ["Haute"], note: "À revoir" });
    expect(updated).toMatchObject({ tags: ["haute"], note: "À revoir" });
    expect((await demo.updateItem("demo-list-1", "demo-item-1-1", { note: null })).note).toBeNull();
    await demo.removeItem("demo-list-1", "demo-item-1-1");
    expect((await demo.getList("demo-list-1")).list.itemCount).toBe(3);
    expect((await error(demo.removeItem("demo-list-1", "demo-item-1-1"))).status).toBe(404);
    expect((await error(demo.updateItem("demo-list-1", "nope", { note: "x" }))).status).toBe(404);
    expect((await error(demo.addItems("nope", []))).status).toBe(404);
  });
});

describe("envois", () => {
  const handoff = (to: "tracking" | "writing", keyword = "audit seo") => ({ to, keyword, locationCode: 2250, languageCode: "fr" });

  it("suivi des positions : message français et lien", async () => {
    const demo = api({ siteId: "mon site" });
    const first = await demo.sendHandoff(handoff("tracking"));
    expect(first).toEqual({ message: "Mot-clé ajouté au suivi des positions", href: "/seo/mon%20site/positions", created: true });
    const second = await demo.sendHandoff(handoff("tracking"));
    expect(second.created).toBe(false);
    expect(second.message).toContain("déjà");
  });

  it("rédaction : lien vers le document de démonstration", async () => {
    const result = await api().sendHandoff(handoff("writing"));
    expect(result.href).toBe("/seo/demo/redaction/demo-doc-1");
    expect(result.created).toBe(true);
  });

  it("« erreur » : ApiError 503", async () => {
    expect((await error(api().sendHandoff(handoff("tracking", "erreur")))).status).toBe(503);
  });
});

describe("export", () => {
  async function csvOf(promise: ReturnType<ReturnType<typeof api>["exportKeywords"]>): Promise<{ text: string; fileName: string; bom: boolean }> {
    const file = await promise;
    const bytes = new Uint8Array(await file.blob.arrayBuffer());
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    return { text: new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes), fileName: file.fileName, bom };
  }

  it("CSV des idées : en-têtes = libellés des colonnes demandées, ordre des fichiers", async () => {
    const { text, fileName, bom } = await csvOf(
      api().exportKeywords({
        format: "csv",
        columns: ["volume", "keyword", "intent"],
        source: { type: "ideas", mode: "exact", seed: "audit seo", locationCode: 2250, languageCode: "fr", filter: {} },
      }),
    );
    const lines = text.replace(/^﻿/, "").split("\r\n");
    expect(lines[0]).toBe("Mot-clé;Volume mensuel;Intention");
    expect(lines[1]).toBe("audit seo;6600;Commerciale");
    expect(fileName).toBe("mots-cles-audit-seo.csv");
    expect(bom).toBe(true);
  });

  it("filtre et sélection appliqués ; valeurs inconnues vides, jamais 0", async () => {
    const { text } = await csvOf(
      api().exportKeywords({
        format: "csv",
        columns: [...DEFAULT_EXPORT_COLUMNS],
        source: {
          type: "ideas",
          mode: "broad",
          seed: "audit seo",
          locationCode: 2250,
          languageCode: "fr",
          filter: { volumeMin: 100 },
          keywords: ["Audit SEO", "audit seo ia", "audit seo gratuit", "audit seo prix"],
        },
      }),
    );
    const lines = text.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe(KEYWORD_EXPORT_COLUMNS.filter((c) => (DEFAULT_EXPORT_COLUMNS as readonly string[]).includes(c.id)).map((c) => c.label).join(";"));
    expect(lines).toHaveLength(4);
    expect(lines.some((l) => l.startsWith("audit seo ia"))).toBe(false);
    const withUnknown = await csvOf(
      api().exportKeywords({
        format: "csv",
        columns: ["keyword", "volume", "difficulty", "cpc"],
        source: { type: "ideas", mode: "exact", seed: "audit seo ia", locationCode: 2250, languageCode: "fr", filter: {} },
      }),
    );
    expect(withUnknown.text.replace(/^﻿/, "").split("\r\n")[1]).toBe("audit seo ia;;;");
  });

  it("CSV d'une liste", async () => {
    const { text, fileName } = await csvOf(
      api().exportKeywords({ format: "csv", columns: ["keyword", "tags", "note"], source: { type: "list", listId: "demo-list-1" } }),
    );
    const lines = text.replace(/^﻿/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Mot-clé;Étiquettes;Note");
    expect(lines[1]).toBe("audit seo;priorité, page pilier;À traiter en premier.");
    expect(lines).toHaveLength(5);
    expect(fileName).toBe("liste-audit-et-diagnostic.csv");
    expect((await error(api().exportKeywords({ format: "csv", columns: ["keyword"], source: { type: "list", listId: "nope" } }))).status).toBe(404);
  });

  it("XLSX : ApiError 501", async () => {
    const failure = await error(api().exportKeywords({ format: "xlsx", columns: ["keyword"], source: { type: "list", listId: "demo-list-1" } }));
    expect(failure).toMatchObject({ status: 501, message: "L'export Excel n'est pas disponible avec les données de démonstration." });
  });
});

describe("déterminisme et accès", () => {
  it("deux instances donnent les mêmes résultats", async () => {
    const stamp = () => new Date("2026-10-22T09:00:00.000Z");
    const run = async () => {
      const demo = api({ now: stamp });
      return JSON.stringify([
        await demo.fetchCard({ ...PARAMS, query: "recrutement" }),
        await demo.fetchIdeas(ideasQuery("suggestions", "recrutement")),
        await demo.quoteStrategy({ seeds: ["recrutement"], locationCode: 2250, languageCode: "fr" }),
      ]);
    };
    expect(await run()).toBe(await run());
  });

  it("serp d'un mot-clé inconnu : mêmes domaines, titres propres au mot-clé", () => {
    const rows = demoSerpFor({ ...PARAMS, query: "recrutement" }).rows;
    expect(rows.map((r) => r.domain)).toEqual(DEMO_SERP.map((r) => r.domain));
    expect(rows[0]?.title?.toLowerCase()).toContain("recrutement");
  });

  it("latence : l'appel attend la durée demandée", async () => {
    const start = performance.now();
    await createDemoKeywordsApi({ latencyMs: 40 }).listLists();
    expect(performance.now() - start).toBeGreaterThanOrEqual(30);
  });

  it("createKeywordsApi renvoie l'accès réel : la démonstration n'est plus servie aux pages", () => {
    expect(USE_DEMO_DATA).toBe(false);
    expect(createKeywordsApi("site-1").demo).toBe(false);
  });
});
