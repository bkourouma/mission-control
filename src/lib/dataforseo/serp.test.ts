import { describe, expect, it } from "vitest";
import { findOwnRank, ownedFeatures, toRankResults, type SerpTaskInput } from "./index";
import { parseSerpTask, MAX_PAA_QUESTIONS, MAX_PAA_QUESTION_LENGTH } from "./serp-parse";
import { paaElement, paaTaskFixture } from "./serp-paa.fixture";
import { organicItem, top10TaskFixture } from "./serp-top10.fixture";
import { envelope, makeClient, mockTransport } from "./test-helpers";

function inputs(n: number, extra: Partial<SerpTaskInput> = {}): SerpTaskInput[] {
  return Array.from({ length: n }, (_, i) => ({ keyword: `mot ${i}`, locationCode: 2384, languageCode: "fr", device: "desktop", ...extra }));
}

/** Réponse task_post qui crée une tâche par entrée du corps. */
function postHandler(body: unknown) {
  const arr = body as Array<{ keyword: string }>;
  return envelope(
    arr.map((t, i) => ({ id: `task-${t.keyword}-${i}`, status_code: 20100, status_message: "Task Created.", cost: 0.006, result: null })),
  );
}

describe("serp.postTasks", () => {
  it("250 tâches -> 3 requêtes de 100, 100 et 50 au corps conforme", async () => {
    const t = mockTransport((req) => postHandler(req.body));
    const { client, ledger } = makeClient(t);
    const res = await client.serp.postTasks(inputs(250));
    expect(t.calls.map((c) => (c.body as unknown[]).length)).toEqual([100, 100, 50]);
    expect(t.calls.every((c) => c.method === "POST" && c.path === "/serp/google/organic/task_post")).toBe(true);
    expect((t.calls[0]!.body as unknown[])[0]).toEqual({
      keyword: "mot 0",
      location_code: 2384,
      language_code: "fr",
      se_domain: "google.ci",
      device: "desktop",
      os: "windows",
      depth: 100,
      priority: 1,
      resolve_goto_urls: true,
      resolve_poisoned_results: true,
    });
    expect(res.posted).toHaveLength(250);
    expect(res.capReached).toBe(false);
    expect(res.notPosted).toEqual([]);
    expect(ledger.entries).toHaveLength(250);
    expect(ledger.entries[0]).toMatchObject({ service: "serp_task_post", costUsd: 0.006, taskId: "task-mot 0-0" });
  });

  it("mobile -> os android ; tag et profondeur transmis ; coût réel enregistré", async () => {
    const t = mockTransport((req) =>
      envelope((req.body as unknown[]).map(() => ({ id: "t1", status_code: 20100, cost: 0.0033, result: null }))),
    );
    const { client, ledger } = makeClient(t);
    const res = await client.serp.postTasks(inputs(1, { device: "mobile", depth: 30, tag: "site:abc" }));
    expect((t.calls[0]!.body as Array<Record<string, unknown>>)[0]).toMatchObject({ device: "mobile", os: "android", depth: 30, tag: "site:abc" });
    expect(res.posted[0]).toEqual({
      id: "t1",
      keyword: "mot 0",
      device: "mobile",
      locationCode: 2384,
      languageCode: "fr",
      tag: "site:abc",
      costUsd: 0.0033,
    });
    expect(ledger.entries.map((e) => e.costUsd)).toEqual([0.0033]);
  });

  it("tâches refusées individuellement -> failed, sans coût enregistré", async () => {
    const t = mockTransport(() =>
      envelope([
        { id: "ok", status_code: 20100, cost: 0.006, result: null },
        { id: "ko", status_code: 40501, status_message: "Invalid Field: 'keyword'.", cost: 0, result: null },
      ]),
    );
    const { client, ledger } = makeClient(t);
    const res = await client.serp.postTasks(inputs(2));
    expect(res.posted.map((p) => p.id)).toEqual(["ok"]);
    expect(res.failed).toHaveLength(1);
    expect(res.failed[0]!.task.keyword).toBe("mot 1");
    expect(res.failed[0]!.message).toContain("paramètre");
    expect(res.failed[0]!.message).not.toContain("ko");
    expect(ledger.entries).toHaveLength(1);
  });

  it("n'utilise jamais la file prioritaire (priority 2, facturée le double)", async () => {
    const t = mockTransport((req) => postHandler(req.body));
    const { client } = makeClient(t);
    await client.serp.postTasks(inputs(150));
    const bodies = t.calls.flatMap((c) => c.body as Array<{ priority?: number }>);
    expect(bodies).toHaveLength(150);
    expect(bodies.every((b) => b.priority === 1)).toBe(true);
    expect(bodies.some((b) => b.priority === 2)).toBe(false);
  });

  it("erreur au 2e lot : les 100 tâches déjà envoyées sont rendues, le lot incertain et le reste sont identifiés", async () => {
    let n = 0;
    const t = mockTransport((req) => {
      n++;
      if (n === 2) throw new Error("coupure réseau");
      return postHandler(req.body);
    });
    const { client, ledger } = makeClient(t);
    const res = await client.serp.postTasks(inputs(250, { tag: "site:abc" }));
    expect(res.posted).toHaveLength(100);
    expect(res.uncertain).toHaveLength(100);
    expect(res.uncertain.every((u) => u.tag === "site:abc")).toBe(true);
    expect(res.notPosted).toHaveLength(50);
    expect(res.interruption?.retryable).toBe(true);
    expect(res.interruption?.message).not.toContain("coupure");
    expect(ledger.entries).toHaveLength(100);
    expect(t.calls).toHaveLength(2);
  });

  it("erreur dès le 1er lot, rien d'envoyé : l'erreur est levée", async () => {
    const { client } = makeClient(mockTransport(() => { throw new Error("coupure réseau"); }));
    await expect(client.serp.postTasks(inputs(3))).rejects.toThrow();
  });

  it("compteur indisponible : la tâche créée reste dans le résultat", async () => {
    const t = mockTransport((req) => postHandler(req.body));
    const { client, ledger } = makeClient(t);
    let calls = 0;
    const original = ledger.record.bind(ledger);
    ledger.record = async (e) => {
      calls++;
      if (calls === 2) throw new Error("base verrouillée");
      return original(e);
    };
    const res = await client.serp.postTasks(inputs(4));
    expect(res.posted).toHaveLength(2);
    expect(res.uncertain).toHaveLength(2);
    expect(res.interruption).toBeDefined();
  });

  it("liste vide : aucune requête", async () => {
    const t = mockTransport(() => envelope([]));
    const { client } = makeClient(t);
    expect(await client.serp.postTasks([])).toEqual({ posted: [], notPosted: [], capReached: false, failed: [], uncertain: [] });
    expect(t.calls).toHaveLength(0);
  });
});

