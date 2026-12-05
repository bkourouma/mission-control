import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchResponse, FollowResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import { FetchGuardError } from "@/lib/seo/audit/fetch-guard";
import type { IndexNowSendResult, IndexNowStateDto, IndexNowVerifyResult } from "@/lib/seo/indexnow/types";

/** Routes IndexNow contre une VRAIE base SQLite temporaire ; aucun appel réseau (fetch global interdit, récupérateur injecté). */

let dir: string;
let db: typeof import("@/lib/db");
let state: typeof import("./route");
let keyRoute: typeof import("./cle/route");
let verifRoute: typeof import("./verification/route");
let sendRoute: typeof import("./envoi/route");
let service: typeof import("@/lib/seo/indexnow/service");
const networkBan = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", networkBan);
  dir = mkdtempSync(join(tmpdir(), "mc-indexnow-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  state = await import("./route");
  keyRoute = await import("./cle/route");
  verifRoute = await import("./verification/route");
  sendRoute = await import("./envoi/route");
  service = await import("@/lib/seo/indexnow/service");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  networkBan.mockClear();
  await db.prisma.seoIndexNowSubmission.deleteMany();
  await db.prisma.site.deleteMany();
});

const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const mkSite = (extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...extra } });
const post = (siteId: string, body?: unknown) =>
  new Request(`http://localhost/api/seo/${siteId}/indexnow`, { method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const getState = async (siteId: string) => (await (await state.GET(new Request("http://localhost/x"), ctx(siteId))).json()) as IndexNowStateDto;

function fakeResponse(status: number, body = ""): FetchResponse {
  return { url: "u", status, headers: {}, body: Buffer.from(body), bodyBytes: body.length, contentLength: null, truncated: false, elapsedMs: 1, ttfbMs: 1 };
}
const fakeFetcher = (impl: () => Promise<Partial<FollowResult> & { response: FetchResponse }>): ((d: string) => GuardedFetcher) => {
  return () => ({
    fetchOnce: async () => fakeResponse(200),
    assertAllowed: async () => undefined,
    fetchFollow: async (req) => ({ chain: [], finalUrl: req.url, loop: false, tooManyRedirects: false, leftDomain: null, ...(await impl()) }),
  });
};

describe("état et clé", () => {
  it("404 pour un site inconnu ; historique vide et pas de clé pour un nouveau site", async () => {
    expect((await state.GET(new Request("http://localhost/x"), ctx("nope"))).status).toBe(404);
    const site = await mkSite();
    const dto = await getState(site.id);
    expect(dto).toMatchObject({ domain: "exemple.com", archived: false, key: null, keyFileName: null, keyFileUrl: null, keyFileContent: null, maxUrlsPerSend: 100, history: [] });
  });

  it("création, régénération, suppression", async () => {
    const site = await mkSite();
    const created = (await (await keyRoute.POST(post(site.id), ctx(site.id))).json()) as IndexNowStateDto;
    expect(created.key).toMatch(/^[0-9a-f]{32}$/);
    expect(created.keyFileName).toBe(`${created.key}.txt`);
    expect(created.keyFileUrl).toBe(`https://exemple.com/${created.key}.txt`);
    expect(created.keyFileContent).toBe(created.key);
    const again = (await (await keyRoute.POST(post(site.id), ctx(site.id))).json()) as IndexNowStateDto;
    expect(again.key).not.toBe(created.key);
    const del = await keyRoute.DELETE(new Request("http://localhost/x", { method: "DELETE" }), ctx(site.id));
    expect(((await del.json()) as IndexNowStateDto).key).toBeNull();
    expect((await getState(site.id)).key).toBeNull();
  });

  it("site archivé : écritures refusées (409) ; site inconnu : 404", async () => {
    const site = await mkSite({ archivedAt: new Date(), indexNowKey: "abcdef0123456789" });
    expect((await keyRoute.POST(post(site.id), ctx(site.id))).status).toBe(409);
    expect((await keyRoute.DELETE(new Request("http://localhost/x", { method: "DELETE" }), ctx(site.id))).status).toBe(409);
    expect((await verifRoute.POST(post(site.id), ctx(site.id))).status).toBe(409);
    expect((await sendRoute.POST(post(site.id, { urls: ["https://exemple.com/a"] }), ctx(site.id))).status).toBe(409);
    expect((await getState(site.id)).key).toBe("abcdef0123456789");
    expect((await keyRoute.POST(post("nope"), ctx("nope"))).status).toBe(404);
    expect((await verifRoute.POST(post("nope"), ctx("nope"))).status).toBe(404);
    expect((await sendRoute.POST(post("nope", { urls: ["https://exemple.com/a"] }), ctx("nope"))).status).toBe(404);
  });
});

describe("vérification du fichier de clé", () => {
  const KEY = "abcdef0123456789abcdef0123456789";
  it("sans clé : 409", async () => {
    const site = await mkSite();
    expect((await verifRoute.POST(post(site.id), ctx(site.id))).status).toBe(409);
  });

  it("conforme, contenu différent, 404, injoignable, redirection hors site", async () => {
    const site = await mkSite({ indexNowKey: KEY });
    const run = (impl: Parameters<typeof fakeFetcher>[0]) => service.verifyKeyFile(site.id, { createFetcher: fakeFetcher(impl) });
    expect(await run(async () => ({ response: fakeResponse(200, `${KEY}\n`) }))).toMatchObject({ status: "ok", httpStatus: 200, url: `https://exemple.com/${KEY}.txt` });
    expect(await run(async () => ({ response: fakeResponse(200, "autre chose") }))).toMatchObject({ status: "different", httpStatus: 200 });
    const nf = await run(async () => ({ response: fakeResponse(404) }));
    expect(nf).toMatchObject({ status: "not_found", httpStatus: 404 });
    expect(nf.message).toContain("404");
    expect(await run(async () => { throw new FetchGuardError("CONNECT", "Connexion impossible."); })).toMatchObject({ status: "unreachable", httpStatus: null });
    expect(await run(async () => ({ response: fakeResponse(301), leftDomain: "https://autre.com/x" }))).toMatchObject({ status: "unreachable" });
    expect(networkBan).not.toHaveBeenCalled();
  });

  it("adresse privée refusée par le récupérateur protégé réel (sans connexion)", async () => {
    const site = await mkSite({ domain: "10.0.0.5", scopeValue: "10.0.0.5", indexNowKey: KEY });
    const res = await verifRoute.POST(post(site.id), ctx(site.id));
    expect(res.status).toBe(200);
    const dto = (await res.json()) as IndexNowVerifyResult;
    expect(dto.status).toBe("unreachable");
    expect(dto.message).toMatch(/non publique/);
  });
});

describe("envoi", () => {
  const KEY = "abcdef0123456789abcdef0123456789";
  const okFetch = (status: number) => vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response(null, { status }));

  it("sans clé : 409 ; hôte étranger, schéma non http, liste vide, trop d'adresses : 400 ; rien n'est journalisé", async () => {
    const site = await mkSite();
    expect((await sendRoute.POST(post(site.id, { urls: ["https://exemple.com/a"] }), ctx(site.id))).status).toBe(409);
    await db.prisma.site.update({ where: { id: site.id }, data: { indexNowKey: KEY } });
    for (const urls of [["https://autre.com/a"], ["ftp://exemple.com/a"], [], ["https://exemple.com/a", "https://autre.com/b"], Array.from({ length: 101 }, (_, i) => `https://exemple.com/${i}`)]) {
      expect((await sendRoute.POST(post(site.id, { urls }), ctx(site.id))).status).toBe(400);
    }
    expect((await sendRoute.POST(post(site.id, { nope: 1 }), ctx(site.id))).status).toBe(400);
    expect(await db.prisma.seoIndexNowSubmission.count()).toBe(0);
    expect(networkBan).not.toHaveBeenCalled();
  });

  it("envoi accepté : corps JSON conforme et journal écrit", async () => {
    const site = await mkSite({ indexNowKey: KEY });
    const f = okFetch(200);
    const r = await service.submitIndexNow(site.id, ["https://exemple.com/a#x", "https://exemple.com/a", "https://exemple.com/b"], { fetch: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true, httpStatus: 200, urlCount: 2 });
    const [url, init] = f.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.indexnow.org/indexnow");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json; charset=utf-8");
    expect(JSON.parse(init.body as string)).toEqual({ host: "exemple.com", key: KEY, keyLocation: `https://exemple.com/${KEY}.txt`, urlList: ["https://exemple.com/a", "https://exemple.com/b"] });
    const dto = await getState(site.id);
    expect(dto.history).toHaveLength(1);
    expect(dto.history[0]).toMatchObject({ urlCount: 2, httpStatus: 200, ok: true, error: null, urlsSample: ["https://exemple.com/a", "https://exemple.com/b"] });
    expect(JSON.stringify(dto.history)).not.toContain(KEY);
  });

  it("202 accepté ; 403 et 429 journalisés en erreur ; échantillon limité à 20", async () => {
    const site = await mkSite({ indexNowKey: KEY });
    expect((await service.submitIndexNow(site.id, ["https://www.exemple.com/a"], { fetch: okFetch(202) as unknown as typeof fetch })).ok).toBe(true);
    const many = Array.from({ length: 30 }, (_, i) => `https://exemple.com/p${i}`);
    const bad = await service.submitIndexNow(site.id, many, { fetch: okFetch(403) as unknown as typeof fetch });
    expect(bad).toMatchObject({ ok: false, httpStatus: 403, urlCount: 30 });
    await service.submitIndexNow(site.id, ["https://exemple.com/x"], { fetch: okFetch(429) as unknown as typeof fetch });
    const hist = (await getState(site.id)).history;
    expect(hist).toHaveLength(3);
    expect(hist[0]).toMatchObject({ httpStatus: 429, ok: false });
    expect(hist[0].error).toContain("429");
    expect(hist[1].urlsSample).toHaveLength(20);
    expect(hist[1].urlCount).toBe(30);
  });

  it("réseau en échec : httpStatus nul, journalisé, sans lever", async () => {
    const site = await mkSite({ indexNowKey: KEY });
    const boom = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    const r = await service.submitIndexNow(site.id, ["https://exemple.com/a"], { fetch: boom as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: false, httpStatus: null });
    const [row] = (await getState(site.id)).history;
    expect(row).toMatchObject({ httpStatus: null, ok: false });
    expect(row.error).toBeTruthy();
  });

  it("la route envoie via fetch global (ici interdit) : échec réseau journalisé, réponse 200 avec ok faux", async () => {
    const site = await mkSite({ indexNowKey: KEY });
    const res = await sendRoute.POST(post(site.id, { urls: ["https://exemple.com/a"] }), ctx(site.id));
    expect(res.status).toBe(200);
    expect(((await res.json()) as IndexNowSendResult).ok).toBe(false);
    expect(networkBan).toHaveBeenCalledTimes(1);
  });

  it("historique limité aux 20 derniers", async () => {
    const site = await mkSite({ indexNowKey: KEY });
    for (let i = 0; i < 22; i++) await db.prisma.seoIndexNowSubmission.create({ data: { siteId: site.id, urlCount: i + 1, ok: true, httpStatus: 200 } });
    const hist = (await getState(site.id)).history;
    expect(hist).toHaveLength(20);
    expect(hist[0].urlCount).toBe(22);
  });
});
