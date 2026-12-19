import { describe, expect, it, vi } from "vitest";
import { createGscClient, explainGoogleError, GscPropertyUnavailableError, keywordHistory, parseCredentials, siteSearch, type GscTransport } from "@/lib/gsc";
import { HttpError } from "@/lib/http";
import { createTtlCache } from "@/lib/ttl-cache";

const KEY = "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n";
const CREDS = { client_email: "mission-control@projet.iam.gserviceaccount.com", private_key: KEY, type: "service_account" };
const SA = CREDS.client_email;
const NOW = Date.UTC(2026, 9, 2, 5); // fenêtre 7 j : 23 → 29 sept. (précédente 16 → 22)

describe("clé du compte de service", () => {
  it("accepte le JSON tel quel ou son encodage base64", () => {
    const expected = { clientEmail: SA, privateKey: KEY };
    expect(parseCredentials(JSON.stringify(CREDS))).toEqual(expected);
    expect(parseCredentials(Buffer.from(JSON.stringify(CREDS)).toString("base64"))).toEqual(expected);
  });

  it("rétablit les retours à la ligne d'une clé collée avec des « \\n » littéraux", () => {
    const flat = { ...CREDS, private_key: KEY.replace(/\n/g, "\\n") };
    expect(parseCredentials(JSON.stringify(flat))?.privateKey).toBe(KEY);
  });

  it("vide = non configuré ; illisible = erreur claire sans recopier le contenu", () => {
    expect(parseCredentials(undefined)).toBeNull();
    expect(parseCredentials("   ")).toBeNull();
    for (const bad of ["{pas du json", "bm9uLWpzb24=", JSON.stringify({ client_email: SA })]) {
      expect(() => parseCredentials(bad)).toThrowError(/GSC_CREDENTIALS est illisible : collez la clé JSON/);
    }
    try {
      parseCredentials('{"private_key": "SECRET-DO-NOT-LEAK"');
    } catch (e) {
      expect((e as Error).message).not.toContain("SECRET");
    }
  });
});

