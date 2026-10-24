import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BacklinksClient, BacklinksSummary } from "@/lib/dataforseo/backlinks-types";
import { DataForSeoApiError, translateApiError } from "@/lib/dataforseo/errors";
import { createMemorySpendLedger } from "@/lib/dataforseo/spend";
import { createMemoryKeywordCache } from "@/lib/seo/keywords-research/cache";
import { serviceLabel } from "@/lib/seo/spend-summary-core";
import type { BacklinksDeps } from "./deps";
import type { BacklinksStore } from "./store";
import type { BacklinksSite } from "./service";
import { SNAPSHOT_RETENTION, SUBSCRIPTION_MISSING_MESSAGE, type SnapshotData } from "./types";

/** Magasin + service Backlinks contre une VRAIE base SQLite temporaire, avec faux client, cache et compteur en mémoire. */

let dir: string;
let db: typeof import("@/lib/db");
let storeMod: typeof import("./store");
let service: typeof import("./service");
let store: BacklinksStore;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bl-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  storeMod = await import("./store");
  service = await import("./service");
  store = storeMod.createBacklinksStore();
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let siteA: BacklinksSite;
let siteB: BacklinksSite;

beforeEach(async () => {
  await db.prisma.site.deleteMany();
  const a = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
  const b = await db.prisma.site.create({ data: { name: "Autre", domain: "autre.com", scopeValue: "autre.com", country: "ci", language: "fr" } });
  siteA = { id: a.id, name: a.name, domain: a.domain, archivedAt: null };
  siteB = { id: b.id, name: b.name, domain: b.domain, archivedAt: null };
});

// ─────────────────────────────────────────────────────────────
// Données
// ─────────────────────────────────────────────────────────────

function snapshotData(date: string, over: Partial<SnapshotData> = {}, links = 3, domains = 3): SnapshotData {
  return {
    date,
    totalBacklinks: 100,
    referringDomains: 20,
    dofollow: 90,
    nofollow: 10,
    rank: 420,
    costUsd: 0.5,
    distributions: {
      v: 1,
      anchors: [{ category: "brand", backlinks: 5, percent: 50 }],
      topAnchors: [{ anchor: "Exemple", category: "brand", backlinks: 5, referringDomains: 2 }],
      countries: [],
      tlds: [],
      linkTypes: [],
      history: [],
      truncated: { backlinks: false, referringDomains: false },
      spamScore: 2,
      brokenBacklinks: 1,
      referringPages: 80,
    },
    backlinks: Array.from({ length: links }, (_, i) => ({
      urlFrom: `https://src${i}.com/page`,
      urlTo: "https://exemple.com/",
      domainFrom: `src${i}.com`,
      anchor: i === 0 ? "Exemple" : `ancre ${i}`,
      dofollow: i % 2 === 0,
      firstSeen: "2026-09-01T10:00:00.000Z",
      lastSeen: "2026-10-20",
      domainRank: i === 2 ? null : 100 * (i + 1),
    })),
    referringDomainRows: Array.from({ length: domains }, (_, i) => ({
      domain: `src${i}.com`,
      rank: i === 2 ? null : 100 * (i + 1),
      backlinks: i + 1,
      firstSeen: "2026-09-01",
      country: "FR",
    })),
    ...over,
  };
}

const SUMMARY: BacklinksSummary = {
  target: "exemple.com",
  rank: 500,
  backlinks: 200,
  referringDomains: 40,
  referringMainDomains: 38,
  referringPages: 150,
  referringIps: 30,
  nofollowBacklinks: 20,
  dofollowBacklinks: 180,
  brokenBacklinks: 2,
  spamScore: 4,
  firstSeen: null,
  countries: { FR: 10 },
  tlds: { com: 20 },
  linkTypes: { anchor: 100 },
};

interface FakeOpts {
  /** Domaines dont `summary` échoue, avec cette erreur. */
  failSummaryFor?: Record<string, Error>;
  failAll?: Error;
  links?: number;
}