describe("serp.listReady", () => {
  it("lit les identifiants prêts, le tag et la date", async () => {
    const t = mockTransport(() =>
      envelope([
        {
          id: "x",
          status_code: 20000,
          cost: 0,
          result: [
            { id: "a1", tag: "site:1", date_posted: "2026-10-21 08:00:00 +00:00" },
            { id: "a2" },
            { tag: "sans id" },
          ],
        },
      ]),
    );
    const { client, ledger } = makeClient(t);
    const ready = await client.serp.listReady();
    expect(t.calls[0]).toMatchObject({ method: "GET", path: "/serp/google/organic/tasks_ready" });
    expect(ready).toEqual([
      { id: "a1", tag: "site:1", datePosted: new Date("2026-10-21T08:00:00Z") },
      { id: "a2", tag: null, datePosted: null },
    ]);
    expect(ledger.entries).toHaveLength(0);
  });

  it("aucun résultat prêt (result null)", async () => {
    const { client } = makeClient(mockTransport(() => envelope([{ id: "x", status_code: 20000, result: null }])));
    expect(await client.serp.listReady()).toEqual([]);
  });
});

function organic(rank: number, domain: string, extra: Record<string, unknown> = {}) {
  return { type: "organic", rank_group: rank, rank_absolute: rank + 2, domain, url: `https://${domain}/p${rank}`, title: `T${rank}`, ...extra };
}

