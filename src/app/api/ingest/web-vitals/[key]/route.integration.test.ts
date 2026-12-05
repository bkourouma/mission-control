import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Point d'entrée PUBLIC POST /api/ingest/web-vitals/[key] contre une VRAIE base SQLite temporaire.
 * `fetch` est interdit : le moindre appel réseau fait échouer le test.
 */

let dir: string;
let dbFile: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let limits: typeof import("@/lib/seo/web-vitals/rate-limit");
let apiTypes: typeof import("@/lib/seo/web-vitals/api-types");

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-web-vitals-ingest-"));
  dbFile = join(dir, "test.db");
  const url = `file:${dbFile.replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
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

const KEY = "abcdefghijklmnopqrstuvwxyz012345";
const OTHER_KEY = "ZYXWVUTSRQPONMLKJIHGFEDCBA_-9876";
const today = () => new Date().toISOString().slice(0, 10);
const mkSite = (data: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", webVitalsKey: KEY, ...data } });
const params = (key: string) => ({ params: Promise.resolve({ key }) });
const VISITOR_HEADERS = {
  "x-forwarded-for": "203.0.113.9",
  "x-real-ip": "203.0.113.9",
  "user-agent": "NavigateurDeTest/9.9 (TraceVisiteurUA)",
  cookie: "session=CookieVisiteurSecret",
  referer: "https://exemple.com/page-privee?email=visiteur@exemple.com",
  origin: "https://exemple.com",
};
const beacon = (body: unknown, opts: { key?: string; type?: string | null; headers?: Record<string, string> } = {}) => {
  const headers: Record<string, string> = { ...VISITOR_HEADERS, ...opts.headers };
  if (opts.type !== null) headers["content-type"] = opts.type ?? "text/plain;charset=UTF-8";
  return route.POST(
    new Request(`http://localhost/api/ingest/web-vitals/${opts.key ?? KEY}`, {
      method: "POST",
      headers,
      body: (typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body)) as BodyInit,
    }),
    params(opts.key ?? KEY),
  );
};
const valid = (m: Record<string, number> = { LCP: 2140, CLS: 0.03 }, p = "/tarifs/?utm=1", d = "mobile") => ({ v: 1, p, d, m });

async function expectEmpty(res: Response, status: number) {
  expect(res.status).toBe(status);
  expect(await res.text()).toBe("");
  expect(res.headers.get("content-type")).toBeNull();
}

describe("refus sans détail", () => {
  it("clé de format invalide, inconnue, site archivé ou sans clé : 404 sans corps, rien d'écrit", async () => {
    await mkSite({ archivedAt: new Date() });
    await expectEmpty(await beacon(valid(), { key: "pas-une-cle" }), 404);
    await expectEmpty(await beacon(valid(), { key: `${KEY}x` }), 404);
    await expectEmpty(await beacon(valid(), { key: OTHER_KEY }), 404);
    await expectEmpty(await beacon(valid()), 404); // site archivé
    expect(await db.prisma.seoWebVitalDay.count()).toBe(0);
  });

  it("type de contenu non accepté : 415 ; JSON invalide, valeurs hors bornes, clé en trop : 400", async () => {
    await mkSite();
    await expectEmpty(await beacon(valid(), { type: "application/x-www-form-urlencoded" }), 415);
    await expectEmpty(await beacon(new TextEncoder().encode(JSON.stringify(valid())), { type: null }), 415); // octets sans type
    await expectEmpty(await beacon("{pas du json"), 400);
    await expectEmpty(await beacon(valid({ LCP: 500_000 })), 400);
    await expectEmpty(await beacon(valid({ CLS: -0.1 })), 400);
    await expectEmpty(await beacon(valid({ FID: 12 })), 400);
    await expectEmpty(await beacon({ ...valid(), ip: "1.2.3.4" }), 400);
    await expectEmpty(await beacon(valid({ LCP: 1 }, "/a b")), 400);
    await expectEmpty(await beacon(valid({ LCP: 1 }, "/", "tv")), 400);
    await expectEmpty(await beacon(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])), 400); // UTF-8 invalide
    expect(await db.prisma.seoWebVitalDay.count()).toBe(0);
  });

  it("corps trop gros : 413, que la taille soit annoncée ou non (lecture bornée du flux)", async () => {
    await mkSite();
    const big = JSON.stringify({ ...valid(), p: `/${"a".repeat(600)}` });
    await expectEmpty(await beacon(big), 413);
    await expectEmpty(await beacon(valid(), { headers: { "content-length": "100000" } }), 413);
    // Flux par morceaux sans Content-Length, qui ne s'arrête jamais de lui-même.
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new TextEncoder().encode("x".repeat(128)));
      },
    });
    const req = new Request(`http://localhost/api/ingest/web-vitals/${KEY}`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    await expectEmpty(await route.POST(req, params(KEY)), 413);
    expect(pulled).toBeLessThan(20);
    expect(await db.prisma.seoWebVitalDay.count()).toBe(0);
  });
});