function fakeClient(opts: FakeOpts = {}) {
  const calls: Array<{ name: string; params: unknown }> = [];
  const run = async <T>(name: string, params: unknown, data: T, costUsd: number) => {
    calls.push({ name, params });
    if (opts.failAll) throw opts.failAll;
    if (name === "summary") {
      const err = opts.failSummaryFor?.[(params as { target: string }).target];
      if (err) throw err;
    }
    return { data, costUsd };
  };
  const nLinks = opts.links ?? 2;
  const client: BacklinksClient = {
    summary: (p) => run("summary", p, { ...SUMMARY, target: p.target }, 0.02),
    referringDomains: (p) =>
      run("domains", p, { total: 2, items: [{ domain: "a.com", rank: 300, backlinks: 2, referringPages: 1, firstSeen: "2026-09-01", lostDate: null, country: "FR", spamScore: null }, { domain: "b.com", rank: 100, backlinks: 1, referringPages: 1, firstSeen: null, lostDate: null, country: null, spamScore: null }] }, 0.1),
    backlinks: (p) =>
      run("links", p, {
        total: nLinks,
        items: Array.from({ length: nLinks }, (_, i) => ({
          urlFrom: `https://a${i}.com/p`, urlTo: "https://exemple.com/", domainFrom: `a${i}.com`, anchor: "Exemple", dofollow: true, itemType: "anchor",
          firstSeen: "2026-09-01", lastSeen: "2026-10-01", isNew: false, isLost: false, domainFromRank: 300, pageFromRank: 200, domainFromCountry: "FR", spamScore: null,
        })),
      }, 0.3),
    anchors: (p) => run("anchors", p, { total: 1, items: [{ anchor: "Exemple", backlinks: 3, referringDomains: 1, firstSeen: null, rank: null, spamScore: null }] }, 0.05),
    history: (p) => run("history", p, [], 0.04),
  };
  return { client, calls };
}

const NOW = new Date("2026-10-24T12:00:00Z");

function makeDeps(client: ReturnType<typeof fakeClient> | null, extra: Partial<BacklinksDeps> = {}): BacklinksDeps {
  return {
    cache: createMemoryKeywordCache(),
    ledger: createMemorySpendLedger(),
    client: client ? () => client.client : () => null,
    now: () => NOW,
    capUsd: 50,
    ...extra,
  };
}

const reject = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (err) {
    return err as { status: number; code?: string; message: string };
  }
  throw new Error("une erreur était attendue");
};

// ─────────────────────────────────────────────────────────────
// Magasin
// ─────────────────────────────────────────────────────────────

describe("magasin : écriture et lecture", () => {
  it("écrit l'instantané et ses lignes, dates en AAAA-MM-JJ, totaux inconnus = 0", async () => {
    const saved = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20T08:30:00.000Z", { totalBacklinks: null, dofollow: null, rank: null }));
    expect(saved.created).toBe(true);
    const snap = await db.prisma.seoBacklinkSnapshot.findUniqueOrThrow({ where: { id: saved.id }, include: { backlinks: true, domains: true } });
    expect(snap.date).toBe("2026-10-20");
    expect(snap).toMatchObject({ totalBacklinks: 0, dofollow: 0, domainRank: null, referringDomains: 20, costUsd: 0.5 });
    expect(snap.backlinks).toHaveLength(3);
    expect(snap.backlinks[0].firstSeen).toBe("2026-09-01");
    expect(snap.domains).toHaveLength(3);

    const stored = await store.getSnapshot(siteA.id);
    expect(stored?.summary).toMatchObject({ id: saved.id, date: "2026-10-20", rank: null, authority: null });
    expect(stored?.distributions.anchors).toHaveLength(1);
    expect(stored?.distributions.referringPages).toBe(80);
  });

  it("les domaines en double sont écartés, de grandes listes passent par paquets", async () => {
    const big = snapshotData("2026-10-20", {}, 1200, 1100);
    big.referringDomainRows.push({ domain: "SRC0.com", rank: 1, backlinks: 1, firstSeen: null, country: null });
    const saved = await store.saveSnapshot(siteA.id, big);
    expect(await db.prisma.seoBacklink.count({ where: { snapshotId: saved.id } })).toBe(1200);
    expect(await db.prisma.seoReferringDomain.count({ where: { snapshotId: saved.id } })).toBe(1100);
  });

  it("répartitions illisibles : repli sur des répartitions vides", async () => {
    const saved = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20"));
    await db.prisma.seoBacklinkSnapshot.update({ where: { id: saved.id }, data: { breakdown: "pas du json" } });
    const stored = await store.getSnapshot(siteA.id, saved.id);
    expect(stored?.distributions).toEqual(storeMod.emptyDistributions());
  });

  it("listSnapshots : date croissante, isolation par site", async () => {
    await store.saveSnapshot(siteA.id, snapshotData("2026-10-20"));
    await store.saveSnapshot(siteA.id, snapshotData("2026-09-20"));
    await store.saveSnapshot(siteB.id, snapshotData("2026-10-01"));
    expect((await store.listSnapshots(siteA.id)).map((s) => s.date)).toEqual(["2026-09-20", "2026-10-20"]);
    expect((await store.listSnapshots(siteB.id)).map((s) => s.date)).toEqual(["2026-10-01"]);
  });
});

