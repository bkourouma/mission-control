import { describe, expect, it } from "vitest";
import {
  INTERSECTION_FIXTURE_EXCLUDED,
  INTERSECTION_FIXTURE_RESULT,
  INTERSECTION_FIXTURE_TARGET,
  intersectionFixtureResponse,
} from "./backlinks-intersection-fixture";
import { parseBacklinksIntersection } from "./backlinks-intersection-parse";
import { createBacklinksIntersectionClient, estimateIntersectionCost, type BacklinksIntersectionClientOptions } from "./backlinks-intersection";
import { DataForSeoApiError, DataForSeoCapReachedError } from "./errors";
import { createMemorySpendLedger } from "./spend";
import { envelope, FAKE_LOGIN, FAKE_PASSWORD, mockTransport, NOW, okTask } from "./test-helpers";
import type { Transport } from "./transport";

/** Client de l'intersection de domaines : transport simulé, aucun réseau. */

const SUBSCRIPTION_TEXT =
  "L'API Backlinks de DataForSEO n'est pas activée sur votre compte. Activez-la sur app.dataforseo.com (page « Subscriptions »), puis relancez le relevé. Les données déjà enregistrées restent consultables.";

function makeClient(transport: Transport, extra: Partial<BacklinksIntersectionClientOptions> = {}) {
  const ledger = (extra.ledger as ReturnType<typeof createMemorySpendLedger> | undefined) ?? createMemorySpendLedger();
  const client = createBacklinksIntersectionClient({ transport, ledger, now: () => NOW, ...extra });
  if (!client) throw new Error("client attendu");
  return { client, ledger };
}

const PARAMS = { target: "https://www.Concurrent.ci/", excludeTargets: ["Exemple.ci", "concurrent.ci", ""], limit: 500 };

describe("createBacklinksIntersectionClient", () => {
  it("null sans identifiants ni transport ; créé avec des identifiants", () => {
    const ledger = createMemorySpendLedger();
    expect(createBacklinksIntersectionClient({ ledger, env: {} })).toBeNull();
    expect(createBacklinksIntersectionClient({ ledger, env: { DATAFORSEO_LOGIN: " ", DATAFORSEO_PASSWORD: "x" } })).toBeNull();
    expect(createBacklinksIntersectionClient({ ledger, env: { DATAFORSEO_LOGIN: FAKE_LOGIN, DATAFORSEO_PASSWORD: FAKE_PASSWORD } })).not.toBeNull();
  });
});

describe("domainIntersection : succès", () => {
  it("POST, corps normalisé, analyse, coût réel au compteur", async () => {
    const t = mockTransport(() => intersectionFixtureResponse(0.0371));
    const { client, ledger } = makeClient(t);
    const res = await client.domainIntersection(PARAMS);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ method: "POST", path: "/backlinks/domain_intersection/live" });
    expect(t.calls[0]!.body).toEqual([
      {
        targets: { "1": INTERSECTION_FIXTURE_TARGET },
        exclude_targets: [INTERSECTION_FIXTURE_EXCLUDED],
        limit: 500,
        order_by: ["1.rank,desc"],
        include_subdomains: true,
        exclude_internal_backlinks: true,
      },
    ]);
    expect(res.costUsd).toBe(0.0371);
    expect(res.data.total).toBe(1250);
    expect(res.data.items).toEqual([
      {
        domain: "annuaire-abidjan.ci",
        rank: 412,
        backlinks: 18,
        referringPages: 12,
        firstSeen: "2024-03-02T08:10:00Z",
        lostDate: null,
        spamScore: 7,
      },
      {
        domain: "presse-eco.com",
        rank: 655,
        backlinks: 2,
        referringPages: 2,
        firstSeen: "2025-11-20T00:00:00Z",
        lostDate: null,
        spamScore: null,
      },
    ]);
    expect(ledger.entries).toEqual([expect.objectContaining({ service: "backlinks", costUsd: 0.0371, taskId: "22222222-aaaa-bbbb-cccc-000000000002" })]);
  });

  it("sans coût dans la réponse : l'estimation est enregistrée (0,02 $ + 500 x 0,00003 $)", async () => {
    const t = mockTransport(() => intersectionFixtureResponse(undefined));
    const { client, ledger } = makeClient(t);
    const res = await client.domainIntersection(PARAMS);
    expect(res.costUsd).toBe(0.035);
    expect(estimateIntersectionCost(500)).toBe(0.035);
    expect(ledger.entries.map((e) => [e.service, e.costUsd])).toEqual([["backlinks", 0.035]]);
  });

  it("limite bornée à 1..1000, tri personnalisé transmis, aucun domaine exclu = clé absente", async () => {
    const t = mockTransport(() => envelope([okTask([{ total_count: 0, items: null }])]));
    const { client } = makeClient(t);
    const empty = await client.domainIntersection({ target: "a.com", excludeTargets: [], limit: 50_000, orderBy: ["1.backlinks,desc"] });
    expect(empty.data).toEqual({ total: 0, items: [] });
    await client.domainIntersection({ target: "a.com", excludeTargets: ["b.com"], limit: 0 });
    const bodies = t.calls.map((c) => (c.body as Array<Record<string, unknown>>)[0]!);
    expect(bodies.map((b) => b.limit)).toEqual([1000, 1]);
    expect(bodies[0]!.order_by).toEqual(["1.backlinks,desc"]);
    expect("exclude_targets" in bodies[0]!).toBe(false);
  });

  it("domaine du concurrent illisible : refus sans rien envoyer", async () => {
    const t = mockTransport(() => intersectionFixtureResponse());
    const { client, ledger } = makeClient(t);
    await expect(client.domainIntersection({ target: "  ", excludeTargets: [], limit: 5 })).rejects.toMatchObject({ code: "invalid_param" });
    expect(t.calls).toHaveLength(0);
    expect(ledger.entries).toHaveLength(0);
  });
});