describe("enregistrement", () => {
  it("mesure valide : 204 sans corps, une ligne par métrique, compteurs et p75 justes", async () => {
    const site = await mkSite();
    await expectEmpty(await beacon(valid({ LCP: 2140, CLS: 0.3, TTFB: 900 })), 204);
    await expectEmpty(await beacon(valid({ LCP: 3000 }, "/tarifs", "mobile"), { type: "application/json" }), 204);
    const rows = await db.prisma.seoWebVitalDay.findMany({ where: { siteId: site.id }, orderBy: { metric: "asc" } });
    expect(rows.map((r) => [r.day, r.path, r.device, r.metric, r.samples, r.goodCount, r.needsImprovementCount, r.poorCount])).toEqual([
      [today(), "/tarifs", "mobile", "CLS", 1, 0, 0, 1],
      [today(), "/tarifs", "mobile", "LCP", 2, 1, 1, 0],
      [today(), "/tarifs", "mobile", "TTFB", 1, 0, 1, 0],
    ]);
    const lcp = rows.find((r) => r.metric === "LCP")!;
    // 1 bonne + 1 à améliorer : le vrai p75 (rang 2) est à améliorer → l'estimation est dans ]2500, 4000].
    expect(lcp.p75).toBeGreaterThan(2500);
    expect(lcp.p75).toBeLessThanOrEqual(4000);
    expect(rows.find((r) => r.metric === "CLS")!.p75).toBe(0.3);
  });

  it("aucune donnée du visiteur stockée : ni IP, ni agent utilisateur, ni cookie, ni Referer", async () => {
    await mkSite();
    for (let i = 0; i < 3; i++) await expectEmpty(await beacon(valid()), 204);
    await db.prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)");
    const files = [dbFile, `${dbFile}-wal`].filter((f) => existsSync(f));
    const content = files.map((f) => readFileSync(f).toString("latin1")).join("\n");
    for (const trace of ["203.0.113.9", "TraceVisiteurUA", "CookieVisiteurSecret", "visiteur@exemple.com", "page-privee"]) {
      expect(content).not.toContain(trace);
    }
    const columns = Object.keys((await db.prisma.seoWebVitalDay.findFirst())!);
    expect(columns.sort()).toEqual(["day", "device", "goodCount", "id", "metric", "needsImprovementCount", "p75", "path", "poorCount", "samples", "siteId"]);
  });

  it("envois simultanés sur la même case : aucun compteur perdu", async () => {
    const site = await mkSite();
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => beacon(valid({ LCP: 1000 + i * 100, INP: 50 + i }))));
    expect(results.map((r) => r.status)).toEqual(Array(25).fill(204));
    const rows = await db.prisma.seoWebVitalDay.findMany({ where: { siteId: site.id } });
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.samples).toBe(25);
      expect(r.goodCount + r.needsImprovementCount + r.poorCount).toBe(25);
    }
    const lcp = rows.find((r) => r.metric === "LCP")!;
    expect(lcp.goodCount).toBe(16); // 1000 → 2500 inclus
    expect(lcp.needsImprovementCount).toBe(9);
  });

  it("plafond de pages distinctes par jour : au-delà, regroupées sous « autres pages »", async () => {
    const site = await mkSite();
    const day = today();
    await db.prisma.seoWebVitalDay.createMany({
      data: Array.from({ length: apiTypes.WEB_VITALS_MAX_PATHS_PER_DAY }, (_, i) => ({ siteId: site.id, day, path: `/p${i}`, device: "desktop", metric: "LCP", p75: 1000, samples: 1, goodCount: 1 })),
    });
    await expectEmpty(await beacon(valid({ LCP: 1200 }, "/p5")), 204); // page déjà connue : gardée
    await expectEmpty(await beacon(valid({ LCP: 1200 }, "/nouvelle-page")), 204);
    await expectEmpty(await beacon(valid({ LCP: 1300 }, "/encore-une")), 204);
    expect(await db.prisma.seoWebVitalDay.count({ where: { path: "/nouvelle-page" } })).toBe(0);
    expect(await db.prisma.seoWebVitalDay.count({ where: { path: "/p5", device: "mobile" } })).toBe(1);
    const other = await db.prisma.seoWebVitalDay.findFirst({ where: { path: apiTypes.OTHER_PAGES_PATH } });
    expect(other).toMatchObject({ samples: 2, device: "mobile", metric: "LCP" });
  });
});

describe("débit", () => {
  it("par site : au-delà de la rafale, 429 sans corps", async () => {
    await mkSite();
    const statuses: number[] = [];
    let limited: Response | null = null;
    // Corps refusé (415) : chaque envoi consomme un jeton sans écrire en base.
    for (let i = 0; i < limits.SITE_LIMIT.capacity + 10 && !limited; i++) {
      const res = await beacon(valid(), { type: "image/png" });
      statuses.push(res.status);
      if (res.status === 429) limited = res;
    }
    expect(statuses.slice(0, limits.SITE_LIMIT.capacity).every((s) => s === 415)).toBe(true);
    expect(limited).not.toBeNull();
    await expectEmpty(limited!, 429);
    expect(await db.prisma.seoWebVitalDay.count()).toBe(0);
  });

  it("inondation de clés inventées : lectures en base plafonnées, puis 429 sans corps", async () => {
    await mkSite();
    const statuses: number[] = [];
    for (let i = 0; i < limits.LOOKUP_LIMIT.capacity + 5; i++) {
      statuses.push((await beacon(valid(), { key: `${String(i).padStart(4, "0")}${"q".repeat(28)}` })).status);
    }
    expect(statuses.slice(0, limits.LOOKUP_LIMIT.capacity).every((s) => s === 404)).toBe(true);
    expect(statuses.slice(limits.LOOKUP_LIMIT.capacity)).toContain(429);
    // La même clé inconnue, déjà en cache négatif, ne coûte plus de lecture : toujours 404.
    await expectEmpty(await beacon(valid(), { key: `0000${"q".repeat(28)}` }), 404);
  });
});

describe("CORS", () => {
  it("OPTIONS : 204 sans corps, en-têtes limités à POST et Content-Type, sans identifiants", async () => {
    const res = await route.OPTIONS();
    await expectEmpty(res, 204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(res.headers.get("access-control-allow-headers")).toBe("Content-Type");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("POST : pas de cookie posé, pas de cache", async () => {
    await mkSite();
    const res = await beacon(valid());
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });
});