function fakeSerpResponse() {
  // Désordonné volontairement, plus de 100 résultats, éléments variés.
  const items: unknown[] = [];
  for (let r = 130; r >= 1; r--) items.push(organic(r, r === 4 ? "WWW.Mon-Site.com" : r === 12 ? "blog.mon-site.com" : `site${r}.com`));
  items.push(
    { type: "paid", rank_group: 1, domain: "pub.com" },
    { type: "ai_overview", references: [{ domain: "mon-site.com", url: "https://mon-site.com/a" }, { url: "https://www.autre.org/x" }] },
    { type: "featured_snippet", domain: "snippet.com", url: "https://snippet.com/s" },
    { type: "local_pack", items: [{ type: "local_pack", domain: "local.ci" }] },
    { type: "people_also_ask", items: [{ type: "people_also_ask_element", expanded_element: [{ type: "x", domain: "www.paa.com" }] }, { type: "people_also_ask_element" }] },
    { type: "knowledge_graph", items: [{ url: "https://fr.wikipedia.org/wiki/X" }] },
    { type: "images", items: [{ source_url: "https://img.com/a.jpg" }] },
    { type: "video_carousel", items: [{ url: "https://www.youtube.com/watch?v=1" }] },
    { type: "video", domain: "mon-site.com", url: "https://mon-site.com/v" },
    { type: "related_searches", items: [] },
    { type: "shopping", domain: "boutique.com" },
    null,
    "bizarre",
  );
  return envelope([
    {
      id: "serp-task-1",
      status_code: 20000,
      cost: 0,
      data: { device: "mobile", keyword: "ignoré", location_code: 2384, language_code: "fr" },
      result: [
        {
          keyword: "agence web",
          location_code: 2384,
          language_code: "fr",
          datetime: "2026-10-21 09:30:15 +00:00",
          se_results_count: 1234000,
          items,
        },
      ],
    },
  ]);
}

