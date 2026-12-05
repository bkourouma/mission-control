import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { envelope, makeClient, mockTransport, okTask } from "@/lib/dataforseo/test-helpers";
import { createMemoryLabsCache, type LabsDeps, type LabsSite } from "@/lib/seo/competitors-labs";
import { SERP_GAP_NO_COMPETITOR_MESSAGE } from "@/lib/seo/competitors-gap";

const loadLabsSite = vi.fn();
const defaultLabsDeps = vi.fn();

// Le service réel tourne ; seuls la lecture du site et les dépendances (base, client) sont remplacées.
vi.mock("@/lib/seo/competitors-labs", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/competitors-labs")>();
  return { ...original, loadLabsSite: (...a: unknown[]) => loadLabsSite(...a), defaultLabsDeps: () => defaultLabsDeps() };
});

// L'historique mensuel est simulé : ces tests ne touchent aucune base (voir competitors-history.integration.test.ts).
const recordCompetitorSnapshot = vi.fn();
vi.mock("@/lib/seo/competitors-history", () => ({ recordCompetitorSnapshot: (...a: unknown[]) => recordCompetitorSnapshot(...a) }));

// L'écart gratuit lit la base (relevés) : sa lecture est simulée ici, son calcul est testé dans competitors-gap.test.ts.
const loadSerpGap = vi.fn();
vi.mock("@/lib/seo/competitors-data", () => ({ loadSerpGap: (...a: unknown[]) => loadSerpGap(...a) }));

import { GET as getDomaine, POST as postDomaine } from "./domaine/route";
import { GET as getEcart, POST as postEcart } from "./ecart/route";
import { GET as getReleves } from "./ecart/releves/route";

const SITE: LabsSite = { id: "s1", domain: "site.com", locationCode: 2384, languageCode: "fr", archivedAt: null };
const ctx = { params: Promise.resolve({ siteId: "s1" }) } as never;
const BASE = "http://localhost/api/seo/s1/concurrents";
const post = (path: string, body: unknown) => new Request(`${BASE}/${path}`, { method: "POST", body: JSON.stringify(body) });

const kd = (keyword: string, volume: number) => ({ keyword, keyword_info: { search_volume: volume }, keyword_properties: {}, search_intent_info: {} });

function setup(site: LabsSite = SITE) {
  const t = mockTransport((req) => {
    if (req.path.endsWith("domain_rank_overview/live")) return envelope([okTask([{ items: [{ metrics: { organic: { count: 10, etv: 5 } } }] }], { cost: 0.0121 })]);
    const first = (req.body as Array<Record<string, unknown>> | undefined)?.[0];
    if (req.path.endsWith("ranked_keywords/live") && first?.item_types) {
      // Écart : un appel par domaine (site.com 3e, a.com 1er sur « seo »), aucun mot-clé pour les autres.
      const rank = ({ "site.com": 3, "a.com": 1 } as Record<string, number>)[String(first.target)];
      const items = rank ? [{ keyword_data: kd("seo", 100), ranked_serp_element: { serp_item: { rank_group: rank, url: `https://${String(first.target)}/` } } }] : [];
      return envelope([okTask([{ total_count: items.length, items }], { cost: 0.072 })]);
    }
    if (req.path.endsWith("ranked_keywords/live")) {
      return envelope([
        okTask([{ total_count: 1, items: [{ keyword_data: kd("seo", 10), ranked_serp_element: { serp_item: { rank_group: 2, url: "https://x.com/", etv: 3 } } }] }], { cost: 0.024 }),
      ]);
    }
    return envelope([
      okTask([{ total_count: 1, items: [{ keyword_data: kd("seo", 100), intersection_result: { "1": { rank_group: 3 }, "2": { rank_group: 1 } } }] }], { cost: 0.072 }),
    ]);
  });
  const ledger = createMemorySpendLedger();
  const { client } = makeClient(t, { ledger });
  const deps: LabsDeps = { client, cache: createMemoryLabsCache(), ledger, now: () => new Date("2026-10-21T10:00:00Z") };
  loadLabsSite.mockResolvedValue(site);
  defaultLabsDeps.mockReturnValue(deps);
  return { t, deps };
}

beforeEach(() => {
  vi.clearAllMocks();
  recordCompetitorSnapshot.mockResolvedValue(true);
});

