import { describe, expect, it } from "vitest";
import {
  parseAnchors,
  parseBacklinksDate,
  parseBacklinksList,
  parseBacklinksSummary,
  parseHistory,
  parseReferringDomains,
} from "./backlinks-parse";
import { DataForSeoApiError, DataForSeoCapReachedError } from "./errors";
import { envelope, makeClient, mockTransport, NOW, okTask } from "./test-helpers";
import { createMemorySpendLedger } from "./spend";

const SUBSCRIPTION_TEXT =
  "L'API Backlinks de DataForSEO n'est pas activée sur votre compte. Activez-la sur app.dataforseo.com (page « Subscriptions »), puis relancez le relevé. Les données déjà enregistrées restent consultables.";

const SUMMARY = {
  target: "exemple.com",
  rank: 412,
  backlinks: 1000,
  referring_domains: 80,
  referring_main_domains: 70,
  referring_pages: 300,
  referring_ips: 60,
  broken_backlinks: 5,
  backlinks_spam_score: 12,
  first_seen: "2019-03-02 08:00:00 +00:00",
  referring_links_attributes: { nofollow: 250, ugc: 3 },
  referring_links_countries: { fr: 10, CI: 40, us: 5 },
  referring_links_tld: { COM: 30, fr: 20 },
  referring_links_types: { anchor: 900, image: 100 },
};

describe("backlinks.summary", () => {
  it("POST /backlinks/summary/live, corps, analyse, coût réel au compteur", async () => {
    const t = mockTransport(() => envelope([okTask([SUMMARY], { id: "bl-1", cost: 0.0213 })]));
    const { client, ledger } = makeClient(t);
    const res = await client.backlinks.summary({ target: "https://WWW.Exemple.com/page" });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ method: "POST", path: "/backlinks/summary/live" });
    expect(t.calls[0]!.body).toEqual([{ target: "exemple.com", include_subdomains: true }]);
    expect(res.costUsd).toBe(0.0213);
    expect(res.data).toMatchObject({
      target: "exemple.com",
      rank: 412,
      backlinks: 1000,
      referringDomains: 80,
      nofollowBacklinks: 250,
      dofollowBacklinks: 750,
      firstSeen: "2019-03-02T08:00:00Z",
    });
    expect(res.data.countries).toEqual({ CI: 40, FR: 10, US: 5 });
    expect(res.data.tlds).toEqual({ com: 30, fr: 20 });
    expect(ledger.entries).toEqual([expect.objectContaining({ service: "backlinks", costUsd: 0.0213, taskId: "bl-1" })]);
  });

  it("sans coût dans la réponse : repli sur l'estimation (0,02 $)", async () => {
    const t = mockTransport(() => envelope([okTask([SUMMARY], { cost: undefined })]));
    const { client, ledger } = makeClient(t);
    const res = await client.backlinks.summary({ target: "exemple.com" });
    expect(res.costUsd).toBe(0.02);
    expect(ledger.entries.map((e) => [e.service, e.costUsd])).toEqual([["backlinks", 0.02]]);
  });

  it("résultat d'une autre forme : réponse inattendue", async () => {
    const t = mockTransport(() => envelope([okTask([42])]));
    const { client } = makeClient(t);
    await expect(client.backlinks.summary({ target: "exemple.com" })).rejects.toMatchObject({ code: "unexpected" });
  });
});