describe("serp.getTask et analyse", () => {
  it("parse une réponse advanced complète", async () => {
    const t = mockTransport(() => fakeSerpResponse());
    const { client, ledger } = makeClient(t);
    const parsed = await client.serp.getTask("serp-task-1");
    expect(t.calls[0]).toMatchObject({ method: "GET", path: "/serp/google/organic/task_get/advanced/serp-task-1" });
    expect(parsed).toMatchObject({
      taskId: "serp-task-1",
      keyword: "agence web",
      locationCode: 2384,
      languageCode: "fr",
      device: "mobile",
      totalResults: 1234000,
    });
    expect(parsed.checkedAt).toEqual(new Date("2026-10-21T09:30:15Z"));
    // Tri et plafonnement à 100.
    expect(parsed.organic).toHaveLength(100);
    expect(parsed.organic[0]!.rank).toBe(1);
    expect(parsed.organic[99]!.rank).toBe(100);
    expect(parsed.organic[3]).toMatchObject({ rank: 4, absoluteRank: 6, domain: "mon-site.com", title: "T4" });
    expect(parsed.features.sort()).toEqual(
      ["ai_overview", "featured_snippet", "images", "knowledge_graph", "local_pack", "people_also_ask", "video"].sort(),
    );
    expect(parsed.featureDomains.ai_overview).toEqual(["mon-site.com", "autre.org"]);
    expect(parsed.featureDomains.featured_snippet).toEqual(["snippet.com"]);
    expect(parsed.featureDomains.local_pack).toEqual(["local.ci"]);
    expect(parsed.featureDomains.people_also_ask).toEqual(["paa.com"]);
    expect(parsed.paaQuestions).toBeUndefined();
    expect(parsed.featureDomains.knowledge_graph).toEqual(["fr.wikipedia.org"]);
    expect(parsed.featureDomains.images).toEqual(["img.com"]);
    expect(parsed.featureDomains.video).toEqual(["youtube.com", "mon-site.com"]);
    expect(ledger.entries).toHaveLength(0);

    expect(findOwnRank(parsed, "mon-site.com")).toEqual({ rank: 4, url: "https://WWW.Mon-Site.com/p4" });
    expect(findOwnRank(parsed, "autre-site.com")).toBeNull();
    expect(ownedFeatures(parsed, "https://www.mon-site.com").sort()).toEqual(["ai_overview", "video"]);
    expect(ownedFeatures(parsed, "wikipedia.org")).toEqual(["knowledge_graph"]);
    expect(ownedFeatures(parsed, "inconnu.org")).toEqual([]);

    const compact = toRankResults(parsed);
    expect(compact).toHaveLength(100);
    expect(compact[0]).toEqual([1, "site1.com", "https://site1.com/p1"]);
    expect(compact[9]).toHaveLength(3);
    expect(compact[10]).toEqual([11, "site11.com"]);
    expect(compact[3]![1]).toBe("mon-site.com");
  });

  it("findOwnRank : sous-domaine reconnu, premier résultat retenu", async () => {
    const { client } = makeClient(mockTransport(() => fakeSerpResponse()));
    const parsed = await client.serp.getTask("serp-task-1");
    const own = findOwnRank({ ...parsed, organic: parsed.organic.filter((o) => o.rank >= 5) }, "mon-site.com");
    expect(own).toEqual({ rank: 12, url: "https://blog.mon-site.com/p12" });
  });

  it("champs absents ou mal typés : valeurs neutres, jamais d'exception", async () => {
    const t = mockTransport(() =>
      envelope([
        {
          id: "z",
          status_code: 20000,
          result: [{ items: [{ type: "organic", rank_group: "x" }, { type: "organic", rank_group: 3, url: "https://exemple.com/a" }, { type: 5 }, { type: "images", items: "x" }] }],
        },
      ]),
    );
    const { client } = makeClient(t);
    const parsed = await client.serp.getTask("z");
    expect(parsed.taskId).toBe("z");
    expect(parsed.keyword).toBe("");
    expect(parsed.device).toBe("desktop");
    expect(parsed.organic).toEqual([{ rank: 3, absoluteRank: null, domain: "exemple.com", url: "https://exemple.com/a", title: null }]);
    expect(parsed.features).toEqual(["images"]);
    expect(parsed.featureDomains).toEqual({});
    expect(parsed.totalResults).toBeUndefined();
    expect(parsed.checkedAt).toEqual(new Date("2026-10-21T10:00:00Z"));
  });

  it("tâche sans résultat -> réponse inattendue", async () => {
    const { client } = makeClient(mockTransport(() => envelope([{ id: "z", status_code: 20000, result: [] }])));
    await expect(client.serp.getTask("z")).rejects.toMatchObject({ code: "unexpected" });
  });

  it("code 40102 (No Search Results) : renvoie une SERP vide non réessayable sans erreur", async () => {
    const t = mockTransport(() =>
      envelope([
        {
          id: "empty-40102",
          status_code: 40102,
          status_message: "No Search Results.",
          cost: 0,
          data: { keyword: "requete introuvable xyz", location_code: 2384, language_code: "fr", device: "mobile" },
          result: null,
        },
      ]),
    );
    const { client } = makeClient(t);
    const parsed = await client.serp.getTask("empty-40102");
    expect(parsed).toMatchObject({
      taskId: "empty-40102",
      keyword: "requete introuvable xyz",
      locationCode: 2384,
      languageCode: "fr",
      device: "mobile",
      organic: [],
      features: [],
      featureDomains: {},
      totalResults: 0,
      statusCode: 40102,
      resolvedOrganicCount: 0,
      gotoCount: 0,
      gotoRatio: 0,
    });
  });

  it("postTasks : omet se_domain pour un code de lieu inconnu et honore un seDomain explicite", async () => {
    const t = mockTransport((req) => postHandler(req.body));
    const { client } = makeClient(t);
    await client.serp.postTasks([
      { keyword: "mot inconnu", locationCode: 999999, languageCode: "fr", device: "desktop" },
      { keyword: "mot abidjan", locationCode: 1010646, languageCode: "fr", device: "mobile", seDomain: "google.ci" },
    ]);
    const body = t.calls[0]!.body as Array<Record<string, unknown>>;
    expect("se_domain" in body[0]!).toBe(false);
    expect(body[0]).toMatchObject({ resolve_goto_urls: true, resolve_poisoned_results: true });
    expect(body[1]).toMatchObject({ se_domain: "google.ci", resolve_goto_urls: true, resolve_poisoned_results: true });
  });

  it("résout le vrai domaine derrière google.com/goto et google.com/url sans jamais stocker google.com/goto en URL classée", async () => {
    const t = mockTransport(() =>
      envelope([
        {
          id: "goto-1",
          status_code: 20000,
          result: [
            {
              items: [
                {
                  type: "organic",
                  rank_group: 2,
                  rank_absolute: 3,
                  domain: "google.com",
                  url: "https://www.google.com/goto?url=CAESnwEBxCJF",
                  breadcrumb: "https://immotopia.cloud › logiciel-syndic",
                  title: "ImmoTopia",
                },
                {
                  type: "organic",
                  rank_group: 4,
                  rank_absolute: 5,
                  domain: "www.google.com",
                  url: "https://www.google.com/url?q=https://cliniquepro.ci/blog&sa=U",
                  title: "CliniquePro",
                },
              ],
            },
          ],
        },
      ]),
    );
    const { client } = makeClient(t);
    const parsed = await client.serp.getTask("goto-1");
    expect(parsed.organic[0]).toMatchObject({ rank: 2, domain: "immotopia.cloud", url: null });
    expect(parsed.organic[1]).toMatchObject({ rank: 4, domain: "cliniquepro.ci", url: "https://cliniquepro.ci/blog" });
    expect(parsed.resolvedOrganicCount).toBe(2);
    // Le site de chaque lien est connu : aucune perte d'information, même si l'adresse exacte du premier manque.
    expect(parsed.gotoCount).toBe(0);
    expect(parsed.gotoRatio).toBe(0);
    expect(findOwnRank(parsed, "immotopia.cloud")).toEqual({ rank: 2, url: null });
    expect(toRankResults(parsed)).toEqual([
      [2, "immotopia.cloud"],
      [4, "cliniquepro.ci", "https://cliniquepro.ci/blog"],
    ]);
  });

  it("compteurs qualité : resolvedOrganicCount exclut les noms sans TLD et google.com, gotoRatio mesure les /goto non résolus", async () => {
    const t = mockTransport(() =>
      envelope([
        {
          id: "quality-1",
          status_code: 20000,
          result: [
            {
              items: [
                { type: "organic", rank_group: 1, domain: "immotopia.cloud", url: "https://immotopia.cloud/syndic", title: "ImmoTopia" },
                { type: "organic", rank_group: 2, domain: "google.com", url: "https://www.google.com/goto?url=CAES1", website_name: "ZenAPI", title: "ZenAPI" },
                { type: "organic", rank_group: 3, domain: "google.com", url: "https://www.google.com/goto?url=CAES2", breadcrumb: "https://blocimo.ci › app", title: "Blocimo" },
                { type: "organic", rank_group: 4, domain: "google.com", url: "https://www.google.com/goto?url=CAES3", title: "Inconnu" },
              ],
            },
          ],
        },
      ]),
    );
    const { client } = makeClient(t);
    const parsed = await client.serp.getTask("quality-1");
    // Item 1 (immotopia.cloud) et item 3 (blocimo.ci via breadcrumb) ont un domaine TLD valide ; item 2 ("ZenAPI" sans TLD) et item 4 ("") non.
    expect(parsed.resolvedOrganicCount).toBe(2);
    expect(parsed.gotoCount).toBe(2);
    expect(parsed.gotoRatio).toBeCloseTo(0.5, 6);
    expect(parsed.pagesCount).toBeUndefined();
  });

  it("40106 (résultats partiels) : résultats gardés, code et nombre de pages signalés ; sans résultat, page vide", async () => {
    const item = { type: "organic", rank_group: 1, domain: "immotopia.cloud", url: "https://immotopia.cloud/", title: "ImmoTopia" };
    const answer = (result: unknown) => mockTransport(() => envelope([{ id: "partial-1", status_code: 40106, status_message: "Partial", cost: 0, result }]));
    const parsed = await makeClient(answer([{ pages_count: 2, items: [item] }])).client.serp.getTask("partial-1");
    expect(parsed).toMatchObject({ statusCode: 40106, pagesCount: 2 });
    expect(parsed.organic).toHaveLength(1);
    expect(await makeClient(answer(null)).client.serp.getTask("partial-1")).toMatchObject({ statusCode: 40106, organic: [], resolvedOrganicCount: 0 });
  });
});

