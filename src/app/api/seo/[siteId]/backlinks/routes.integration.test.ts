import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BacklinksClient } from "@/lib/dataforseo/backlinks-types";
import { translateApiError } from "@/lib/dataforseo/errors";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import type { BacklinksDeps } from "@/lib/seo/backlinks/deps";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";

/** Routes /api/seo/[siteId]/backlinks/** contre une VRAIE base SQLite temporaire ; seul le client DataForSEO est simulé. */

const state: { deps: BacklinksDeps } = { deps: null as never };

vi.mock("@/lib/seo/backlinks/deps", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/backlinks/deps")>();
  return { ...original, defaultBacklinksDeps: () => state.deps };
});

let dir: string;
let db: typeof import("@/lib/db");
let overview: typeof import("./route");
let releve: typeof import("./releve/route");
let domaines: typeof import("./domaines/route");
let liens: typeof import("./liens/route");
let ecarts: typeof import("./ecarts/route");
let concurrents: typeof import("./concurrents/route");
let exportRoute: typeof import("./export/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bl-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  overview = await import("./route");
  releve = await import("./releve/route");
  domaines = await import("./domaines/route");
  liens = await import("./liens/route");
  ecarts = await import("./ecarts/route");
  concurrents = await import("./concurrents/route");
  exportRoute = await import("./export/route");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-10-24T12:00:00Z");
let calls: string[];
let siteId: string;

function fakeClient(failure?: Error): BacklinksClient {
  const run = async <T>(name: string, data: T, costUsd: number) => {
    calls.push(name);
    if (failure) throw failure;
    return { data, costUsd };
  };
  return {
    summary: (p) =>
      run("summary", {
        target: p.target, rank: 500, backlinks: 200, referringDomains: 40, referringMainDomains: 38, referringPages: 150, referringIps: 30,
        nofollowBacklinks: 20, dofollowBacklinks: 180, brokenBacklinks: 2, spamScore: 4, firstSeen: null, countries: {}, tlds: {}, linkTypes: {},
      }, 0.02),
    referringDomains: () => run("domains", { total: 2, items: [{ domain: "a.com", rank: 300, backlinks: 2, referringPages: 1, firstSeen: "2026-09-01", lostDate: null, country: "FR", spamScore: 45 }, { domain: "b.com", rank: 100, backlinks: 1, referringPages: 1, firstSeen: null, lostDate: null, country: null, spamScore: null }] }, 0.1),
    backlinks: () => run("links", { total: 1, items: [{ urlFrom: "https://a.com/p", urlTo: "https://exemple.com/", domainFrom: "a.com", anchor: "Exemple", dofollow: true, itemType: "anchor", firstSeen: "2026-09-01", lastSeen: "2026-10-01", isNew: false, isLost: false, domainFromRank: 300, pageFromRank: 200, domainFromCountry: "FR", spamScore: 60 }] }, 0.3),
    anchors: () => run("anchors", { total: 1, items: [{ anchor: "Exemple", backlinks: 3, referringDomains: 1, firstSeen: null, rank: null, spamScore: null }] }, 0.05),
    history: () => run("history", [], 0.04),
  };
}

function useDeps(opts: { client?: BacklinksClient | null; capUsd?: number } = {}) {
  const client = opts.client === undefined ? fakeClient() : opts.client;
  state.deps = {
    cache: createMemoryKeywordCache(),
    ledger: createMemorySpendLedger(),
    client: () => client,
    now: () => NOW,
    capUsd: opts.capUsd ?? 50,
  };
}

beforeEach(async () => {
  calls = [];
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } })).id;
  useDeps();
});

const BASE = "http://localhost/api/seo";
const ctx = <T>(id: string) => ({ params: Promise.resolve({ siteId: id }) }) as unknown as T;
const get = (path: string) => new Request(`${BASE}/${siteId}/backlinks${path}`);
const post = (path: string, body: unknown) => new Request(`${BASE}/${siteId}/backlinks${path}`, { method: "POST", body: JSON.stringify(body) });
type C<R extends { GET?: unknown; POST?: unknown }, K extends "GET" | "POST"> = Parameters<Extract<R[K], (...a: never[]) => unknown>>[1];

async function launch() {
  const res = await releve.POST(post("/releve", { maxCostUsd: 1 }), ctx<C<typeof releve, "POST">>(siteId));
  expect(res.status).toBe(200);
  return res;
}

describe("GET /backlinks (aperçu)", () => {
  it("200, no-store, lisible sans donnée ni identifiants, aucun appel", async () => {
    useDeps({ client: null });
    const res = await overview.GET(get(""), ctx<C<typeof overview, "GET">>(siteId));
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ siteId, configured: false, latest: null, series: [] });
    expect(calls).toHaveLength(0);
  });

  it("site inconnu : 404", async () => {
    const res = await overview.GET(get(""), ctx<C<typeof overview, "GET">>("inconnu"));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: expect.any(String) });
  });
});

