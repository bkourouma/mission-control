import { afterEach, describe, expect, it, vi } from "vitest";
import { GA4_ORGANIC_DEFINITION, createGa4Client, explainGa4Error, fetchOrganicLandingPages, organicDimensionFilter, type Ga4Transport } from "@/lib/seo/ga4";

const KEY = "-----BEGIN PRIVATE KEY-----\nSECRET-DO-NOT-LEAK\n-----END PRIVATE KEY-----\n";
const SA = "mission-control@projet.iam.gserviceaccount.com";
const RANGE = { from: "2026-10-01", to: "2026-10-07" };

const row = (date: string, page: string, sessions: unknown, keyEvents: unknown) => ({ dimensionValues: [{ value: date }, { value: page }], metricValues: [{ value: sessions }, { value: keyEvents }] });

/** Faux transport : garde les requêtes et rend les réponses dans l'ordre. */
function fake(...responses: unknown[]) {
  const calls: { method: string; url: string; body: Record<string, unknown> }[] = [];
  const transport: Ga4Transport = async (method, url, body) => {
    calls.push({ method, url, body: body as Record<string, unknown> });
    return responses[Math.min(calls.length - 1, responses.length - 1)];
  };
  return { calls, client: createGa4Client({ clientEmail: SA, privateKey: KEY }, transport) };
}

afterEach(() => vi.restoreAllMocks());

describe("définition du trafic organique", () => {
  it("par défaut : canal « Organic Search » (tous les moteurs de recherche)", () => {
    expect(GA4_ORGANIC_DEFINITION).toBe("ORGANIC_SEARCH_CHANNEL");
    expect(organicDimensionFilter()).toEqual({
      filter: { fieldName: "sessionDefaultChannelGroup", stringFilter: { matchType: "EXACT", value: "Organic Search", caseSensitive: false } },
    });
  });

  it("autre option disponible : Google uniquement (source google ET support organic)", () => {
    const filter = organicDimensionFilter("GOOGLE_ORGANIC") as { andGroup: { expressions: { filter: { fieldName: string; stringFilter: { value: string; matchType: string } } }[] } };
    expect(filter.andGroup.expressions.map((e) => [e.filter.fieldName, e.filter.stringFilter.value, e.filter.stringFilter.matchType])).toEqual([
      ["sessionSource", "google", "EXACT"],
      ["sessionMedium", "organic", "EXACT"],
    ]);
  });
});

describe("requête envoyée à GA4", () => {
  it("POST runReport avec dimensions, métriques, plage et filtre organique", async () => {
    const { calls, client } = fake({ rows: [], rowCount: 0 });
    await fetchOrganicLandingPages(client, "123456789", RANGE);
    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://analyticsdata.googleapis.com/v1beta/properties/123456789:runReport");
    expect(calls[0].body).toMatchObject({
      dateRanges: [{ startDate: "2026-10-01", endDate: "2026-10-07" }],
      dimensions: [{ name: "date" }, { name: "landingPage" }],
      metrics: [{ name: "sessions" }, { name: "keyEvents" }],
      dimensionFilter: { filter: { fieldName: "sessionDefaultChannelGroup", stringFilter: { matchType: "EXACT", value: "Organic Search", caseSensitive: false } } },
      limit: 100000,
      offset: 0,
    });
  });

  it("le filtre suit la définition demandée", async () => {
    for (const definition of ["GOOGLE_ORGANIC", "ORGANIC_SEARCH_CHANNEL"] as const) {
      const { calls, client } = fake({ rows: [] });
      await fetchOrganicLandingPages(client, "1", RANGE, { definition });
      expect(calls[0].body.dimensionFilter).toEqual(organicDimensionFilter(definition));
    }
  });

  it("la définition GOOGLE_ORGANIC passée explicitement envoie le filtre source + support", async () => {
    const { calls, client } = fake({ rows: [] });
    await fetchOrganicLandingPages(client, "1", RANGE, { definition: "GOOGLE_ORGANIC" });
    expect(calls[0].body.dimensionFilter).toEqual(organicDimensionFilter("GOOGLE_ORGANIC"));
    expect(JSON.stringify(calls[0].body.dimensionFilter)).toContain("sessionSource");
    expect(JSON.stringify(calls[0].body.dimensionFilter)).not.toContain("sessionDefaultChannelGroup");
  });

  it("refuse un identifiant de propriété non numérique, sans appeler Google", async () => {
    const { calls, client } = fake({ rows: [] });
    for (const bad of ["", "G-ABC123", "123/../456", "12 34", "properties/123"]) {
      await expect(fetchOrganicLandingPages(client, bad, RANGE)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Identifiant de propriété GA4 invalide/) });
    }
    expect(calls).toHaveLength(0);
  });
});

