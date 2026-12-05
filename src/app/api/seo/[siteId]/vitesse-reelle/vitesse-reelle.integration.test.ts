import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Routes de l'écran « Vitesse réelle » (session assurée par le proxy) contre une VRAIE base SQLite temporaire,
 * avec le point d'entrée public pour vérifier que création, régénération et révocation prennent effet aussitôt.
 */

let dir: string;
let db: typeof import("@/lib/db");
let screen: typeof import("./route");
let ingest: typeof import("../../../ingest/web-vitals/[key]/route");
let limits: typeof import("@/lib/seo/web-vitals/rate-limit");
let apiTypes: typeof import("@/lib/seo/web-vitals/api-types");

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-vitesse-reelle-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.APP_URL = "https://tableau.exemple.com/";
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  screen = await import("./route");
  ingest = await import("../../../ingest/web-vitals/[key]/route");
  limits = await import("@/lib/seo/web-vitals/rate-limit");
  apiTypes = await import("@/lib/seo/web-vitals/api-types");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  fetchSpy.mockClear();
  limits.resetWebVitalsRegistry();
  await db.prisma.seoWebVitalDay.deleteMany();
  await db.prisma.site.deleteMany();
});

const BASE = "http://localhost/api/seo/x/vitesse-reelle";
const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const ctx = (siteId: string) => ({ params: Promise.resolve({ siteId }) });
const get = (siteId: string, query = "") => screen.GET(new Request(`${BASE}${query}`), ctx(siteId));
const post = (siteId: string, body?: unknown) =>
  screen.POST(
    new Request(BASE, { method: "POST", ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }),
    ctx(siteId),
  );
const del = (siteId: string) => screen.DELETE(new Request(BASE, { method: "DELETE" }), ctx(siteId));
const send = (key: string, m: Record<string, number> = { LCP: 1800 }, p = "/", d = "desktop") =>
  ingest.POST(
    new Request(`http://localhost/api/ingest/web-vitals/${key}`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ v: 1, p, d, m }) }),
    { params: Promise.resolve({ key }) },
  );

describe("lecture", () => {
  it("404 pour un site inconnu ; sans clé : mesure désactivée et synthèse vide propre", async () => {
    expect((await get("nope")).status).toBe(404);
    const site = await mkSite();
    const res = await get(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const dto = await res.json();
    expect(dto.site).toEqual({ id: site.id, name: "Exemple", domain: "exemple.com", archived: false });
    expect(dto.key).toEqual({ enabled: false, key: null, scriptUrl: "https://tableau.exemple.com/mc-vitals.js", snippet: null });
    expect(dto.summary.periodDays).toBe(28);
    expect(dto.summary.hasData).toBe(false);
    expect(dto.summary.metrics).toHaveLength(5);
    expect(dto.summary.metrics.every((m: { p75: unknown }) => m.p75 === null)).toBe(true);
    expect(dto.summary.devices).toHaveLength(3);
    expect(dto.summary.pages).toEqual([]);
    expect(dto.summary.trend).toHaveLength(28);
    expect(dto.summary.to).toBe(new Date().toISOString().slice(0, 10));
    expect(dto.limits).toEqual({ maxPathsPerDay: apiTypes.WEB_VITALS_MAX_PATHS_PER_DAY, maxBeaconsPerMinute: limits.MAX_BEACONS_PER_MINUTE });
  });

  it("période validée : 7, 28 ou 90 jours ; sinon 400", async () => {
    const site = await mkSite();
    expect((await (await get(site.id, "?jours=7")).json()).summary.trend).toHaveLength(7);
    expect((await (await get(site.id, "?jours=90")).json()).summary.periodDays).toBe(90);
    for (const bad of ["?jours=10", "?jours=abc", "?jours=7.0", "?jours=-7"]) {
      const res = await get(site.id, bad);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/Période invalide/);
    }
  });

  it("synthèse après des mesures reçues : p75, part de bonnes mesures, appareil, page, tendance", async () => {
    const site = await mkSite();
    const { key } = (await (await post(site.id)).json()).key;
    expect((await send(key, { LCP: 1800, CLS: 0.01 }, "/tarifs", "mobile")).status).toBe(204);
    expect((await send(key, { LCP: 2000 }, "/tarifs/", "mobile")).status).toBe(204);
    expect((await send(key, { LCP: 5000 }, "/contact", "desktop")).status).toBe(204);
    const dto = await (await get(site.id, "?jours=7")).json();
    const lcp = dto.summary.metrics.find((m: { metric: string }) => m.metric === "LCP");
    expect(lcp).toMatchObject({ samples: 3, good: 2, poor: 1, rating: "poor" });
    expect(lcp.goodShare).toBeCloseTo(2 / 3);
    expect(dto.summary.pages.map((p: { path: string; samples: number }) => [p.path, p.samples])).toEqual([
      ["/tarifs", 3],
      ["/contact", 1],
    ]);
    const mobile = dto.summary.devices.find((d: { device: string }) => d.device === "mobile");
    expect(mobile.metrics.find((m: { metric: string }) => m.metric === "LCP").samples).toBe(2);
    expect(dto.summary.trend.at(-1).samples.LCP).toBe(3);
    expect(dto.summary.hasData).toBe(true);
  });
});