describe("POST /backlinks/releve", () => {
  it("relevé nominal puis lectures (domaines, liens, export) sans nouvel appel", async () => {
    const res = await launch();
    const body = await res.json();
    expect(body).toMatchObject({ created: true, fromCacheOnly: false, snapshot: { authority: 50 } });
    expect(body.overview.latest.id).toBe(body.snapshot.id);
    const callsAfterSurvey = calls.length;
    expect(callsAfterSurvey).toBe(5);

    const dom = await (await domaines.GET(get("/domaines?q=a.com&tri=rang&ordre=desc&page=1&taille=10"), ctx<C<typeof domaines, "GET">>(siteId))).json();
    expect(dom).toMatchObject({ total: 1, page: 1, pageSize: 10 });
    expect(dom.items[0]).toMatchObject({ domain: "a.com", rank: 300 });

    const lk = await (await liens.GET(get(`/liens?releve=${body.snapshot.id}&dofollow=oui`), ctx<C<typeof liens, "GET">>(siteId))).json();
    expect(lk.total).toBe(1);

    const csv = await exportRoute.GET(get("/export?type=domaines"), ctx<C<typeof exportRoute, "GET">>(siteId));
    expect(csv.status).toBe(200);
    expect(csv.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("Content-Disposition")).toContain("backlinks-domaines-exemple.com-2026-10-24.csv");
    expect(csv.headers.get("Cache-Control")).toBe("no-store");
    expect(await csv.text()).toContain("a.com");

    const ec = await ecarts.GET(get("/ecarts?genre=liens&sens=nouveaux"), ctx<C<typeof ecarts, "GET">>(siteId));
    expect(await ec.json()).toMatchObject({ items: [], total: 0 });
    expect(calls).toHaveLength(callsAfterSurvey);
  });

  it("corps invalide : 400 ; coût changé : 409 cost_changed", async () => {
    const c = ctx<C<typeof releve, "POST">>(siteId);
    expect((await releve.POST(post("/releve", { nope: 1 }), c)).status).toBe(400);
    expect((await releve.POST(post("/releve", { maxCostUsd: -1 }), c)).status).toBe(400);
    expect((await releve.POST(new Request(`${BASE}/${siteId}/backlinks/releve`, { method: "POST", body: "pas du json" }), c)).status).toBe(400);
    const changed = await releve.POST(post("/releve", { maxCostUsd: 0.01 }), c);
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "cost_changed" });
    expect(calls).toHaveLength(0);
  });

  it("plafond : 402 cap_reached ; identifiants absents : 503 not_configured ; archivé : 409 site_archived", async () => {
    useDeps({ capUsd: 0.05 });
    const cap = await releve.POST(post("/releve", { maxCostUsd: 5 }), ctx<C<typeof releve, "POST">>(siteId));
    expect(cap.status).toBe(402);
    expect(await cap.json()).toMatchObject({ code: "cap_reached" });

    useDeps({ client: null });
    const nc = await releve.POST(post("/releve", { maxCostUsd: 5 }), ctx<C<typeof releve, "POST">>(siteId));
    expect(nc.status).toBe(503);
    expect(await nc.json()).toMatchObject({ code: "not_configured" });

    useDeps();
    await db.prisma.site.update({ where: { id: siteId }, data: { archivedAt: new Date() } });
    const ar = await releve.POST(post("/releve", { maxCostUsd: 5 }), ctx<C<typeof releve, "POST">>(siteId));
    expect(ar.status).toBe(409);
    expect(await ar.json()).toMatchObject({ code: "site_archived" });
    expect(calls).toHaveLength(0);
  });

  it("souscription absente : 403 subscription_missing, l'aperçu reste lisible", async () => {
    useDeps({ client: fakeClient(translateApiError(null, 40204, "subscription")) });
    const res = await releve.POST(post("/releve", { maxCostUsd: 5 }), ctx<C<typeof releve, "POST">>(siteId));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "subscription_missing", error: expect.stringContaining("Subscriptions") });
    expect((await overview.GET(get(""), ctx<C<typeof overview, "GET">>(siteId))).status).toBe(200);
  });
});