describe("messages d'erreur de Google", () => {
  const http = (status: number, error: object = {}) => ({ response: { status, data: { error } }, message: "Request failed" });

  it("API non activée → dit où l'activer", () => {
    const msg = explainGoogleError(http(403, { status: "PERMISSION_DENIED", errors: [{ reason: "accessNotConfigured" }], message: "Google Search Console API has not been used in project 1 before or it is disabled." }), SA);
    expect(msg).toMatch(/Search Console API.*Activer/);
  });

  it("accès refusé à la propriété → donne l'adresse à ajouter", () => {
    const msg = explainGoogleError(http(403, { errors: [{ reason: "forbidden" }], message: "User does not have sufficient permission" }), SA);
    expect(msg).toContain(SA);
    expect(msg).toMatch(/Utilisateurs et autorisations, ajoutez /);
  });

  it("clé refusée, quota, réseau", () => {
    expect(explainGoogleError({ message: "invalid_grant: Invalid JWT Signature." }, SA)).toMatch(/clé du compte de service.*Créez.*mettez-la/);
    expect(explainGoogleError(http(401), SA)).toMatch(/clé du compte de service/);
    expect(explainGoogleError(http(429, { errors: [{ reason: "rateLimitExceeded" }] }), SA)).toMatch(/limite le nombre.*réessayez dans une minute/);
    expect(explainGoogleError({ code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND www.googleapis.com" }, SA)).toMatch(/injoignable/);
    expect(explainGoogleError(http(500), SA)).toBe("Google a répondu une erreur (HTTP 500).");
  });

  it("le client transforme l'erreur en 502 lisible, sans la réponse brute de Google", async () => {
    const client = createGscClient({ clientEmail: SA, privateKey: KEY }, async () => {
      throw { response: { status: 403, data: { error: { errors: [{ reason: "forbidden" }], message: "RAW-GOOGLE-DETAIL" } } }, message: "RAW-GOOGLE-DETAIL" };
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(client.request("GET", "https://x")).rejects.toMatchObject({ status: 502, message: expect.stringContaining(SA) });
    await expect(client.request("GET", "https://x")).rejects.not.toMatchObject({ message: expect.stringContaining("RAW-GOOGLE") });
  });
});

/** Faux Google : renvoie des lignes selon les dimensions demandées, et garde la trace des appels. */
function fakeGoogle(properties = [{ siteUrl: "sc-domain:exemple.com", permissionLevel: "siteOwner" }]) {
  const calls: { method: string; url: string; body?: Record<string, unknown> }[] = [];
  const transport: GscTransport = async (method, url, body) => {
    calls.push({ method, url, body: body as Record<string, unknown> | undefined });
    if (url.endsWith("/sites")) return { siteEntry: properties };
    const b = body as { startDate: string; dimensions?: string[]; dimensionFilterGroups?: unknown };
    const previous = b.startDate === "2026-09-16";
    const dim = b.dimensions?.[0];
    if (!dim) return { rows: [previous ? { clicks: 40, impressions: 800, ctr: 0.05, position: 12 } : { clicks: 60, impressions: 1000, ctr: 0.06, position: 9.5 }] };
    if (dim === "query")
      return { rows: previous ? [{ keys: ["Immobilier Abidjan"], clicks: 5, impressions: 200, ctr: 0.025, position: 7.5 }] : [{ keys: ["immobilier abidjan"], clicks: 20, impressions: 400, ctr: 0.05, position: 4.2 }, { keys: ["villa cocody"], clicks: 3, impressions: 90, ctr: 0.033, position: 11.8 }] };
    if (dim === "page") return { rows: previous ? [] : [{ keys: ["https://exemple.com/tarifs"], clicks: 9, impressions: 300, ctr: 0.03, position: 6 }] };
    if (dim === "date") return { rows: [{ keys: ["2026-09-25"], clicks: 2, impressions: 40, ctr: 0.05, position: 5 }, { keys: ["2026-09-23"], clicks: 1, impressions: 30, ctr: 0.03, position: 6.1 }] };
    return {};
  };
  return { calls, client: createGscClient({ clientEmail: SA, privateKey: KEY }, transport) };
}

describe("propriété refusée ou inconnue", () => {
  const failing = (status?: number) =>
    createGscClient({ clientEmail: SA, privateKey: KEY }, async () => {
      throw Object.assign(new Error("échec"), status ? { response: { status } } : { code: "ETIMEDOUT" });
    });

  it("un refus (403) ou une propriété inconnue (404) se distingue d'une panne, avec le même message et le même statut 502", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const status of [403, 404]) {
      const err = await failing(status).request("GET", "https://exemple.invalid").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(GscPropertyUnavailableError);
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).status).toBe(502);
    }
    const refused = (await failing(403).request("GET", "https://exemple.invalid").catch((e: unknown) => e)) as HttpError;
    expect(refused.message).toContain("Google refuse l'accès à cette propriété");
  });

  it("une panne (500, quota, réseau) reste une erreur ordinaire, à réessayer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const status of [500, 429, undefined]) {
      const err = await failing(status).request("GET", "https://exemple.invalid").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect(err).not.toBeInstanceOf(GscPropertyUnavailableError);
    }
  });

  it("un 403 de quota ou d'API désactivée n'est pas un refus de la propriété", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const reason of ["quotaExceeded", "rateLimitExceeded", "dailyLimitExceeded", "userRateLimitExceeded", "accessNotConfigured"]) {
      const client = createGscClient({ clientEmail: SA, privateKey: KEY }, async () => {
        throw { response: { status: 403, data: { error: { errors: [{ reason }], message: "détail" } } }, message: "détail" };
      });
      const err = await client.request("GET", "https://exemple.invalid").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect(err).not.toBeInstanceOf(GscPropertyUnavailableError);
    }
  });
});