describe("analyse des questions « Autres questions posées »", () => {
  const NOW = new Date("2026-12-05T00:00:00Z");

  it("extrait le texte des questions (forme réaliste) sans toucher au reste de l'analyse", () => {
    const parsed = parseSerpTask(paaTaskFixture([paaElement("Quel est le prix d'un logiciel de clinique ?"), paaElement("Comment choisir un logiciel de clinique ?", "autre.example.org")]), NOW)!;
    expect(parsed.paaQuestions).toEqual(["Quel est le prix d'un logiciel de clinique ?", "Comment choisir un logiciel de clinique ?"]);
    expect(parsed.features).toEqual(["people_also_ask"]);
    expect(parsed.featureDomains.people_also_ask).toEqual(["reponse.example.org", "autre.example.org"]);
    expect(parsed.organic).toHaveLength(1);
  });

  it("accepte `question` à la place de `title`, ignore les éléments vides, normalise les espaces, dédoublonne sans tenir compte de la casse", () => {
    const parsed = parseSerpTask(
      paaTaskFixture([
        { type: "people_also_ask_element", question: "  Combien   coûte\n un logiciel ?  " },
        { type: "people_also_ask_element", title: "combien coûte un logiciel ?" },
        { type: "people_also_ask_element", title: "   " },
        { type: "people_also_ask_element" },
        { type: "people_also_ask_element", title: 42 },
        null,
        "bizarre",
        paaElement("Autre question ?"),
      ]),
      NOW,
    )!;
    expect(parsed.paaQuestions).toEqual(["Combien coûte un logiciel ?", "Autre question ?"]);
  });

  it("borne la longueur (300 caractères) et le nombre (20) de questions", () => {
    const long = "q".repeat(500);
    const many = Array.from({ length: 30 }, (_, i) => paaElement(`Question numéro ${i} ?`));
    const parsed = parseSerpTask(paaTaskFixture([paaElement(long), ...many]), NOW)!;
    expect(parsed.paaQuestions).toHaveLength(MAX_PAA_QUESTIONS);
    expect(parsed.paaQuestions![0]).toHaveLength(MAX_PAA_QUESTION_LENGTH);
  });

  it("plusieurs blocs : questions réunies et dédoublonnées", () => {
    const parsed = parseSerpTask(paaTaskFixture([paaElement("A ?")], [{ type: "people_also_ask", items: [paaElement("a ?"), paaElement("B ?")] }]), NOW)!;
    expect(parsed.paaQuestions).toEqual(["A ?", "B ?"]);
  });

  it("élément absent, vide ou de forme inattendue : champ absent, aucune exception", () => {
    expect(parseSerpTask(paaTaskFixture([]), NOW)!.paaQuestions).toBeUndefined();
    expect(parseSerpTask(paaTaskFixture([{ type: "people_also_ask_element" }]), NOW)!.paaQuestions).toBeUndefined();
    const noBlock = paaTaskFixture([]);
    ((noBlock.result as Array<{ items: unknown[] }>)[0]!.items as unknown[]).splice(1, 1);
    expect(parseSerpTask(noBlock, NOW)!.paaQuestions).toBeUndefined();
    for (const weird of [{ type: "people_also_ask", items: "oups" }, { type: "people_also_ask", items: { a: 1 } }, { type: "people_also_ask" }, { type: "people_also_ask", items: [[], 3, true] }]) {
      expect(() => parseSerpTask(paaTaskFixture([], [weird]), NOW)).not.toThrow();
      expect(parseSerpTask(paaTaskFixture([], [weird]), NOW)!.paaQuestions).toBeUndefined();
    }
  });
});