describe("magasin : idempotence, remplacement, rétention", () => {
  it("même jour sans coût : created:false, rien n'est écrit", async () => {
    const first = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", { costUsd: 0.5 }));
    const again = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20T20:00:00Z", { costUsd: 0, totalBacklinks: 999 }, 5, 5));
    expect(again).toEqual({ id: first.id, created: false });
    expect(await db.prisma.seoBacklinkSnapshot.count({ where: { siteId: siteA.id } })).toBe(1);
    expect((await store.getSnapshot(siteA.id))?.summary.totalBacklinks).toBe(100);
  });

  it("même jour payant : l'instantané est remplacé, anciennes lignes supprimées", async () => {
    const first = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", { costUsd: 0.5 }));
    const second = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", { costUsd: 0.4, totalBacklinks: 777 }, 1, 1));
    expect(second.created).toBe(true);
    expect(second.id).not.toBe(first.id);
    expect(await db.prisma.seoBacklinkSnapshot.count({ where: { siteId: siteA.id } })).toBe(1);
    expect(await db.prisma.seoBacklink.count({ where: { snapshotId: first.id } })).toBe(0);
    expect((await store.getSnapshot(siteA.id))?.summary.totalBacklinks).toBe(777);
  });

  it("le même jour sur un AUTRE site n'est pas touché", async () => {
    await store.saveSnapshot(siteB.id, snapshotData("2026-10-20"));
    const saved = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", { costUsd: 0 }));
    expect(saved.created).toBe(true);
  });

  it("rétention : le 13e instantané supprime le plus ancien avec ses lignes (autre site intact)", async () => {
    await store.saveSnapshot(siteB.id, snapshotData("2025-01-01"));
    const ids: string[] = [];
    for (let m = 1; m <= SNAPSHOT_RETENTION + 1; m++) {
      const date = `2026-${String(((m - 1) % 12) + 1).padStart(2, "0")}-15`;
      const year = m > 12 ? "2027" : "2026";
      ids.push((await store.saveSnapshot(siteA.id, snapshotData(`${year}${date.slice(4)}`))).id);
    }
    const series = await store.listSnapshots(siteA.id);
    expect(series).toHaveLength(SNAPSHOT_RETENTION);
    expect(series[0].date).toBe("2026-02-15");
    expect(await db.prisma.seoBacklinkSnapshot.findUnique({ where: { id: ids[0] } })).toBeNull();
    expect(await db.prisma.seoBacklink.count({ where: { snapshotId: ids[0] } })).toBe(0);
    expect(await db.prisma.seoReferringDomain.count({ where: { snapshotId: ids[0] } })).toBe(0);
    expect(await store.listSnapshots(siteB.id)).toHaveLength(1);
  });

  it("cascade : supprimer le site supprime instantanés et lignes", async () => {
    const saved = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20"));
    await db.prisma.site.delete({ where: { id: siteA.id } });
    expect(await db.prisma.seoBacklinkSnapshot.count({ where: { id: saved.id } })).toBe(0);
    expect(await db.prisma.seoBacklink.count({ where: { snapshotId: saved.id } })).toBe(0);
    expect(await db.prisma.seoReferringDomain.count({ where: { snapshotId: saved.id } })).toBe(0);
  });
});

