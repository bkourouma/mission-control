import { describe, expect, it, vi } from "vitest";
import { findBestLocationMatch, resolveLocationCodeForCity } from "./locations";
import {
  DataForSeoApiError,
  DataForSeoNotConfiguredError,
  createDataForSeoClient,
  createFetchTransport,
  createMemorySpendLedger,
  estimateLabsCost,
  estimateSerpTasksCost,
  getSpendStatus,
  hostMatchesDomain,
  isDataForSeoConfigured,
  languageCodeFor,
  loadCredentials,
  locationCodeForCountry,
  monthKey,
  normalizeDomain,
  translateApiError,
  tryCreateDataForSeoClient,
} from "./index";
import { FAKE_LOGIN, FAKE_PASSWORD, envelope, makeClient, mockTransport, okTask } from "./test-helpers";

describe("identifiants et configuration", () => {
  it("loadCredentials renvoie null si l'un manque ou est vide", () => {
    expect(loadCredentials({})).toBeNull();
    expect(loadCredentials({ DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "  " })).toBeNull();
    expect(loadCredentials({ DATAFORSEO_LOGIN: "", DATAFORSEO_PASSWORD: "b" })).toBeNull();
    expect(loadCredentials({ DATAFORSEO_LOGIN: " a ", DATAFORSEO_PASSWORD: "b" })).toEqual({ login: "a", password: "b" });
    expect(isDataForSeoConfigured({ DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" })).toBe(true);
    expect(isDataForSeoConfigured({})).toBe(false);
  });

  it("estimateurs de coût", () => {
    expect(estimateSerpTasksCost(1, 100)).toBe(0.006);
    expect(estimateSerpTasksCost(1, 11)).toBe(0.0012);
    expect(estimateSerpTasksCost(250)).toBe(1.5);
    expect(estimateLabsCost(100)).toBe(0.024);
    expect(estimateLabsCost(0)).toBe(0.012);
  });

  it("monthKey en UTC", () => {
    expect(monthKey(new Date("2026-10-31T23:59:59Z"))).toBe("2026-10");
    expect(monthKey(new Date("2026-11-01T00:00:00Z"))).toBe("2026-11");
  });

  it("non configuré : la fabrique lève, tryCreate renvoie null, le compteur reste lisible", async () => {
    const ledger = createMemorySpendLedger();
    expect(() => createDataForSeoClient({ env: {}, ledger })).toThrow(DataForSeoNotConfiguredError);
    expect(tryCreateDataForSeoClient({ env: {}, ledger })).toBeNull();
    const status = await getSpendStatus({ ledger, env: {}, now: () => new Date("2026-10-21T00:00:00Z") });
    expect(status).toMatchObject({ configured: false, spentUsd: 0, capUsd: 50, remainingUsd: 50, paused: false, month: "2026-10" });
  });

  it("avec identifiants ou avec un transport injecté, le client se crée", () => {
    const ledger = createMemorySpendLedger();
    const env = { DATAFORSEO_LOGIN: FAKE_LOGIN, DATAFORSEO_PASSWORD: FAKE_PASSWORD };
    expect(tryCreateDataForSeoClient({ env, ledger })).not.toBeNull();
    expect(tryCreateDataForSeoClient({ env: {}, ledger, transport: mockTransport(() => envelope([])) })).not.toBeNull();
  });

  it("getSpendStatus : en pause quand le plafond est atteint", async () => {
    const at = new Date("2026-10-05T00:00:00Z");
    const ledger = createMemorySpendLedger([{ service: "x", costUsd: 50, at }]);
    const status = await getSpendStatus({ ledger, now: () => new Date("2026-10-21T00:00:00Z") });
    expect(status.paused).toBe(true);
    expect(status.remainingUsd).toBe(0);
    expect((await getSpendStatus({ ledger, capUsd: 60, now: () => at })).paused).toBe(false);
  });
});

describe("transport par défaut (fetch factice)", () => {
  it("envoie l'en-tête Authorization Basic exact, le corps JSON et lit la réponse", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status_code: 20000 }), { status: 200 }));
    const transport = createFetchTransport({ login: "jean", password: "motdepasse" }, fetchMock);
    const res = await transport({ method: "POST", path: "/serp/google/organic/task_post", body: [{ a: 1 }] });
    expect(res).toEqual({ status: 200, json: { status_code: 20000 } });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.dataforseo.com/v3/serp/google/organic/task_post");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("jean:motdepasse").toString("base64")}`);
    expect((init.headers as Record<string, string>).Authorization).toBe("Basic amVhbjptb3RkZXBhc3Nl");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify([{ a: 1 }]));
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("GET sans corps ; réponse non JSON -> json null", async () => {
    const fetchMock = vi.fn(async () => new Response("pas du json", { status: 502 }));
    const transport = createFetchTransport({ login: "a", password: "b" }, fetchMock);
    const res = await transport({ method: "GET", path: "/serp/google/organic/tasks_ready" });
    expect(res).toEqual({ status: 502, json: null });
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body).toBeUndefined();
  });

  it("erreur réseau et délai : messages français sans identifiants", async () => {
    const credentials = { login: FAKE_LOGIN, password: FAKE_PASSWORD };
    const net = createFetchTransport(credentials, async () => {
      throw new Error(`connect ECONNREFUSED ${FAKE_LOGIN}`);
    });
    const err = await net({ method: "GET", path: "/x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataForSeoApiError);
    expect((err as DataForSeoApiError).code).toBe("network");
    expect((err as Error).message).not.toContain(FAKE_LOGIN);
    const timeout = createFetchTransport(credentials, async () => {
      throw Object.assign(new Error("t"), { name: "TimeoutError" });
    });
    expect(((await timeout({ method: "GET", path: "/x" }).catch((e: unknown) => e)) as DataForSeoApiError).code).toBe("timeout");
  });
});