describe("top 10 : description et blocs de la réponse", () => {
  const maintenant = new Date("2026-12-14T00:00:00Z");

  it("garde-fou : features, featureDomains, résultats compacts et totaux inchangés par l'ajout des blocs", () => {
    const p = parseSerpTask(top10TaskFixture(), maintenant)!;
    expect(p.features).toEqual(["ai_overview", "featured_snippet", "people_also_ask", "local_pack", "images", "video", "knowledge_graph"]);
    expect(p.featureDomains).toEqual({
      ai_overview: ["ia.example.org"],
      featured_snippet: ["snippet.example.com"],
      people_also_ask: ["paa.example.org"],
      local_pack: ["local.example.ci"],
      images: ["img.example.com"],
      video: ["youtube.com"],
      knowledge_graph: ["fr.wikipedia.org"],
    });
    const compact = toRankResults(p);
    expect(compact).toHaveLength(12);
    expect(compact[0]).toEqual([1, "site1.com", "https://www.site1.com/page-1"]);
    expect(compact[10]).toEqual([11, "site11.com"]);
    expect(p.totalResults).toBe(420000);
    expect(p.paaQuestions).toEqual(["Pourquoi ?"]);
    expect(findOwnRank(p, "site4.com")).toEqual({ rank: 4, url: "https://www.site4.com/page-4" });
    expect(ownedFeatures(p, "wikipedia.org")).toEqual(["knowledge_graph"]);
  });

  it("description normalisée et bornée ; absente quand il n'y a pas de texte", () => {
    const task = top10TaskFixture() as { result: { items: unknown[] }[] };
    task.result[0]!.items.push(organicItem(13, 22, { description: "x".repeat(1500) }), organicItem(14, 23, { description: "   " }));
    const p = parseSerpTask(task, maintenant)!;
    expect(p.organic[0]!.description).toBe("Extrait du résultat 1.");
    expect(p.organic[12]!.description).toHaveLength(1000);
    expect("description" in p.organic[13]!).toBe(false);
  });

  it("blocs : types suivis et supplémentaires, rang absolu, domaines dédoublonnés ; rien de plus dans features", () => {
    const p = parseSerpTask(top10TaskFixture(), maintenant)!;
    expect(p.blocks!.map((b) => b.type)).toEqual([
      "ai_overview", "featured_snippet", "people_also_ask", "local_pack", "images", "video", "knowledge_graph", "top_stories", "related_searches",
    ]);
    expect(p.blocks!.find((b) => b.type === "video")).toEqual({ type: "video", absoluteRank: 9, domains: ["youtube.com"] });
    expect(p.blocks!.find((b) => b.type === "top_stories")).toEqual({ type: "top_stories", absoluteRank: 14, domains: ["presse.example.fr"] });
    expect(p.features).not.toContain("top_stories");
    expect(p.features).not.toContain("related_searches");
  });

  it("réponse sans bloc : propriété `blocks` absente", () => {
    const p = parseSerpTask(paaTaskFixture([]), maintenant)!;
    expect(p.blocks?.map((b) => b.type)).toEqual(["people_also_ask"]);
    const sans = parseSerpTask({ id: "t", result: [{ items: [organicItem(1, 1)] }] }, maintenant)!;
    expect("blocks" in sans).toBe(false);
  });

  it("réponse mal formée : jamais d'exception", () => {
    const mal = { id: "t", result: [{ items: [null, 3, "x", { type: 5 }, { type: "organic", rank_group: "2" }, { type: "top_stories", rank_absolute: "9", items: null }, { type: "shopping", items: [null, 4, { url: 7 }] }, organicItem(1, 1, { url: null, domain: null, description: 12 })] }] };
    const p = parseSerpTask(mal, maintenant)!;
    expect(p.blocks).toEqual([
      { type: "top_stories", absoluteRank: null, domains: [] },
      { type: "shopping", absoluteRank: null, domains: [] },
    ]);
    expect(parseSerpTask(null, maintenant)).toBeNull();
  });
});