describe("/concurrents/domaine", () => {
  it("GET : enveloppe avec estimation, aucun appel facturé", async () => {
    const { t } = setup();
    const res = await getDomaine(new Request(`${BASE}/domaine?domaine=Exemple.com`), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const json = await res.json();
    expect(Object.keys(json).sort()).toEqual(["chargedUsd", "collectedAt", "data", "estimateParts", "estimateUsd", "expiresAt", "fresh", "message", "spend", "status"]);
    expect(json).toMatchObject({ status: "needs_call", data: null, estimateUsd: 0.03612, chargedUsd: null });
    expect(t.calls).toHaveLength(0);
  });

  it("GET : domaine manquant ou invalide = 400 en français", async () => {
    setup();
    const a = await getDomaine(new Request(`${BASE}/domaine`), ctx);
    expect(a.status).toBe(400);
    expect((await a.json()).error).toContain("Indiquez le domaine");
    const b = await getDomaine(new Request(`${BASE}/domaine?domaine=pas%20valide`), ctx);
    expect(b.status).toBe(400);
  });

  it("POST : exécute, puis un second POST est servi par le cache ; actualiser relance (après 5 minutes)", async () => {
    const { t, deps } = setup();
    const res = await postDomaine(post("domaine", { domaine: "exemple.com" }), ctx);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ status: "ready", fresh: true, chargedUsd: 0.0361 });
    expect(json.data).toMatchObject({ domain: "exemple.com", organicKeywords: 10 });
    expect(t.calls).toHaveLength(2);
    const again = await (await postDomaine(post("domaine", { domaine: "exemple.com" }), ctx)).json();
    expect(again).toMatchObject({ status: "ready", chargedUsd: null });
    expect(t.calls).toHaveLength(2);
    // Actualiser juste après l'appel ne refacture rien (cache de moins de 5 minutes) ; au-delà, l'appel est relancé.
    await postDomaine(post("domaine", { domaine: "exemple.com", actualiser: true }), ctx);
    expect(t.calls).toHaveLength(2);
    deps.now = () => new Date("2026-10-21T10:10:00Z");
    await postDomaine(post("domaine", { domaine: "exemple.com", actualiser: true }), ctx);
    expect(t.calls).toHaveLength(4);
  });

  it("POST puis GET : l'instantané du mois est enregistré avec la date de collecte ; sans données, aucun appel", async () => {
    setup();
    const sans = await getDomaine(new Request(`${BASE}/domaine?domaine=exemple.com`), ctx);
    expect((await sans.json()).data).toBeNull();
    expect(recordCompetitorSnapshot).not.toHaveBeenCalled();

    const json = await (await postDomaine(post("domaine", { domaine: "Exemple.com" }), ctx)).json();
    expect(recordCompetitorSnapshot).toHaveBeenCalledTimes(1);
    expect(recordCompetitorSnapshot).toHaveBeenCalledWith({ siteId: "s1", domain: "exemple.com", data: json.data, collectedAt: json.collectedAt });

    await getDomaine(new Request(`${BASE}/domaine?domaine=exemple.com`), ctx);
    expect(recordCompetitorSnapshot).toHaveBeenCalledTimes(2);
  });

  it("une panne de l'historique n'empêche pas la lecture", async () => {
    setup();
    recordCompetitorSnapshot.mockRejectedValue(new Error("base indisponible"));
    const res = await postDomaine(post("domaine", { domaine: "exemple.com" }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("ready");
  });

  it("POST : site archivé = 400 (GET reste autorisé), corps invalide = 400, site inconnu = 404, aucun appel", async () => {
    const { t } = setup({ ...SITE, archivedAt: new Date() });
    const archive = await postDomaine(post("domaine", { domaine: "exemple.com" }), ctx);
    expect(archive.status).toBe(400);
    expect((await archive.json()).error).toContain("Ce site est archivé");
    expect((await getDomaine(new Request(`${BASE}/domaine?domaine=exemple.com`), ctx)).status).toBe(200);
    loadLabsSite.mockResolvedValue(SITE);
    expect((await postDomaine(post("domaine", { domaine: "" }), ctx)).status).toBe(400);
    expect((await postDomaine(new Request(`${BASE}/domaine`, { method: "POST", body: "pas du json" }), ctx)).status).toBe(400);
    loadLabsSite.mockRejectedValue(new HttpError(404, "Site introuvable."));
    const inconnu = await postDomaine(post("domaine", { domaine: "exemple.com" }), ctx);
    expect(inconnu.status).toBe(404);
    expect(t.calls).toHaveLength(0);
  });
});

describe("/concurrents/ecart", () => {
  it("GET : enveloppe avec estimation (500 mots-clés par domaine, 3 domaines = 0,216 $), jamais d'appel", async () => {
    const { t } = setup();
    const res = await getEcart(new Request(`${BASE}/ecart?concurrents=a.com,b.com&limite=500`), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "needs_call", data: null, estimateUsd: 0.216 });
    expect(t.calls).toHaveLength(0);
  });

  it("POST : écart calculé, catégories et compteurs ; la lecture GET suivante est prête", async () => {
    const { t } = setup();
    const res = await postEcart(post("ecart", { concurrents: ["a.com"], limite: 500 }), ctx);
    const json = await res.json();
    expect(json.status).toBe("ready");
    expect(json.chargedUsd).toBe(0.144);
    expect(json.data).toMatchObject({ site: "site.com", competitors: ["a.com"], limit: 500, returned: 1, source: "labs" });
    expect(json.data.rows[0]).toMatchObject({ keyword: "seo", positions: { "site.com": 3, "a.com": 1 }, categories: ["shared", "weak"] });
    const get = await (await getEcart(new Request(`${BASE}/ecart?concurrents=a.com&limite=500`), ctx)).json();
    expect(get.status).toBe("ready");
    expect(t.calls).toHaveLength(2);
    expect(t.calls.every((c) => c.path.endsWith("ranked_keywords/live"))).toBe(true);
  });

  it("validation : 400 pour 0 ou 6 concurrents, le site lui-même, une limite hors liste", async () => {
    const { t } = setup();
    for (const body of [
      { concurrents: [], limite: 500 },
      { concurrents: ["a.com", "b.com", "c.com", "d.com", "e.com", "f.com"], limite: 500 },
      { concurrents: ["site.com"], limite: 500 },
      { concurrents: ["a.com"], limite: 250 },
    ]) {
      const res = await postEcart(post("ecart", body), ctx);
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect((await getEcart(new Request(`${BASE}/ecart?limite=500`), ctx)).status).toBe(400);
    expect(t.calls).toHaveLength(0);
  });

  it("site archivé : POST refusé, GET autorisé", async () => {
    const { t } = setup({ ...SITE, archivedAt: new Date() });
    const res = await postEcart(post("ecart", { concurrents: ["a.com"], limite: 500 }), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Ce site est archivé");
    expect((await getEcart(new Request(`${BASE}/ecart?concurrents=a.com`), ctx)).status).toBe(200);
    expect(t.calls).toHaveLength(0);
  });

  it("erreur DataForSEO : 502 avec un message seul, sans identifiant ni trace", async () => {
    const { deps } = setup();
    const refus = makeClient(mockTransport(() => envelope([], 40100, 401)), { ledger: deps.ledger }).client;
    defaultLabsDeps.mockReturnValue({ ...deps, client: refus });
    const res = await postEcart(post("ecart", { concurrents: ["a.com"], limite: 500 }), ctx);
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(Object.keys(json)).toEqual(["error"]);
    expect(json.error).not.toMatch(/login-secret|mot-de-passe|stack| at /);
  });

  it("paramètre refusé par DataForSEO : 400 qui nomme le paramètre, sans le texte brut ni l'identifiant de tâche", async () => {
    const { deps } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const refus = makeClient(
      mockTransport(() => envelope([{ id: "11111111-aaaa-bbbb-cccc-000000000009", status_code: 40501, status_message: "Invalid Field: 'language_code'.", cost: 0, result: null }])),
      { ledger: deps.ledger },
    ).client;
    defaultLabsDeps.mockReturnValue({ ...deps, client: refus });
    const res = await postEcart(post("ecart", { concurrents: ["a.com"], limite: 500 }), ctx);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json).toEqual({ error: "DataForSEO a refusé le paramètre « language_code » (langue) de la requête." });
    // Journal serveur : code et texte d'état DataForSEO (nettoyés).
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[concurrents-labs]"), expect.objectContaining({ apiCode: 40501, apiStatusMessage: "Invalid Field: 'language_code'." }));
    warn.mockRestore();
  });
});

describe("/concurrents/ecart/releves (écart gratuit sur les relevés)", () => {
  it("GET : rapport du repli, aucun appel DataForSEO ; concurrents normalisés", async () => {
    const { t } = setup();
    loadSerpGap.mockResolvedValue({ device: "mobile", latestWeek: "2026-11-30", depth: 100, keywordCount: 2, data: null, message: null });
    const res = await getReleves(new Request(`${BASE}/ecart/releves?concurrents=https://www.A.com/,b.com&appareil=desktop`), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(loadSerpGap).toHaveBeenCalledWith("s1", { competitors: ["a.com", "b.com"], device: "desktop" });
    expect(t.calls).toHaveLength(0);
  });

  it("validation : 400 sans concurrent ou avec plus de 5 ; 404 pour un site inconnu", async () => {
    setup();
    expect((await getReleves(new Request(`${BASE}/ecart/releves`), ctx)).status).toBe(400);
    expect((await getReleves(new Request(`${BASE}/ecart/releves?concurrents=a.com,b.com,c.com,d.com,e.com,f.com`), ctx)).status).toBe(400);
    loadSerpGap.mockResolvedValue(null);
    expect((await getReleves(new Request(`${BASE}/ecart/releves?concurrents=a.com`), ctx)).status).toBe(404);
  });

  it("concurrents tous égaux au site ou à ses sous-domaines : 400 avec le message français", async () => {
    setup();
    loadSerpGap.mockRejectedValue(new HttpError(400, SERP_GAP_NO_COMPETITOR_MESSAGE));
    const res = await getReleves(new Request(`${BASE}/ecart/releves?concurrents=site.com,blog.site.com`), ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: SERP_GAP_NO_COMPETITOR_MESSAGE });
  });
});
