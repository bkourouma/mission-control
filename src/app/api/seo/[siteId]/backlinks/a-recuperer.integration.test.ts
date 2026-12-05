import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import type { BacklinksDeps } from "@/lib/seo/backlinks/deps";
import { backlinksTarget } from "@/lib/seo/backlinks/cost";
import { BACKLINKS_CACHE_KINDS, BACKLINKS_CACHE_LANGUAGE_CODE, BACKLINKS_CACHE_LOCATION_CODE, SURVEY_LIMITS } from "@/lib/seo/backlinks/types";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";

/**
 * Route GET /api/seo/[siteId]/backlinks/a-recuperer (JSON et ?format=csv) contre une VRAIE base SQLite temporaire :
 * instantané et audit insérés à la main, cache des liens en mémoire. Aucun réseau, aucun appel payant.
 */

const state: { deps: BacklinksDeps } = { deps: null as never };

vi.mock("@/lib/seo/backlinks/deps", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/backlinks/deps")>();
  return { ...original, defaultBacklinksDeps: () => state.deps };
});

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./a-recuperer/route");
let data: typeof import("@/lib/seo/backlinks/reclaim-data");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bl-reclaim-routes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./a-recuperer/route");
  data = await import("@/lib/seo/backlinks/reclaim-data");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const NOW = new Date("2026-12-05T12:00:00Z");
let siteId: string;
let cache: ReturnType<typeof createMemoryKeywordCache>;

const BASE = "http://localhost/api/seo";
type Ctx = Parameters<typeof route.GET>[1];
const ctx = (id = () => siteId) => ({ params: Promise.resolve({ siteId: id() }) }) as unknown as Ctx;
const get = (query = "") => route.GET(new Request(`${BASE}/${siteId}/backlinks/a-recuperer${query}`), ctx());

beforeEach(async () => {
  await db.prisma.site.deleteMany();
  siteId = (await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } })).id;
  cache = createMemoryKeywordCache();
  state.deps = { cache, ledger: createMemorySpendLedger(), client: () => null, now: () => NOW, capUsd: 50 };
});

interface LinkSeed {
  from: string;
  to: string;
  rank: number | null;
}

async function addSnapshot(links: LinkSeed[], date = "2026-12-01") {
  return db.prisma.seoBacklinkSnapshot.create({
    data: {
      siteId,
      date,
      backlinks: { create: links.map((l) => ({ sourceUrl: l.from, targetUrl: l.to, sourceRank: l.rank })) },
    },
  });
}

interface PageSeed {
  url: string;
  statusCode?: number | null;
  finalUrl?: string | null;
  redirect?: boolean;
  title?: string;
  contentType?: string | null;
}

async function addAudit(pages: PageSeed[], over: { status?: "SUCCESS" | "FAILED" | "RUNNING"; purged?: boolean; finishedAt?: Date } = {}) {
  return db.prisma.siteAudit.create({
    data: {
      siteId,
      trigger: "MANUAL",
      status: over.status ?? "SUCCESS",
      finishedAt: over.finishedAt ?? new Date("2026-12-03T10:00:00Z"),
      detailsPurgedAt: over.purged ? NOW : null,
      pages: {
        create: pages.map((p) => ({
          url: p.url,
          statusCode: p.statusCode === undefined ? 200 : p.statusCode,
          finalUrl: p.finalUrl ?? null,
          redirectChain: p.redirect ? JSON.stringify([{ url: p.url, status: p.statusCode ?? 301 }]) : "[]",
          title: p.title ?? null,
          contentType: p.contentType === undefined ? "text/html" : p.contentType,
        })),
      },
    },
  });
}

async function putFlags(items: Array<Record<string, unknown>>) {
  await cache.put(
    BACKLINKS_CACHE_KINDS.links,
    backlinksTarget("links", "exemple.com", SURVEY_LIMITS),
    BACKLINKS_CACHE_LOCATION_CODE,
    BACKLINKS_CACHE_LANGUAGE_CODE,
    { payload: { v: 1, data: { total: items.length, items } }, itemCount: items.length, collectedAt: NOW },
  );
}