describe("backlinks.referringDomains / backlinks / anchors / history", () => {
  it("referringDomains : chemin, corps par défaut, analyse", async () => {
    const t = mockTransport(() =>
      envelope([
        okTask([{ total_count: 500, items: [{ domain: "WWW.Blog.fr", rank: 300, backlinks: 4, country: "fr" }, { rank: 1 }] }], { cost: 0.03 }),
      ]),
    );
    const { client, ledger } = makeClient(t);
    const res = await client.backlinks.referringDomains({ target: "exemple.com", limit: 50, orderBy: ["rank,desc"] });
    expect(t.calls[0]).toMatchObject({ method: "POST", path: "/backlinks/referring_domains/live" });
    expect(t.calls[0]!.body).toEqual([
      { target: "exemple.com", limit: 50, offset: 0, order_by: ["rank,desc"], backlinks_status_type: "live", include_subdomains: true },
    ]);
    expect(res.data.total).toBe(500);
    expect(res.data.items).toHaveLength(1);
    expect(res.data.items[0]).toMatchObject({ domain: "blog.fr", rank: 300, country: "FR", referringPages: null });
    expect(res.costUsd).toBe(0.03);
    expect(ledger.entries[0]).toMatchObject({ service: "backlinks", costUsd: 0.03 });
  });

  it("backlinks : mode as_is, statut et décalage transmis", async () => {
    const t = mockTransport(() =>
      envelope([okTask([{ total_count: 1, items: [{ url_from: "https://www.site.org/a", url_to: "https://exemple.com/", anchor: "x" }] }])]),
    );
    const { client, ledger } = makeClient(t);
    const res = await client.backlinks.backlinks({ target: "exemple.com", limit: 10, offset: 20, status: "lost" });
    expect(t.calls[0]).toMatchObject({ method: "POST", path: "/backlinks/backlinks/live" });
    expect(t.calls[0]!.body).toEqual([
      { target: "exemple.com", limit: 10, offset: 20, backlinks_status_type: "lost", include_subdomains: true, mode: "as_is" },
    ]);
    expect(res.data.items[0]).toMatchObject({ domainFrom: "site.org", anchor: "x", dofollow: true });
    expect(res.costUsd).toBeCloseTo(0.012, 6); // coût de la réponse (okTask)
    expect(ledger.entries[0]!.service).toBe("backlinks");
  });

  it("backlinks : mode explicite", async () => {
    const t = mockTransport(() => envelope([okTask([{ items: [] }])]));
    const { client } = makeClient(t);
    await client.backlinks.backlinks({ target: "exemple.com", limit: 5, mode: "one_per_domain" });
    expect((t.calls[0]!.body as Array<Record<string, unknown>>)[0]).toMatchObject({ mode: "one_per_domain" });
  });

  it("anchors : chemin, corps et analyse", async () => {
    const t = mockTransport(() => envelope([okTask([{ total_count: 9, items: [{ anchor: "", backlinks: 3 }, { anchor: "marque", backlinks: 7 }] }])]));
    const { client } = makeClient(t);
    const res = await client.backlinks.anchors({ target: "exemple.com", limit: 20 });
    expect(t.calls[0]).toMatchObject({ method: "POST", path: "/backlinks/anchors/live" });
    expect(t.calls[0]!.body).toEqual([{ target: "exemple.com", limit: 20, offset: 0, backlinks_status_type: "live", include_subdomains: true }]);
    expect(res.data.items.map((i) => i.anchor)).toEqual(["", "marque"]);
    expect(res.data.total).toBe(9);
  });

  it("history : corps avec dates, points triés, repli sur l'estimation de 24 lignes", async () => {
    const t = mockTransport(() =>
      envelope([
        okTask(
          [
            {
              items: [
                { date: "2026-02-01", rank: 20, backlinks: 5 },
                { date: "2026-01-01 00:00:00 +00:00", rank: 10, backlinks: 3, new_backlinks: 2 },
                { rank: 1 },
              ],
            },
          ],
          { cost: undefined },
        ),
      ]),
    );
    const { client, ledger } = makeClient(t);
    const res = await client.backlinks.history({ target: "exemple.com", dateFrom: "2026-01-01", dateTo: "2026-03-01" });
    expect(t.calls[0]).toMatchObject({ method: "POST", path: "/backlinks/history/live" });
    expect(t.calls[0]!.body).toEqual([{ target: "exemple.com", date_from: "2026-01-01", date_to: "2026-03-01" }]);
    expect(res.data.map((p) => p.date)).toEqual(["2026-01-01", "2026-02-01"]);
    expect(res.data[0]).toMatchObject({ newBacklinks: 2, lostBacklinks: null });
    expect(res.costUsd).toBe(0.02072);
    expect(ledger.entries[0]).toMatchObject({ service: "backlinks", costUsd: 0.02072 });
  });

  it("history : sans dates, aucune clé date dans le corps ; points directement dans result", async () => {
    const t = mockTransport(() => envelope([okTask([{ date: "2026-02-01", rank: 2 }, { date: "2026-01-01", rank: 1 }])]));
    const { client } = makeClient(t);
    const res = await client.backlinks.history({ target: "exemple.com" });
    expect(t.calls[0]!.body).toEqual([{ target: "exemple.com" }]);
    expect(res.data.map((p) => p.date)).toEqual(["2026-01-01", "2026-02-01"]);
  });

  it("réponse non conforme : réponse inattendue", async () => {
    const t = mockTransport(() => envelope([okTask(["x"])]));
    const { client } = makeClient(t);
    await expect(client.backlinks.summary({ target: "exemple.com" })).rejects.toMatchObject({ code: "unexpected" });
    await expect(client.backlinks.anchors({ target: "exemple.com", limit: 5 })).rejects.toMatchObject({ code: "unexpected" });
    await expect(client.backlinks.history({ target: "exemple.com" })).rejects.toMatchObject({ code: "unexpected" });
  });

  it("cible absente de l'index (result null, [] ou [null]) : aucun lien, pas d'erreur", async () => {
    for (const result of [null, [], [null]]) {
      const t = mockTransport(() => envelope([{ id: "t-1", status_code: 20000, status_message: "Ok.", cost: 0.02, result }]));
      const { client } = makeClient(t);
      const s = await client.backlinks.summary({ target: "Sous.Exemple.com" });
      expect(s.data).toMatchObject({ target: "sous.exemple.com", backlinks: 0, referringDomains: 0, rank: null });
      expect((await client.backlinks.referringDomains({ target: "exemple.com", limit: 5 })).data).toEqual({ total: 0, items: [] });
      expect((await client.backlinks.backlinks({ target: "exemple.com", limit: 5 })).data).toEqual({ total: 0, items: [] });
      expect((await client.backlinks.anchors({ target: "exemple.com", limit: 5 })).data).toEqual({ total: 0, items: [] });
      expect((await client.backlinks.history({ target: "exemple.com" })).data).toEqual([]);
    }
  });
});