describe("domaines", () => {
  it("normalizeDomain", () => {
    expect(normalizeDomain("https://WWW.Exemple.com/page?x=1")).toBe("exemple.com");
    expect(normalizeDomain("blog.exemple.com:8080")).toBe("blog.exemple.com");
    expect(normalizeDomain("")).toBe("");
    expect(normalizeDomain(null)).toBe("");
  });
  it("hostMatchesDomain : www, casse, sous-domaines, pas de faux positif", () => {
    expect(hostMatchesDomain("www.Exemple.com", "exemple.com")).toBe(true);
    expect(hostMatchesDomain("blog.exemple.com", "https://exemple.com")).toBe(true);
    expect(hostMatchesDomain("autreexemple.com", "exemple.com")).toBe(false);
    expect(hostMatchesDomain("exemple.com.evil.io", "exemple.com")).toBe(false);
    expect(hostMatchesDomain("", "exemple.com")).toBe(false);
  });
});

describe("lieux et langues", () => {
  it("table statique", () => {
    expect(locationCodeForCountry("CI")).toBe(2384);
    expect(locationCodeForCountry("fr")).toBe(2250);
    expect(locationCodeForCountry("zz")).toBeUndefined();
    expect(locationCodeForCountry(null)).toBeUndefined();
    expect(languageCodeFor("fr-CI")).toBe("fr");
    expect(languageCodeFor("EN_us")).toBe("en");
    expect(languageCodeFor(undefined)).toBe("fr");
  });

  it("locations.list (gratuit, rien d'enregistré)", async () => {
    const t = mockTransport(() =>
      envelope([
        okTask(
          [
            { location_code: 2384, location_name: "Ivory Coast", country_iso_code: "CI", location_type: "Country" },
            { location_name: "sans code" },
          ],
          { cost: 0 },
        ),
      ]),
    );
    const { client, ledger } = makeClient(t);
    const list = await client.locations.list("CI");
    expect(list).toEqual([{ code: 2384, name: "Ivory Coast", countryIso: "CI", type: "Country" }]);
    expect(t.calls[0]).toMatchObject({ method: "GET", path: "/serp/google/locations/ci" });
    expect(ledger.entries).toHaveLength(0);
  });

  it("findBestLocationMatch et resolveLocationCodeForCity privilégient la ville exacte", async () => {
    const locations = [
      { code: 20001, name: "Abidjan Autonomous District,Ivory Coast", countryIso: "CI", type: "Region" },
      { code: 1003596, name: "Abidjan,Lagunes,Ivory Coast", countryIso: "CI", type: "City" },
      { code: 2384, name: "Ivory Coast", countryIso: "CI", type: "Country" },
    ];
    expect(findBestLocationMatch(locations, "abidjan")?.code).toBe(1003596);
    expect(findBestLocationMatch(locations, "inconnu")).toBeNull();
    const resolved = await resolveLocationCodeForCity({ list: async () => locations }, "ci", "Abidjan");
    expect(resolved?.code).toBe(1003596);
  });
});