describe("magasin : pagination, tri, recherche, isolation", () => {
  it("domaines : tri par rang (inconnu en dernier), pagination, recherche", async () => {
    const { id } = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", {}, 3, 30));
    const page1 = await store.pageDomains(siteA.id, id, { taille: 10 });
    expect(page1).toMatchObject({ total: 30, page: 1, pageSize: 10 });
    expect(page1?.items[0]).toMatchObject({ domain: "src29.com", rank: 3000 });
    const all = await store.allDomains(siteA.id, id);
    expect(all?.length).toBe(30);
    expect(all?.at(-1)?.rank).toBeNull();
    const asc = await store.pageDomains(siteA.id, id, { tri: "domaine", taille: 3 });
    expect(asc?.items.map((d) => d.domain)).toEqual(["src0.com", "src1.com", "src10.com"]);
    const desc = await store.pageDomains(siteA.id, id, { tri: "liens", ordre: "desc", taille: 1 });
    expect(desc?.items[0].backlinks).toBe(30);
    const search = await store.pageDomains(siteA.id, id, { q: "SRC2" });
    expect(search?.total).toBe(11);
    const beyond = await store.pageDomains(siteA.id, id, { page: 99 });
    expect(beyond).toMatchObject({ items: [], total: 30 });
  });

  it("la taille est bornée", async () => {
    const { id } = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", {}, 3, 150));
    expect((await store.pageDomains(siteA.id, id, { taille: 100000 }))?.items).toHaveLength(100);
    expect((await store.pageDomains(siteA.id, id))?.pageSize).toBe(25);
  });

  it("liens : filtre dofollow, recherche sur URL et ancre, tri", async () => {
    const { id } = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", {}, 6, 1));
    expect((await store.pageLinks(siteA.id, id, { dofollow: "oui" }))?.total).toBe(3);
    expect((await store.pageLinks(siteA.id, id, { dofollow: "non" }))?.total).toBe(3);
    expect((await store.pageLinks(siteA.id, id, { dofollow: "tous" }))?.total).toBe(6);
    expect((await store.pageLinks(siteA.id, id, { q: "ancre 4" }))?.items.map((l) => l.anchor)).toEqual(["ancre 4"]);
    expect((await store.pageLinks(siteA.id, id, { q: "src5.com" }))?.total).toBe(1);
    const byRank = await store.pageLinks(siteA.id, id, { tri: "rang", ordre: "desc" });
    expect(byRank?.items[0]).toMatchObject({ domainRank: 600, domainFrom: "src5.com" });
    expect(byRank?.items.at(-1)?.domainRank).toBeNull();
    const bySource = await store.pageLinks(siteA.id, id, { tri: "source", ordre: "asc", taille: 2 });
    expect(bySource?.items.map((l) => l.urlFrom)).toEqual(["https://src0.com/page", "https://src1.com/page"]);
  });

  it("isolation : un instantané d'un autre site est introuvable", async () => {
    const { id } = await store.saveSnapshot(siteA.id, snapshotData("2026-10-20"));
    expect(await store.pageDomains(siteB.id, id)).toBeNull();
    expect(await store.pageLinks(siteB.id, id)).toBeNull();
    expect(await store.allDomains(siteB.id, id)).toBeNull();
    expect(await store.getSnapshot(siteB.id, id)).toBeNull();
    const other = await store.saveSnapshot(siteB.id, snapshotData("2026-10-19"));
    expect(await store.loadSnapshotDiffSides(siteA.id, id, other.id)).toBeNull();
    const err = await reject(service.getDomainsPage(makeDeps(null), siteB, id, {}));
    expect(err).toMatchObject({ status: 404 });
  });

  it("mots-clés suivis et concurrents du site", async () => {
    await db.prisma.seoKeyword.create({ data: { siteId: siteA.id, seoSiteId: siteA.id, siteDomain: "exemple.com", query: "agence web", status: "TRACKED" } });
    await db.prisma.seoKeyword.create({ data: { siteId: siteA.id, seoSiteId: siteA.id, siteDomain: "exemple.com", query: "refusé", status: "REJECTED" } });
    await db.prisma.siteCompetitor.create({ data: { siteId: siteA.id, domain: "rival.com" } });
    expect(await store.trackedKeywords(siteA.id)).toEqual(["agence web"]);
    expect(await store.competitorDomains(siteA.id)).toEqual(["rival.com"]);
    expect(await store.competitorDomains(siteB.id)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────
// Service
// ─────────────────────────────────────────────────────────────

describe("service : aperçu", () => {
  it("sans identifiants et sans donnée : lisible, devis complet, aucun appel", async () => {
    const overview = await service.getOverview(makeDeps(null), siteA);
    expect(overview).toMatchObject({ siteId: siteA.id, domain: "exemple.com", configured: false, latest: null, previous: null, series: [], diff: null, distributions: null });
    expect(overview.quote.lines).toHaveLength(5);
    expect(overview.quote.allCached).toBe(false);
    expect(overview.spend).toMatchObject({ spentUsd: 0, capUsd: 50, remainingUsd: 50, paused: false });
  });

  it("avec deux instantanés : dernier, précédent, compteurs de nouveaux/perdus", async () => {
    await store.saveSnapshot(siteA.id, snapshotData("2026-09-20", {}, 3, 3));
    await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", {}, 2, 2));
    await db.prisma.siteCompetitor.create({ data: { siteId: siteA.id, domain: "rival.com" } });
    const overview = await service.getOverview(makeDeps(null), siteA);
    expect(overview.latest?.date).toBe("2026-10-20");
    expect(overview.previous?.date).toBe("2026-09-20");
    expect(overview.series).toHaveLength(2);
    expect(overview.diff).toMatchObject({ newLinks: 0, lostLinks: 1, newDomains: 0, lostDomains: 1, previousDate: "2026-09-20" });
    expect(overview.competitors).toEqual(["rival.com"]);
    expect(overview.distributions?.anchors).toHaveLength(1);
  });
});

describe("service : relevé", () => {
  it("nominal : 5 appels, instantané enregistré, aperçu à jour, dépense au compteur du client", async () => {
    await db.prisma.seoKeyword.create({ data: { siteId: siteA.id, seoSiteId: siteA.id, siteDomain: "exemple.com", query: "agence web", status: "TRACKED" } });
    const fake = fakeClient();
    const deps = makeDeps(fake);
    const quote = (await service.getOverview(deps, siteA)).quote;
    const res = await service.runSurveyForSite(deps, siteA, { maxCostUsd: quote.payableUsd });
    expect(fake.calls.map((c) => c.name)).toEqual(["summary", "domains", "links", "anchors", "history"]);
    expect(res).toMatchObject({ created: true, fromCacheOnly: false, costUsd: 0.51 });
    expect(res.snapshot).toMatchObject({ date: "2026-10-24", rank: 500, authority: 50, totalBacklinks: 200, costUsd: 0.51 });
    expect(res.overview.latest?.id).toBe(res.snapshot.id);
    expect(res.overview.quote.allCached).toBe(true);
    expect(await db.prisma.seoBacklink.count({ where: { snapshotId: res.snapshot.id } })).toBe(2);
    expect(await db.prisma.seoReferringDomain.count({ where: { snapshotId: res.snapshot.id } })).toBe(2);
  });

  it("2e relevé 100 % cache : aucun appel, coût 0, created:false", async () => {
    const deps = makeDeps(fakeClient());
    await service.runSurveyForSite(deps, siteA, { maxCostUsd: 5 });
    const fake2 = fakeClient();
    const again = await service.runSurveyForSite({ ...deps, client: () => fake2.client }, siteA, { maxCostUsd: 0 });
    expect(fake2.calls).toHaveLength(0);
    expect(again).toMatchObject({ created: false, fromCacheOnly: true, costUsd: 0 });
    expect(await db.prisma.seoBacklinkSnapshot.count({ where: { siteId: siteA.id } })).toBe(1);
  });

  it("actualiser : tout est rappelé et l'instantané du jour est remplacé", async () => {
    const deps = makeDeps(fakeClient());
    await service.runSurveyForSite(deps, siteA, { maxCostUsd: 5 });
    const fake2 = fakeClient({ links: 1 });
    const res = await service.runSurveyForSite({ ...deps, client: () => fake2.client }, siteA, { maxCostUsd: 5, actualiser: true });
    expect(fake2.calls).toHaveLength(5);
    expect(res.created).toBe(true);
    expect(await db.prisma.seoBacklinkSnapshot.count({ where: { siteId: siteA.id } })).toBe(1);
  });

  it("cost_changed : devis recalculé au-dessus du coût vu, aucun appel", async () => {
    const fake = fakeClient();
    const err = await reject(service.runSurveyForSite(makeDeps(fake), siteA, { maxCostUsd: 0.1 }));
    expect(err).toMatchObject({ status: 409, code: "cost_changed" });
    expect(err.message).toContain("0,1517 $");
    expect(fake.calls).toHaveLength(0);
  });

  it("cap_reached : devis au-dessus de ce qu'il reste du plafond", async () => {
    const fake = fakeClient();
    const err = await reject(service.runSurveyForSite(makeDeps(fake, { capUsd: 0.1 }), siteA, { maxCostUsd: 5 }));
    expect(err).toMatchObject({ status: 402, code: "cap_reached" });
    expect(fake.calls).toHaveLength(0);
  });

  it("not_configured : 503 sans identifiants ; site archivé : 409", async () => {
    expect(await reject(service.runSurveyForSite(makeDeps(null), siteA, { maxCostUsd: 5 }))).toMatchObject({ status: 503, code: "not_configured" });
    const fake = fakeClient();
    const archived = await reject(service.runSurveyForSite(makeDeps(fake), { ...siteA, archivedAt: new Date() }, { maxCostUsd: 5 }));
    expect(archived).toMatchObject({ status: 409, code: "site_archived" });
    expect(fake.calls).toHaveLength(0);
  });

  it("souscription absente : 403 subscription_missing, les données déjà enregistrées restent lisibles", async () => {
    await store.saveSnapshot(siteA.id, snapshotData("2026-10-01"));
    const fake = fakeClient({ failAll: translateApiError(null, 40204, "no subscription") });
    const deps = makeDeps(fake);
    const err = await reject(service.runSurveyForSite(deps, siteA, { maxCostUsd: 5 }));
    expect(err).toMatchObject({ status: 403, code: "subscription_missing", message: SUBSCRIPTION_MISSING_MESSAGE });
    const overview = await service.getOverview(deps, siteA);
    expect(overview.latest?.date).toBe("2026-10-01");
  });

  it("autre erreur DataForSEO : 502 avec le message traduit, sans identifiant", async () => {
    const fake = fakeClient({ failAll: new DataForSeoApiError("unavailable", "DataForSEO est momentanément indisponible : réessayez dans quelques minutes.") });
    const err = await reject(service.runSurveyForSite(makeDeps(fake), siteA, { maxCostUsd: 5 }));
    expect(err).toMatchObject({ status: 502, code: "unavailable" });
    expect(err.message).toContain("indisponible");
  });
});

describe("service : nouveaux et perdus", () => {
  it("un seul instantané : page vide ; deux : listes paginées", async () => {
    await store.saveSnapshot(siteA.id, snapshotData("2026-09-20", {}, 3, 3));
    const empty = await service.getDiffPage(makeDeps(null), siteA, { genre: "liens", sens: "perdus" });
    expect(empty).toMatchObject({ items: [], total: 0 });
    await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", {}, 2, 2));
    const lost = await service.getDiffPage(makeDeps(null), siteA, { genre: "liens", sens: "perdus" });
    expect(lost.total).toBe(1);
    expect((lost.items[0] as { urlFrom: string }).urlFrom).toBe("https://src2.com/page");
    const news = await service.getDiffPage(makeDeps(null), siteA, { genre: "domaines", sens: "nouveaux" });
    expect(news.total).toBe(0);
  });
});

describe("service : comparaison avec les concurrents", () => {
  async function withCompetitors(...domains: string[]) {
    for (const domain of domains) await db.prisma.siteCompetitor.create({ data: { siteId: siteA.id, domain } });
  }

  it("GET sans identifiants : not_configured, n'appelle rien ; site seul ; données du dernier instantané", async () => {
    await withCompetitors("rival.com");
    await store.saveSnapshot(siteA.id, snapshotData("2026-10-20"));
    const env = await service.getComparison(makeDeps(null), siteA);
    expect(env.status).toBe("not_configured");
    expect(env.comparison?.rows[0]).toMatchObject({ isOwn: true, authority: 42, backlinks: 100 });
    expect(env.comparison?.missing).toEqual(["rival.com"]);
    expect(env.quote.lines.map((l) => l.id)).toEqual(["rival.com"]);
  });

  it("sans concurrent : ready, rien à payer", async () => {
    const env = await service.getComparison(makeDeps(fakeClient()), siteA);
    expect(env.status).toBe("ready");
    expect(env.comparison).toBeNull();
  });

  it("concurrents partiellement en cache : seul le manquant est appelé", async () => {
    await withCompetitors("rival.com", "autre-rival.com");
    const fake = fakeClient();
    const deps = makeDeps(fake);
    const first = await service.runComparison({ ...deps }, siteA, { maxCostUsd: 0.04 });
    expect(first.status).toBe("ready");
    expect(fake.calls.map((c) => (c.params as { target: string }).target).sort()).toEqual(["autre-rival.com", "rival.com"]);

    await withCompetitors("troisieme.com");
    const fake2 = fakeClient();
    const deps2 = { ...deps, client: () => fake2.client };
    const before = await service.getComparison(deps2, siteA);
    expect(before.status).toBe("needs_call");
    expect(before.quote.payableUsd).toBe(0.02);
    const after = await service.runComparison(deps2, siteA, { maxCostUsd: before.quote.payableUsd });
    expect(fake2.calls.map((c) => (c.params as { target: string }).target)).toEqual(["troisieme.com"]);
    expect(after.status).toBe("ready");
    expect(after.comparison?.rows).toHaveLength(4);
  });

  it("un échec après des succès : les succès restent en cache ; souscription => 403", async () => {
    await withCompetitors("a.com", "b.com");
    const fake = fakeClient({ failSummaryFor: { "b.com": translateApiError(null, 40204, "subscription") } });
    const deps = makeDeps(fake);
    const err = await reject(service.runComparison(deps, siteA, { maxCostUsd: 1 }));
    expect(err).toMatchObject({ status: 403, code: "subscription_missing" });
    const env = await service.getComparison(deps, siteA);
    expect(env.comparison?.rows.map((r) => r.domain)).toContain("a.com");
    expect(env.comparison?.missing).toEqual(["b.com"]);
    expect(env.status).toBe("needs_call");
  });

  it("gardes : cost_changed, cap_reached, archivé", async () => {
    await withCompetitors("a.com");
    expect(await reject(service.runComparison(makeDeps(fakeClient()), siteA, { maxCostUsd: 0 }))).toMatchObject({ status: 409, code: "cost_changed" });
    expect(await reject(service.runComparison(makeDeps(fakeClient(), { capUsd: 0.01 }), siteA, { maxCostUsd: 1 }))).toMatchObject({ status: 402, code: "cap_reached" });
    expect(await reject(service.runComparison(makeDeps(fakeClient()), { ...siteA, archivedAt: new Date() }, { maxCostUsd: 1 }))).toMatchObject({ status: 409, code: "site_archived" });
    const env = await service.getComparison(makeDeps(fakeClient(), { capUsd: 0.01 }), siteA);
    expect(env.status).toBe("cap_reached");
  });
});

describe("service : exports", () => {
  it("sans donnée : 409 no_data pour chaque type", async () => {
    for (const type of ["domaines", "liens", "ancres", "nouveaux-perdus", "concurrents", "evolution"] as const) {
      expect(await reject(service.getExport(makeDeps(null), siteA, type))).toMatchObject({ status: 409, code: "no_data" });
    }
  });

  it("avec données : CSV nommé, BOM, ne facture jamais", async () => {
    await store.saveSnapshot(siteA.id, snapshotData("2026-09-20", {}, 3, 3));
    await store.saveSnapshot(siteA.id, snapshotData("2026-10-20", {}, 2, 2));
    const fake = fakeClient();
    const deps = makeDeps(fake);
    const domaines = await service.getExport(deps, siteA, "domaines");
    expect(domaines.filename).toBe("backlinks-domaines-exemple.com-2026-10-24.csv");
    expect(domaines.csv.charCodeAt(0)).toBe(0xfeff);
    expect(domaines.csv).toContain("src1.com");
    expect((await service.getExport(deps, siteA, "liens")).csv).toContain("https://src0.com/page");
    expect((await service.getExport(deps, siteA, "ancres")).csv).toContain("Marque");
    expect((await service.getExport(deps, siteA, "nouveaux-perdus")).csv).toContain("Perdu");
    expect((await service.getExport(deps, siteA, "evolution")).csv.split("\r\n").length).toBeGreaterThan(3);
    expect((await service.getExport(deps, siteA, "concurrents")).csv).toContain("exemple.com");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("libellé de dépense", () => {
  it("SERVICE_LABELS connaît la clé backlinks", () => {
    expect(serviceLabel("backlinks")).toBe("Backlinks et autorité de domaine");
  });
});