const AUDIT_PAGES: PageSeed[] = [
  { url: "https://exemple.com/", title: "Accueil" },
  { url: "https://exemple.com/tarifs", title: "Nos tarifs" },
  { url: "https://exemple.com/vieux-tarifs", statusCode: 404 },
  { url: "https://exemple.com/ancienne-adresse", statusCode: 301, redirect: true, finalUrl: "https://exemple.com/vieux-tarifs" },
  { url: "https://exemple.com/bien-redirigee", statusCode: 301, redirect: true, finalUrl: "https://exemple.com/tarifs" },
  { url: "https://exemple.com/panne", statusCode: 503 },
];

describe("GET /backlinks/a-recuperer", () => {
  it("site inconnu : 404", async () => {
    const res = await route.GET(new Request(`${BASE}/inconnu/backlinks/a-recuperer`), ctx(() => "inconnu"));
    expect(res.status).toBe(404);
  });

  it("aucun relevé : no_snapshot, même avec un audit", async () => {
    await addAudit(AUDIT_PAGES);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ status: "no_snapshot", auditDate: null, snapshotDate: null, items: [], totalTargets: 0 });
  });

  it("relevé sans audit exploitable : no_audit (audit en échec, en cours ou purgé ignorés)", async () => {
    await addSnapshot([{ from: "https://a.com/x", to: "https://exemple.com/vieux-tarifs", rank: 500 }]);
    await addAudit(AUDIT_PAGES, { status: "FAILED" });
    await addAudit(AUDIT_PAGES, { status: "RUNNING" });
    await addAudit(AUDIT_PAGES, { purged: true });
    expect(await (await get()).json()).toEqual({ status: "no_audit", auditDate: null, snapshotDate: "2026-12-01", items: [], totalTargets: 0 });
  });

  it("404, redirection vers une erreur, erreur serveur ; rien pour les pages vivantes ou inconnues", async () => {
    await addSnapshot([
      { from: "https://a.com/x", to: "https://exemple.com/vieux-tarifs", rank: 800 },
      { from: "https://b.com/y", to: "https://www.exemple.com/vieux-tarifs/", rank: 300 },
      { from: "https://c.com/z", to: "https://exemple.com/ancienne-adresse", rank: 600 },
      { from: "https://d.com/z", to: "https://exemple.com/panne", rank: 100 },
      { from: "https://e.com/z", to: "https://exemple.com/tarifs", rank: 900 },
      { from: "https://f.com/z", to: "https://exemple.com/bien-redirigee", rank: 900 },
      { from: "https://g.com/z", to: "https://exemple.com/jamais-vue", rank: 900 },
    ]);
    await addAudit(AUDIT_PAGES);
    const body = await (await get()).json();
    expect(body).toMatchObject({ status: "ok", snapshotDate: "2026-12-01", auditDate: "2026-12-03T10:00:00.000Z", totalTargets: 3 });
    expect(body.items.map((i: { path: string }) => i.path)).toEqual(["/vieux-tarifs", "/ancienne-adresse", "/panne"]);
    const [lost, redirected, down] = body.items;
    expect(lost).toMatchObject({ reason: "not_found", statusCode: 404, linkCount: 2, domainCount: 2, bestAuthority: 80 });
    expect(lost.proposal.url).toBe("https://exemple.com/tarifs");
    expect(lost.rules.nginx).toBe("location = /vieux-tarifs { return 301 /tarifs; }");
    expect(redirected).toMatchObject({ reason: "redirect_to_error", statusCode: 404 });
    expect(down).toMatchObject({ reason: "server_error", transient: true });
  });

  it("indication du fournisseur lue dans le cache (page absente de l'audit) ; relevé en cache sans ces champs : ignoré", async () => {
    await addSnapshot([
      { from: "https://a.com/x", to: "https://exemple.com/page-signalee", rank: 700 },
      { from: "https://b.com/x", to: "https://exemple.com/autre-page", rank: 700 },
    ]);
    await addAudit(AUDIT_PAGES);
    await putFlags([
      { urlFrom: "https://a.com/x", urlTo: "https://exemple.com/page-signalee", isBroken: true, urlToStatusCode: 404 },
      { urlFrom: "https://b.com/x", urlTo: "https://exemple.com/autre-page", spamScore: 3 },
      { nimporte: "quoi" },
    ]);
    const body = await (await get()).json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ path: "/page-signalee", reason: "provider_broken", statusCode: 404 });

    // Cache illisible : aucune indication, jamais d'erreur.
    cache.rows.clear();
    await cache.put(BACKLINKS_CACHE_KINDS.links, backlinksTarget("links", "exemple.com", SURVEY_LIMITS), BACKLINKS_CACHE_LOCATION_CODE, BACKLINKS_CACHE_LANGUAGE_CODE, {
      payload: "n'importe quoi",
      itemCount: 0,
      collectedAt: NOW,
    });
    expect((await (await get()).json()).items).toEqual([]);
  });

  it("utilise le dernier audit terminé (le plus récent) et le dernier relevé", async () => {
    await addSnapshot([{ from: "https://a.com/x", to: "https://exemple.com/vieux-tarifs", rank: 500 }], "2026-11-01");
    await addSnapshot([{ from: "https://a.com/x", to: "https://exemple.com/nouveau-404", rank: 500 }], "2026-12-01");
    await addAudit([{ url: "https://exemple.com/vieux-tarifs", statusCode: 404 }], { finishedAt: new Date("2026-11-01T10:00:00Z") });
    await addAudit([{ url: "https://exemple.com/nouveau-404", statusCode: 404 }, { url: "https://exemple.com/" }], { finishedAt: new Date("2026-12-04T10:00:00Z") });
    const body = await (await get()).json();
    expect(body.snapshotDate).toBe("2026-12-01");
    expect(body.auditDate).toBe("2026-12-04T10:00:00.000Z");
    expect(body.items.map((i: { path: string }) => i.path)).toEqual(["/nouveau-404"]);
    expect(body.items[0].proposal).toMatchObject({ fallback: true, url: "https://exemple.com/" });
  });

  it("isolation : les liens et audits d'un autre site ne sont pas lus", async () => {
    const other = await db.prisma.site.create({ data: { name: "Autre", domain: "autre.com", scopeValue: "autre.com", country: "ci", language: "fr" } });
    await db.prisma.seoBacklinkSnapshot.create({
      data: { siteId: other.id, date: "2026-12-02", backlinks: { create: [{ sourceUrl: "https://z.com/", targetUrl: "https://exemple.com/vieux-tarifs", sourceRank: 900 }] } },
    });
    await addAudit(AUDIT_PAGES);
    expect((await (await get()).json()).status).toBe("no_snapshot");
  });

  it("export CSV : BOM, séparateur « ; », fichier en pièce jointe", async () => {
    await addSnapshot([{ from: "https://a.com/x", to: "https://exemple.com/vieux-tarifs", rank: 800 }]);
    await addAudit(AUDIT_PAGES);
    const res = await get("?format=csv");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toContain("backlinks-a-recuperer-exemple.com-2026-12-05.csv");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // BOM UTF-8 (text() l'\u00F4terait)
    const [head, row] = new TextDecoder().decode(bytes.slice(3)).split("\r\n");
    expect(head).toBe("Page perdue;Motif;Liens;Domaines sources;Meilleure autorité (0-100);Principaux domaines sources;Page proposée;Proximité (%);Règle nginx;Règle Apache");
    expect(row).toContain("https://exemple.com/vieux-tarifs;");
    expect(row).toContain("location = /vieux-tarifs { return 301 /tarifs; }");
  });

  it("listReclaimableBacklinks (export pour le superviseur) lit le même rapport sans réseau", async () => {
    await addSnapshot([{ from: "https://a.com/x", to: "https://exemple.com/vieux-tarifs", rank: 800 }]);
    await addAudit(AUDIT_PAGES);
    const report = await data.listReclaimableBacklinks(siteId);
    expect(report.status).toBe("ok");
    expect(report.items.map((i) => i.path)).toEqual(["/vieux-tarifs"]);
    expect((await data.listReclaimableBacklinks("inconnu")).status).toBe("no_snapshot");
  });
});