describe("traduction des erreurs", () => {
  const secrets = [FAKE_LOGIN, FAKE_PASSWORD, "11111111-aaaa-bbbb-cccc-000000000001"];
  const expectClean = (e: unknown) => {
    for (const s of secrets) expect((e as Error).message).not.toContain(s);
  };

  it.each([
    [401, undefined, "auth", false],
    [200, 40101, "auth", false],
    [402, undefined, "balance", false],
    [200, 40200, "balance", false],
    [429, undefined, "rate_limit", true],
    [200, 40202, "rate_limit", true],
    [503, undefined, "unavailable", true],
    [200, 50000, "unavailable", true],
    [200, 40501, "invalid_param", false],
    [200, 40400, "not_found", false],
    [200, 40999, "unknown", false],
  ])("HTTP %s / code %s -> %s", async (http, code, expected, retryable) => {
    const t = mockTransport(() => ({
      status: http,
      json: { status_code: code ?? http, status_message: `secret ${FAKE_LOGIN} 11111111-aaaa-bbbb-cccc-000000000001`, tasks: [] },
    }));
    const { client } = makeClient(t);
    const err = await client.serp.listReady().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DataForSeoApiError);
    expect((err as DataForSeoApiError).code).toBe(expected);
    expect((err as DataForSeoApiError).retryable).toBe(retryable);
    expectClean(err);
  });

  it("tâche en erreur : traduite sans identifiant de tâche", async () => {
    const t = mockTransport(() => envelope([{ id: secrets[2], status_code: 40501, status_message: "Invalid Field", cost: 0, result: null }]));
    const { client } = makeClient(t);
    const err = await client.serp.getTask(secrets[2]!).catch((e: unknown) => e);
    expect((err as DataForSeoApiError).code).toBe("invalid_param");
    expectClean(err);
  });

  it("réponse inattendue", async () => {
    for (const json of [null, "texte", { status_code: 20000 }, { status_code: 20000, tasks: [] }, { tasks: [] }]) {
      const { client } = makeClient(mockTransport(() => ({ status: 200, json })));
      const err = await client.serp.getTask("abc").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(DataForSeoApiError);
      expect((err as DataForSeoApiError).code).toBe("unexpected");
      expect((err as Error).message).toContain("Réponse DataForSEO inattendue");
    }
  });

  it("une exception du transport devient une erreur réseau sans détail", async () => {
    const { client } = makeClient(
      mockTransport(() => {
        throw new Error(`boom ${FAKE_PASSWORD}`);
      }),
    );
    const err = await client.serp.listReady().catch((e: unknown) => e);
    expect((err as DataForSeoApiError).code).toBe("network");
    expectClean(err);
  });

  it("translateApiError : code interne prioritaire sur le statut HTTP", () => {
    expect(translateApiError(200, 40100).code).toBe("auth");
    expect(translateApiError(500, null).retryable).toBe(true);
  });
});