describe("lecture de la réponse", () => {
  it("convertit les dates, lit les nombres en chaînes et garde les conversions décimales", async () => {
    const { client } = fake({ rowCount: 3, rows: [row("20261002", "/tarifs", "12", "1.5"), row("20261001", "/", 7, 0), row("20261001", "(not set)", "3", "0")] });
    expect(await fetchOrganicLandingPages(client, "42", RANGE)).toEqual([
      { date: "2026-10-01", landingPage: "(not set)", sessions: 3, conversions: 0 },
      { date: "2026-10-01", landingPage: "/", sessions: 7, conversions: 0 },
      { date: "2026-10-02", landingPage: "/tarifs", sessions: 12, conversions: 1.5 },
    ]);
  });

  it("ignore les lignes invalides et additionne les doublons", async () => {
    const { client } = fake({
      rows: [
        row("20261001", "/a", "2", "0.5"),
        row("20261001", "/a", "3", "1"),
        row("2026-10-01", "/b", "1", "0"), // mauvais format de date
        row("20261301", "/c", "1", "0"), // date impossible
        row("20261001", "", "1", "0"), // page vide
        row("20261001", "/d", "abc", "0"), // nombre illisible
        row("20261001", "/e", "-4", "0"), // négatif
        { dimensionValues: [{ value: "20261001" }], metricValues: [] }, // incomplète
      ],
    });
    expect(await fetchOrganicLandingPages(client, "42", RANGE)).toEqual([{ date: "2026-10-01", landingPage: "/a", sessions: 5, conversions: 1.5 }]);
  });

  it("pagine jusqu'à rowCount avec limit et offset", async () => {
    const { calls, client } = fake(
      { rowCount: "5", rows: [row("20261001", "/a", "1", "0"), row("20261001", "/b", "1", "0")] },
      { rowCount: "5", rows: [row("20261001", "/c", "1", "0"), row("20261001", "/d", "1", "0")] },
      { rowCount: "5", rows: [row("20261001", "/e", "1", "0")] },
    );
    const out = await fetchOrganicLandingPages(client, "42", RANGE, { pageSize: 2 });
    expect(out.map((r) => r.landingPage)).toEqual(["/a", "/b", "/c", "/d", "/e"]);
    expect(calls.map((c) => [c.body.limit, c.body.offset])).toEqual([
      [2, 0],
      [2, 2],
      [2, 4],
    ]);
  });

  it("une réponse vide ne boucle pas", async () => {
    const { calls, client } = fake({ rowCount: 10, rows: [] });
    expect(await fetchOrganicLandingPages(client, "42", RANGE, { pageSize: 2 })).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});

describe("erreurs de Google", () => {
  const http = (status: number, error: object = {}) => ({ response: { status, data: { error } }, message: "Request failed" });

  it("API non activée → dit où l'activer", () => {
    const msg = explainGa4Error(http(403, { status: "PERMISSION_DENIED", errors: [{ reason: "accessNotConfigured" }], message: "Google Analytics Data API has not been used in project 1 before or it is disabled." }), SA);
    expect(msg).toMatch(/Google Analytics Data API.*Activer/);
  });

  it("accès refusé à la propriété → donne l'adresse à ajouter comme lecteur (vouvoiement)", () => {
    const msg = explainGa4Error(http(403, { errors: [{ reason: "forbidden" }], message: "User does not have sufficient permissions for this property." }), SA);
    expect(msg).toContain(SA);
    expect(msg).toMatch(/Gestion des accès à la propriété/);
    expect(msg).toMatch(/Lecteur/);
    expect(msg).toMatch(/ajoutez/);
    expect(msg).not.toMatch(/ajoute /);
  });

  it("propriété inconnue, clé refusée, quota, réseau", () => {
    expect(explainGa4Error(http(400, { message: "Property not found" }), SA)).toMatch(/identifiant de propriété GA4/);
    expect(explainGa4Error({ message: "invalid_grant: Invalid JWT Signature." }, SA)).toMatch(/clé du compte de service/);
    expect(explainGa4Error(http(429, { errors: [{ reason: "rateLimitExceeded" }] }), SA)).toMatch(/limite le nombre/);
    expect(explainGa4Error({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND analyticsdata.googleapis.com" }, SA)).toMatch(/injoignable/);
  });

  it("le client transforme l'erreur en 502 lisible, sans clé ni réponse brute, ni dans les logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = createGa4Client({ clientEmail: SA, privateKey: KEY }, async () => {
      throw { response: { status: 403, data: { error: { errors: [{ reason: "forbidden" }], message: "RAW-GOOGLE-DETAIL" } } }, message: `RAW-GOOGLE-DETAIL ${KEY}` };
    });
    const err = await fetchOrganicLandingPages(client, "42", RANGE).catch((e) => e);
    expect(err).toMatchObject({ status: 502 });
    expect(err.message).toContain(SA);
    for (const text of [err.message, JSON.stringify(log.mock.calls)]) {
      expect(text).not.toContain("RAW-GOOGLE-DETAIL");
      expect(text).not.toContain("SECRET-DO-NOT-LEAK");
    }
  });
});