describe("domainIntersection : plafond", () => {
  it("plafond atteint AVANT l'envoi : DataForSeoCapReachedError, aucune requête, rien au compteur", async () => {
    const ledger = createMemorySpendLedger();
    await ledger.record({ service: "x", costUsd: 4.97, taskId: null, at: NOW });
    const t = mockTransport(() => intersectionFixtureResponse());
    const { client } = makeClient(t, { ledger, capUsd: 5 });
    // 4,97 + 0,035 = 5,005 > 5 : refusé.
    const err = await client.domainIntersection(PARAMS).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataForSeoCapReachedError);
    expect(err).toMatchObject({ capUsd: 5, estimatedUsd: 0.035, month: "2026-10" });
    expect(t.calls).toHaveLength(0);
    expect(ledger.entries).toHaveLength(1);
    // Une requête plus petite (4,97 + 0,0203 ≤ 5) passe.
    await client.domainIntersection({ ...PARAMS, limit: 10 });
    expect(t.calls).toHaveLength(1);
  });

  it("la dépense d'un autre mois ne compte pas", async () => {
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 100, at: new Date("2026-09-30T23:00:00Z") }]);
    const t = mockTransport(() => intersectionFixtureResponse());
    const { client } = makeClient(t, { ledger, capUsd: 5 });
    await client.domainIntersection(PARAMS);
    expect(t.calls).toHaveLength(1);
  });
});