describe("backlinks : plafond et limite", () => {
  it("plafond atteint AVANT l'envoi : aucune requête", async () => {
    const ledger = createMemorySpendLedger();
    await ledger.record({ service: "x", costUsd: 4.99, taskId: null, at: NOW });
    const t = mockTransport(() => envelope([okTask([SUMMARY])]));
    const { client } = makeClient(t, { ledger, monthlyCapUsd: 5 });
    await expect(client.backlinks.summary({ target: "exemple.com" })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    await expect(client.backlinks.backlinks({ target: "exemple.com", limit: 1000 })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    await expect(client.backlinks.history({ target: "exemple.com" })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    expect(t.calls).toHaveLength(0);
  });

  it("l'estimation dépend de limit (le résumé ne coûte que la requête)", async () => {
    const ledger = createMemorySpendLedger();
    await ledger.record({ service: "x", costUsd: 4.97, taskId: null, at: NOW });
    const t = mockTransport(() => envelope([okTask([{ items: [] }], { cost: 0.0201 })]));
    const { client } = makeClient(t, { ledger, monthlyCapUsd: 5 });
    // 4,97 + 0,02 + 1000 x 0,00003 = 5,02 > 5 : refusé ; 4,97 + 0,02 + 5 x 0,00003 passe.
    await expect(client.backlinks.anchors({ target: "exemple.com", limit: 1000 })).rejects.toBeInstanceOf(DataForSeoCapReachedError);
    expect(t.calls).toHaveLength(0);
    await client.backlinks.anchors({ target: "exemple.com", limit: 5 });
    expect(t.calls).toHaveLength(1);
  });

  it("limit bornée à 1..1000", async () => {
    const t = mockTransport(() => envelope([okTask([{ items: [] }])]));
    const { client } = makeClient(t);
    await client.backlinks.anchors({ target: "exemple.com", limit: 50_000 });
    await client.backlinks.anchors({ target: "exemple.com", limit: 0 });
    await client.backlinks.anchors({ target: "exemple.com", limit: -3 });
    const limits = t.calls.map((c) => (c.body as Array<{ limit: number }>)[0]!.limit);
    expect(limits).toEqual([1000, 1, 1]);
  });
});

describe("backlinks : souscription absente et erreurs", () => {
  const sub = async (resp: ReturnType<typeof envelope>) => {
    const t = mockTransport(() => resp);
    const { client, ledger } = makeClient(t);
    const err = await client.backlinks.summary({ target: "exemple.com" }).catch((e: unknown) => e);
    return { err, ledger };
  };

  it("code 40204 à la racine", async () => {
    const { err, ledger } = await sub(envelope([], 40204));
    expect(err).toBeInstanceOf(DataForSeoApiError);
    expect(err).toMatchObject({ code: "subscription", retryable: false, apiCode: 40204 });
    expect((err as Error).message).toBe(SUBSCRIPTION_TEXT);
    expect(ledger.entries).toHaveLength(0);
  });

  it("code 40204 dans la tâche", async () => {
    const { err, ledger } = await sub(envelope([{ id: "t-1", status_code: 40204, status_message: "Access denied.", cost: 0, result: null }]));
    expect(err).toMatchObject({ code: "subscription" });
    expect((err as Error).message).toBe(SUBSCRIPTION_TEXT);
    expect(ledger.entries).toHaveLength(0);
  });

  it("message « Access denied. Visit Subscriptions page… » : texte de l'API jamais cité", async () => {
    const msg = "Access denied. Visit Subscriptions page to activate Backlinks API: https://app.dataforseo.com/backlinks-subscription";
    const resp = { status: 200, json: { status_code: 20000, tasks: [{ id: "t-9", status_code: 40301, status_message: msg, cost: 0, result: null }] } };
    const { err } = await sub(resp);
    expect(err).toMatchObject({ code: "subscription" });
    const text = (err as Error).message;
    expect(text).toBe(SUBSCRIPTION_TEXT);
    expect(text).not.toContain("Access denied");
    expect(text).not.toContain("t-9");
    // même détection au niveau racine et en HTTP non-2xx
    const root = { status: 200, json: { status_code: 40301, status_message: "Please check Subscriptions", tasks: [] } };
    expect((await sub(root)).err).toMatchObject({ code: "subscription" });
    const http = { status: 403, json: { status_code: 40301, status_message: "no subscription", tasks: [] } };
    expect((await sub(http)).err).toMatchObject({ code: "subscription" });
  });

  it("401 / 402 / 429 sont traduits comme avant", async () => {
    for (const [http, code] of [
      [401, "auth"],
      [402, "balance"],
      [429, "rate_limit"],
    ] as const) {
      const t = mockTransport(() => ({ status: http, json: { status_code: http * 100, status_message: "Subscriptions? no", tasks: [] } }));
      const { client } = makeClient(t);
      await expect(client.backlinks.summary({ target: "exemple.com" })).rejects.toMatchObject({ code });
    }
  });
});

describe("analyseurs défensifs", () => {
  it("renvoient null si le résultat n'est pas un objet", () => {
    for (const bad of [3, "x", true]) {
      expect(parseBacklinksSummary(bad, "a.com")).toBeNull();
      expect(parseReferringDomains(bad)).toBeNull();
      expect(parseBacklinksList(bad)).toBeNull();
      expect(parseAnchors(bad)).toBeNull();
      expect(parseHistory(bad)).toBeNull();
    }
  });

  it("résumé vide : champs nuls, jamais 0", () => {
    expect(parseBacklinksSummary({}, "A.com")).toEqual({
      target: "a.com",
      rank: null,
      backlinks: null,
      referringDomains: null,
      referringMainDomains: null,
      referringPages: null,
      referringIps: null,
      nofollowBacklinks: null,
      dofollowBacklinks: null,
      brokenBacklinks: null,
      spamScore: null,
      firstSeen: null,
      countries: {},
      tlds: {},
      linkTypes: {},
    });
  });

  it("résumé : types faux ignorés, dofollow jamais négatif, 10 entrées au plus", () => {
    const countries = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`c${i}`, i + 1]));
    const s = parseBacklinksSummary(
      { backlinks: "12", referring_links_attributes: { nofollow: 5 }, referring_links_countries: countries, rank: 7, first_seen: "n'importe quoi" },
      "a.com",
    );
    expect(s!.backlinks).toBeNull();
    expect(s!.dofollowBacklinks).toBeNull();
    expect(s!.rank).toBe(7);
    expect(s!.firstSeen).toBeNull();
    expect(Object.keys(s!.countries)).toHaveLength(10);
    expect(Object.keys(s!.countries)[0]).toBe("C14");
    expect(parseBacklinksSummary({ backlinks: 3, referring_links_attributes: { nofollow: 9 } }, "a.com")!.dofollowBacklinks).toBe(0);
  });

  it("listes vides, total jamais inférieur au nombre d'éléments", () => {
    expect(parseBacklinksList({})).toEqual({ total: 0, items: [] });
    expect(parseAnchors({ items: [] })).toEqual({ total: 0, items: [] });
    const l = parseAnchors({ total_count: 1, items: [{ anchor: "a" }, { anchor: "b" }, "x", null] });
    expect(l!.total).toBe(2);
    expect(l!.items).toHaveLength(2);
    expect(parseAnchors({ total_count: "5", items: [{}] })!.total).toBe(1);
  });

  it("lien : dofollow dérivé des attributs, ancre vide, lignes sans url_from ignorées", () => {
    const l = parseBacklinksList({
      total_count: 4,
      items: [
        { url_from: "https://a.com/1", attributes: ["nofollow"], anchor: "   " },
        { url_from: "https://b.com/2", attributes: ["sponsored"] },
        { url_from: "https://c.com/3", attributes: ["ugc"] },
        { url_from: "https://d.com/4", attributes: [], dofollow: false },
        { url_from: "https://www.e.com/5", attributes: ["noopener"] },
        { url_from: "https://f.com/6" },
        { url_to: "https://exemple.com/", anchor: "sans source" },
      ],
    });
    expect(l!.items.map((i) => i.dofollow)).toEqual([false, false, false, false, true, true]);
    expect(l!.items[0]!.anchor).toBeNull();
    expect(l!.items[4]!.domainFrom).toBe("e.com");
    expect(l!.total).toBe(6);
  });

  it("lien : prev_seen en repli de last_seen, drapeaux booléens", () => {
    const l = parseBacklinksList({
      items: [{ url_from: "https://a.com", domain_from: "WWW.Autre.com", prev_seen: "2023-05-20 14:43:06 +00:00", is_new: true, is_lost: "oui", domain_from_country: "fr" }],
    });
    expect(l!.items[0]).toMatchObject({
      domainFrom: "autre.com",
      lastSeen: "2023-05-20T14:43:06Z",
      isNew: true,
      isLost: false,
      domainFromCountry: "FR",
      urlTo: "",
      domainFromRank: null,
    });
  });

  it("lien : indication « cassé » du fournisseur lue avec prudence, nulle si absente ou de mauvais type", () => {
    const l = parseBacklinksList({
      items: [
        { url_from: "https://a.com/1", url_to: "https://exemple.com/x", is_broken: true, url_to_status_code: 404 },
        { url_from: "https://b.com/2", is_broken: false, url_to_status_code: 200 },
        { url_from: "https://c.com/3" },
        { url_from: "https://d.com/4", is_broken: "oui", url_to_status_code: "404" },
      ],
    });
    expect(l!.items.map((i) => [i.isBroken, i.urlToStatusCode])).toEqual([
      [true, 404],
      [false, 200],
      [null, null],
      [null, null],
    ]);
  });

  it("domaines référents : pays de repli = pays le plus fréquent", () => {
    const l = parseReferringDomains({
      items: [
        { domain: "a.com", referring_links_countries: { fr: 2, ci: 9 } },
        { domain: "b.com", country: "be", referring_links_countries: { ci: 9 } },
        { domain: "c.com" },
        { domain: "" },
      ],
    });
    expect(l!.items.map((i) => i.country)).toEqual(["CI", "BE", null]);
    expect(l!.items[0]!.lostDate).toBeNull();
  });

  it("historique : tableau direct, dates normalisées, tri croissant, lignes sans date ignorées", () => {
    const h = parseHistory([
      { date: "2026-03-01T00:00:00Z", rank: 3 },
      { date: "pas une date", rank: 9 },
      { date: "2026-01-01", backlinks: 4 },
      null,
    ]);
    expect(h).toEqual([
      expect.objectContaining({ date: "2026-01-01", backlinks: 4, rank: null }),
      expect.objectContaining({ date: "2026-03-01", rank: 3, backlinks: null }),
    ]);
    expect(parseHistory({ items: "x" })).toEqual([]);
  });

  it("dates", () => {
    expect(parseBacklinksDate("2023-05-20 14:43:06 +00:00")).toBe("2023-05-20T14:43:06Z");
    expect(parseBacklinksDate("2023-05-20T14:43:06Z")).toBe("2023-05-20T14:43:06Z");
    expect(parseBacklinksDate("2023-05-20T16:43:06+02:00")).toBe("2023-05-20T14:43:06Z");
    expect(parseBacklinksDate("2023-05-20")).toBe("2023-05-20T00:00:00Z");
    expect(parseBacklinksDate("hier")).toBeNull();
    expect(parseBacklinksDate("2023-13-45")).toBeNull();
    expect(parseBacklinksDate(12)).toBeNull();
    expect(parseBacklinksDate("")).toBeNull();
  });
});

describe("backlinks : périmètre du message et réponse payée illisible", () => {
  it("le message « souscription » reste cantonné à l'API Backlinks (Labs : texte neutre)", async () => {
    const t = mockTransport(() => envelope([], 40204));
    const { client } = makeClient(t);
    const err = await client.labs.domainRankOverview({ target: "exemple.com", locationCode: 2250, languageCode: "fr" }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "subscription" });
    expect((err as Error).message).not.toMatch(/Backlinks/i);
    expect((err as Error).message).toMatch(/abonnement/);
  });

  it("réponse payée mais illisible : erreur explicite avec le coût, dépense enregistrée une seule fois par essai", async () => {
    const t = mockTransport(() => envelope([okTask(["illisible"], { cost: 0.0525 })]));
    const { client, ledger } = makeClient(t);
    const err = await client.backlinks.anchors({ target: "exemple.com", limit: 5 }).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "unexpected", retryable: false });
    expect((err as Error).message).toContain("facturé");
    expect((err as Error).message).toContain("0,0525");
    expect((err as Error).message).toMatch(/Inutile de relancer/);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]!.costUsd).toBe(0.0525);
  });
});