describe("lectures : paramètres", () => {
  it("paramètres invalides : 400 invalid_param", async () => {
    const d = ctx<C<typeof domaines, "GET">>(siteId);
    for (const q of ["page=0", "page=10001", "page=abc", "taille=-3", "tri=nimporte", "ordre=haut"]) {
      const res = await domaines.GET(get(`/domaines?${q}`), d);
      expect(res.status, q).toBe(400);
      expect(await res.json()).toMatchObject({ code: "invalid_param" });
    }
    expect((await liens.GET(get("/liens?dofollow=peut-etre"), ctx<C<typeof liens, "GET">>(siteId))).status).toBe(400);
    const e = ctx<C<typeof ecarts, "GET">>(siteId);
    expect((await ecarts.GET(get("/ecarts"), e)).status).toBe(400);
    expect((await ecarts.GET(get("/ecarts?genre=liens&sens=autre"), e)).status).toBe(400);
    expect((await exportRoute.GET(get("/export?type=zip"), ctx<C<typeof exportRoute, "GET">>(siteId))).status).toBe(400);
  });

  it("relevé d'un autre site : 404 ; sans relevé : page vide ; export sans donnée : 409 no_data", async () => {
    const empty = await domaines.GET(get("/domaines"), ctx<C<typeof domaines, "GET">>(siteId));
    expect(await empty.json()).toMatchObject({ items: [], total: 0 });
    const other = await db.prisma.site.create({ data: { name: "B", domain: "b.com", scopeValue: "b.com", country: "ci", language: "fr" } });
    const snap = await db.prisma.seoBacklinkSnapshot.create({ data: { siteId: other.id, date: "2026-10-01" } });
    const res = await domaines.GET(get(`/domaines?releve=${snap.id}`), ctx<C<typeof domaines, "GET">>(siteId));
    expect(res.status).toBe(404);
    const no = await exportRoute.GET(get("/export?type=liens"), ctx<C<typeof exportRoute, "GET">>(siteId));
    expect(no.status).toBe(409);
    expect(await no.json()).toMatchObject({ code: "no_data" });
  });
});