describe("domainIntersection : souscription et erreurs", () => {
  async function failWith(resp: { status: number; json: unknown }) {
    const t = mockTransport(() => resp);
    const { client, ledger } = makeClient(t);
    const err = await client.domainIntersection(PARAMS).catch((e: unknown) => e);
    return { err, ledger };
  }

  it("souscription absente (code 40204 racine ou tâche, message « Subscriptions ») : texte Backlinks, rien au compteur", async () => {
    for (const resp of [
      envelope([], 40204),
      envelope([{ id: "t-1", status_code: 40204, status_message: "Access denied.", cost: 0, result: null }]),
      envelope([{ id: "t-9", status_code: 40301, status_message: "Access denied. Visit Subscriptions page", cost: 0, result: null }]),
      { status: 403, json: { status_code: 40301, status_message: "no subscription", tasks: [] } },
    ]) {
      const { err, ledger } = await failWith(resp);
      expect(err).toBeInstanceOf(DataForSeoApiError);
      expect(err).toMatchObject({ code: "subscription", retryable: false });
      expect((err as Error).message).toBe(SUBSCRIPTION_TEXT);
      expect((err as Error).message).not.toContain("Access denied");
      expect(ledger.entries).toHaveLength(0);
    }
  });

  it("401 / 402 / 429 / 500 traduits ; enveloppe sans tâches : réponse inattendue", async () => {
    for (const [http, code] of [
      [401, "auth"],
      [402, "balance"],
      [429, "rate_limit"],
      [500, "unavailable"],
    ] as const) {
      const { err } = await failWith({ status: http, json: { status_code: http * 100, tasks: [] } });
      expect(err).toMatchObject({ code });
    }
    expect((await failWith({ status: 200, json: { status_code: 20000 } })).err).toMatchObject({ code: "unexpected" });
    expect((await failWith({ status: 200, json: null })).err).toMatchObject({ code: "unexpected" });
  });

  it("tâche en erreur mais facturée : le coût est quand même enregistré", async () => {
    const { err, ledger } = await failWith(envelope([{ id: "t-2", status_code: 40501, status_message: "Invalid Field", cost: 0.02, result: null }]));
    expect(err).toMatchObject({ code: "invalid_param" });
    expect(ledger.entries).toEqual([expect.objectContaining({ service: "backlinks", costUsd: 0.02, taskId: "t-2" })]);
  });

  it("réseau coupé : erreur réseau réessayable, rien au compteur", async () => {
    const t: Transport = async () => {
      throw new TypeError("fetch failed");
    };
    const { client, ledger } = makeClient(t);
    await expect(client.domainIntersection(PARAMS)).rejects.toMatchObject({ code: "network", retryable: true });
    expect(ledger.entries).toHaveLength(0);
  });

  it("réponse payée mais illisible : message explicite avec le coût, une seule dépense", async () => {
    const t = mockTransport(() => envelope([okTask([{ items: "pas une liste" }], { cost: 0.0525 })]));
    const { client, ledger } = makeClient(t);
    const err = await client.domainIntersection(PARAMS).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "unexpected", retryable: false });
    expect((err as Error).message).toContain("facturé");
    expect((err as Error).message).toContain("0,0525");
    expect((err as Error).message).toMatch(/Inutile de relancer/);
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ costUsd: 0.0525 });
  });

  it("aucun message ne contient d'identifiant", async () => {
    const t = mockTransport(() => ({ status: 401, json: { status_code: 40100, status_message: `bad ${FAKE_LOGIN}`, tasks: [] } }));
    const { client } = makeClient(t);
    const err = (await client.domainIntersection(PARAMS).catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(FAKE_LOGIN);
    expect(err.message).not.toContain(FAKE_PASSWORD);
  });
});

describe("parseBacklinksIntersection (analyse défensive)", () => {
  it("forme méconnaissable : null", () => {
    for (const bad of [null, undefined, 3, "x", [], {}, { items: "x" }, { items: {} }, { total_count: "3" }]) {
      expect(parseBacklinksIntersection(bad)).toBeNull();
    }
  });

  it("liste vide acceptée (items null ou absent avec total numérique)", () => {
    expect(parseBacklinksIntersection({ total_count: 0, items: null })).toEqual({ total: 0, items: [] });
    expect(parseBacklinksIntersection({ total_count: 0 })).toEqual({ total: 0, items: [] });
    expect(parseBacklinksIntersection({ items: [] })).toEqual({ total: 0, items: [] });
  });

  it("champs absents ou mal typés : null, jamais 0 ; total jamais inférieur aux éléments", () => {
    const r = parseBacklinksIntersection({
      total_count: 1,
      items: [
        { domain_intersection: { "1": { target: "a.com", rank: "12", backlinks: null, first_seen: "hier" } } },
        { domain_intersection: { "1": { target: "b.com" } } },
      ],
    });
    expect(r!.total).toBe(2);
    expect(r!.items[0]).toEqual({ domain: "a.com", rank: null, backlinks: null, referringPages: null, firstSeen: null, lostDate: null, spamScore: null });
  });

  it("cible demandée jamais prise pour un domaine source ; replis domain / domain_from ; formes tolérées", () => {
    const r = parseBacklinksIntersection(
      {
        items: [
          { domain_intersection: { "1": { target: "concurrent.ci", domain: "www.Source-1.fr", rank: 300 } } },
          { domain_intersection: { "1": { target: "concurrent.ci" } } },
          { domain_intersection: { "2": { domain_from: "source-2.fr", rank: 200 } } },
          { domain_intersection: [{ target: "source-3.fr" }] },
          { target: "source-4.fr", rank: 50 },
          { domain_intersection: [] },
          null,
          "x",
        ],
      },
      ["https://www.concurrent.ci"],
    );
    expect(r!.items.map((i) => i.domain)).toEqual(["source-1.fr", "source-2.fr", "source-3.fr", "source-4.fr"]);
    expect(r!.items[0]!.rank).toBe(300);
  });

  it("la fixture d'après la documentation est reconnue", () => {
    const r = parseBacklinksIntersection(INTERSECTION_FIXTURE_RESULT, [INTERSECTION_FIXTURE_TARGET]);
    expect(r!.items.map((i) => i.domain)).toEqual(["annuaire-abidjan.ci", "presse-eco.com"]);
  });
});