describe("clé", () => {
  it("création (201), refus d'une seconde création (409 key_exists), régénération (200), révocation", async () => {
    const site = await mkSite();
    const created = await post(site.id);
    expect(created.status).toBe(201);
    const first = (await created.json()).key;
    expect(first.enabled).toBe(true);
    expect(first.key).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(first.snippet).toBe(`<script src="https://tableau.exemple.com/mc-vitals.js" data-key="${first.key}" data-sample="1" defer></script>`);
    expect((await db.prisma.site.findUnique({ where: { id: site.id } }))!.webVitalsKey).toBe(first.key);
    expect((await send(first.key)).status).toBe(204);

    const again = await post(site.id, { action: "create" });
    expect(again.status).toBe(409);
    expect((await again.json()).code).toBe("key_exists");

    const regenerated = await post(site.id, { action: "regenerate" });
    expect(regenerated.status).toBe(200);
    const second = (await regenerated.json()).key;
    expect(second.key).not.toBe(first.key);
    // L'ancienne clé est refusée aussitôt (cache invalidé), la nouvelle fonctionne.
    expect((await send(first.key)).status).toBe(404);
    expect((await send(second.key)).status).toBe(204);

    const revoked = await del(site.id);
    expect(revoked.status).toBe(200);
    expect((await revoked.json()).key).toEqual({ enabled: false, key: null, scriptUrl: "https://tableau.exemple.com/mc-vitals.js", snippet: null });
    expect((await send(second.key)).status).toBe(404);
    // Les mesures déjà reçues restent lisibles.
    expect((await (await get(site.id)).json()).summary.metrics[0].samples).toBe(2);
    // Après révocation, une nouvelle création est possible.
    expect((await post(site.id)).status).toBe(201);
  });

  it("clés distinctes d'un site à l'autre", async () => {
    const a = await mkSite();
    const b = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const ka = (await (await post(a.id)).json()).key.key;
    const kb = (await (await post(b.id)).json()).key.key;
    expect(ka).not.toBe(kb);
    expect((await send(ka)).status).toBe(204);
    expect(await db.prisma.seoWebVitalDay.count({ where: { siteId: a.id } })).toBe(1);
    expect(await db.prisma.seoWebVitalDay.count({ where: { siteId: b.id } })).toBe(0);
  });

  it("refuse un corps invalide (400) et un site inconnu (404)", async () => {
    const site = await mkSite();
    expect((await post(site.id, { action: "supprimer" })).status).toBe(400);
    expect((await post(site.id, { action: "create", extra: 1 })).status).toBe(400);
    expect((await post(site.id, "{pas du json")).status).toBe(400);
    expect((await post(site.id, [1])).status).toBe(400);
    expect((await post("nope")).status).toBe(404);
    expect((await del("nope")).status).toBe(404);
  });

  it("site archivé : écriture refusée (409 site_archived), lecture permise, envois refusés", async () => {
    const site = await mkSite();
    const { key } = (await (await post(site.id)).json()).key;
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    limits.resetWebVitalsRegistry(); // l'archivage se fait ailleurs : on n'attend pas l'expiration du cache
    for (const res of [await post(site.id, { action: "regenerate" }), await del(site.id)]) {
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe("site_archived");
    }
    const dto = await (await get(site.id)).json();
    expect(dto.site.archived).toBe(true);
    expect(dto.key.enabled).toBe(true);
    expect((await send(key)).status).toBe(404);
  });
});