describe("score de spam et filtre « à surveiller »", () => {
  it("chaque ligne porte spamScore (null si inconnu) ; surveiller=oui ne garde que les scores >= 30", async () => {
    await launch();
    const callsAfterSurvey = calls.length;
    const d = ctx<C<typeof domaines, "GET">>(siteId);
    const all = await (await domaines.GET(get("/domaines?tri=domaine&ordre=asc"), d)).json();
    expect(all.items.map((i: { domain: string; spamScore: number | null }) => [i.domain, i.spamScore])).toEqual([["a.com", 45], ["b.com", null]]);

    const watch = await (await domaines.GET(get("/domaines?surveiller=oui"), d)).json();
    expect(watch).toMatchObject({ total: 1, page: 1 });
    expect(watch.items[0]).toMatchObject({ domain: "a.com", spamScore: 45 });
    expect((await (await domaines.GET(get("/domaines?surveiller=non"), d)).json()).total).toBe(2);

    const bySpam = await (await domaines.GET(get("/domaines?tri=spam&ordre=desc"), d)).json();
    expect(bySpam.items.map((i: { domain: string }) => i.domain)).toEqual(["a.com", "b.com"]);

    const l = ctx<C<typeof liens, "GET">>(siteId);
    const lk = await (await liens.GET(get("/liens"), l)).json();
    expect(lk.items[0]).toMatchObject({ urlFrom: "https://a.com/p", spamScore: 60 });
    expect((await (await liens.GET(get("/liens?surveiller=oui&dofollow=non"), l)).json()).total).toBe(0);
    expect((await (await liens.GET(get("/liens?surveiller=oui&q=exemple"), l)).json()).total).toBe(1);
    expect(calls).toHaveLength(callsAfterSurvey);
  });

  it("cache vide ou perdu : scores inconnus (null), aucune erreur, aucun appel", async () => {
    await launch();
    const callsAfterSurvey = calls.length;
    state.deps = { ...state.deps, cache: createMemoryKeywordCache() };
    const dom = await (await domaines.GET(get("/domaines"), ctx<C<typeof domaines, "GET">>(siteId))).json();
    expect(dom.items.every((i: { spamScore: number | null }) => i.spamScore === null)).toBe(true);
    const watch = await domaines.GET(get("/domaines?surveiller=oui"), ctx<C<typeof domaines, "GET">>(siteId));
    expect(watch.status).toBe(200);
    expect(await watch.json()).toMatchObject({ total: 0, items: [] });
    expect(calls).toHaveLength(callsAfterSurvey);
  });

  it("spamAvailable : vrai avec des scores en cache, faux sans cache (domaines et liens, avec ou sans filtre)", async () => {
    await launch();
    const d = ctx<C<typeof domaines, "GET">>(siteId);
    const l = ctx<C<typeof liens, "GET">>(siteId);
    expect((await (await domaines.GET(get("/domaines"), d)).json()).spamAvailable).toBe(true);
    expect((await (await domaines.GET(get("/domaines?surveiller=oui"), d)).json()).spamAvailable).toBe(true);
    expect((await (await liens.GET(get("/liens"), l)).json()).spamAvailable).toBe(true);
    state.deps = { ...state.deps, cache: createMemoryKeywordCache() };
    expect((await (await domaines.GET(get("/domaines"), d)).json()).spamAvailable).toBe(false);
    expect((await (await domaines.GET(get("/domaines?tri=spam"), d)).json()).spamAvailable).toBe(false);
    expect((await (await liens.GET(get("/liens"), l)).json()).spamAvailable).toBe(false);
  });

  it("export : colonne « Score de spam » avec les scores, absente sans cache", async () => {
    await launch();
    const e = ctx<C<typeof exportRoute, "GET">>(siteId);
    const withScores = await (await exportRoute.GET(get("/export?type=domaines"), e)).text();
    expect(withScores).toContain("Score de spam (0-100)");
    expect(withScores).toContain(";45");
    expect(await (await exportRoute.GET(get("/export?type=liens"), e)).text()).toContain("Score de spam (0-100)");
    state.deps = { ...state.deps, cache: createMemoryKeywordCache() };
    expect(await (await exportRoute.GET(get("/export?type=domaines"), e)).text()).not.toContain("spam");
    expect(await (await exportRoute.GET(get("/export?type=liens"), e)).text()).not.toContain("spam");
  });

  it("sans relevé : page vide ; paramètre invalide : 400 ; relevé d'un autre site : 404 même avec le filtre", async () => {
    const empty = await domaines.GET(get("/domaines?surveiller=oui"), ctx<C<typeof domaines, "GET">>(siteId));
    expect(await empty.json()).toMatchObject({ items: [], total: 0 });
    expect(calls).toHaveLength(0);
    const bad = await liens.GET(get("/liens?surveiller=peut-etre"), ctx<C<typeof liens, "GET">>(siteId));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ code: "invalid_param" });
    const other = await db.prisma.site.create({ data: { name: "B", domain: "b.com", scopeValue: "b.com", country: "ci", language: "fr" } });
    const snap = await db.prisma.seoBacklinkSnapshot.create({ data: { siteId: other.id, date: "2026-10-01" } });
    expect((await domaines.GET(get(`/domaines?releve=${snap.id}&surveiller=oui`), ctx<C<typeof domaines, "GET">>(siteId))).status).toBe(404);
  });

  it("un relevé ancien ne reçoit pas les scores du dernier relevé", async () => {
    await launch();
    const first = (await db.prisma.seoBacklinkSnapshot.findFirstOrThrow({ where: { siteId } })).id;
    const old = await db.prisma.seoBacklinkSnapshot.create({ data: { siteId, date: "2026-01-01" } });
    await db.prisma.seoReferringDomain.create({ data: { snapshotId: old.id, domain: "a.com", backlinks: 1 } });
    const res = await (await domaines.GET(get(`/domaines?releve=${old.id}`), ctx<C<typeof domaines, "GET">>(siteId))).json();
    expect(res.items[0]).toMatchObject({ domain: "a.com", spamScore: null });
    const latest = await (await domaines.GET(get(`/domaines?releve=${first}`), ctx<C<typeof domaines, "GET">>(siteId))).json();
    expect(latest.items.find((i: { domain: string }) => i.domain === "a.com").spamScore).toBe(45);
  });
});

describe("/backlinks/concurrents", () => {
  it("GET ne facture jamais ; POST récupère les résumés manquants puis GET est prêt", async () => {
    await db.prisma.siteCompetitor.create({ data: { siteId, domain: "rival.com" } });
    const c = ctx<C<typeof concurrents, "GET">>(siteId);
    const before = await concurrents.GET(get("/concurrents"), c);
    expect(before.status).toBe(200);
    expect(await before.json()).toMatchObject({ status: "needs_call", quote: { payableUsd: 0.02 } });
    expect(calls).toHaveLength(0);

    expect((await concurrents.POST(post("/concurrents", {}), c)).status).toBe(400);
    expect((await concurrents.POST(post("/concurrents", { maxCostUsd: 0 }), c)).status).toBe(409);
    const run = await concurrents.POST(post("/concurrents", { maxCostUsd: 0.02 }), c);
    expect(run.status).toBe(200);
    expect(await run.json()).toMatchObject({ status: "ready" });
    expect(calls).toEqual(["summary"]);
    const again = await concurrents.GET(get("/concurrents"), c);
    expect(await again.json()).toMatchObject({ status: "ready", comparison: { rows: [{ domain: "rival.com" }, { isOwn: true }] } });
    expect(calls).toEqual(["summary"]);
  });
});