describe("mots-clés et pages", () => {
  it("assemble totaux, requêtes et pages avec la période précédente", async () => {
    const { client, calls } = fakeGoogle();
    const out = await siteSearch(client, "www.exemple.com", "7d", NOW, createTtlCache());
    if (!("status" in out) || out.status !== "ok") throw new Error("réponse inattendue");

    expect(out.property).toBe("sc-domain:exemple.com");
    expect(out.period).toEqual({ start: "2026-09-23", end: "2026-09-29" });
    expect(out.totals.clicks).toBe(60);
    expect(out.previous.position).toBe(12);
    // « immobilier abidjan » retrouvé malgré la différence de casse ; « villa cocody » est nouveau.
    expect(out.queries[0]).toMatchObject({ key: "immobilier abidjan", clicks: 20, position: 4.2, prev: { position: 7.5, clicks: 5 } });
    expect(out.queries[1]).toMatchObject({ key: "villa cocody", prev: null });
    expect(out.pages[0]).toMatchObject({ key: "https://exemple.com/tarifs", prev: null });
    expect(out.fetchedAt).toMatch(/^\d{4}-/);

    // L'adresse de la propriété est encodée, la lecture est en POST, les 2 périodes sont demandées.
    const queryCall = calls.find((c) => c.method === "POST")!;
    expect(queryCall.url).toBe("https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexemple.com/searchAnalytics/query");
    const starts = new Set(calls.filter((c) => c.body).map((c) => c.body!.startDate));
    expect(starts).toEqual(new Set(["2026-09-23", "2026-09-16"]));
  });

  it("une propriété sans aucune donnée ne plante pas (Google omet « rows »)", async () => {
    const client = createGscClient({ clientEmail: SA, privateKey: KEY }, async (_m, url) => (url.endsWith("/sites") ? { siteEntry: [{ siteUrl: "sc-domain:exemple.com" }] } : {}));
    const out = await siteSearch(client, "exemple.com", "30d", NOW, createTtlCache());
    expect(out).toMatchObject({ status: "ok", totals: { clicks: 0, impressions: 0, position: 0 }, queries: [], pages: [] });
  });

  it("explique quoi faire quand le site n'a pas de propriété (et ce que le compte voit déjà)", async () => {
    const { client } = fakeGoogle([{ siteUrl: "sc-domain:autre.com", permissionLevel: "siteOwner" }]);
    expect(await siteSearch(client, "exemple.com", "7d", NOW, createTtlCache())).toEqual({
      configured: true,
      status: "no-property",
      serviceAccount: SA,
      domain: "exemple.com",
      visibleProperties: ["sc-domain:autre.com"],
    });
  });

  it("site sans domaine dans Umami : le dit, sans appeler Google", async () => {
    const { client, calls } = fakeGoogle();
    expect(await siteSearch(client, "  ", "7d", NOW, createTtlCache())).toMatchObject({ status: "no-domain" });
    expect(calls).toHaveLength(0);
  });

  it("met en cache : un deuxième appel identique ne rappelle pas Google", async () => {
    const { client, calls } = fakeGoogle();
    const cache = createTtlCache();
    await siteSearch(client, "exemple.com", "7d", NOW, cache);
    const n = calls.length;
    await siteSearch(client, "exemple.com", "7d", NOW, cache);
    expect(calls).toHaveLength(n);
  });

  it("évolution d'un mot-clé : filtre exact sur la requête, points triés par date", async () => {
    const { client, calls } = fakeGoogle();
    const out = await keywordHistory(client, "exemple.com", "immobilier abidjan", "7d", NOW, createTtlCache());
    if (!("points" in out)) throw new Error("réponse inattendue");
    expect(out.points.map((p) => p.date)).toEqual(["2026-09-23", "2026-09-25"]);
    expect(out.points[1]).toEqual({ date: "2026-09-25", clicks: 2, impressions: 40, position: 5 });
    const body = calls.find((c) => c.method === "POST")!.body!;
    expect(body.dimensions).toEqual(["date"]);
    expect(body.dimensionFilterGroups).toEqual([{ groupType: "and", filters: [{ dimension: "query", operator: "equals", expression: "immobilier abidjan" }] }]);
  });
});
