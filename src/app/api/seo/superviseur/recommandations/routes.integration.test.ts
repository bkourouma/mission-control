import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecommendationChangeDto, RecommendationDetailDto, RecommendationListDto } from "@/components/seo/superviseur/types";
import type { RecommendationCandidate, RecommendationStatus } from "@/lib/seo/superviseur/types";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

/**
 * Routes /api/seo/superviseur/recommandations/** contre une VRAIE base SQLite temporaire (migrations réelles) :
 * les gestionnaires exportés sont appelés directement, comme le fait Next.
 */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/seo/superviseur/store");
let journal: typeof import("@/lib/seo/superviseur/journal");
let listRoute: typeof import("./route");
let detailRoute: typeof import("./[id]/route");
let dismissRoute: typeof import("./[id]/rejeter/route");
let reopenRoute: typeof import("./[id]/rouvrir/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-superviseur-routes-"));
  const url = toUrl(join(dir, "routes.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  store = await import("@/lib/seo/superviseur/store");
  journal = await import("@/lib/seo/superviseur/journal");
  listRoute = await import("./route");
  detailRoute = await import("./[id]/route");
  dismissRoute = await import("./[id]/rejeter/route");
  reopenRoute = await import("./[id]/rouvrir/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const BASE = "http://localhost/api/seo/superviseur/recommandations";
const get = (query = "") => new NextRequest(`${BASE}${query ? `?${query}` : ""}`);
const post = (id: string, action: string, body?: string) =>
  new NextRequest(`${BASE}/${id}/${action}`, { method: "POST", ...(body !== undefined ? { headers: { "content-type": "application/json" }, body } : {}) });
/** Contexte de route typé par Next (RouteContext) : seul `params` est utilisé par les gestionnaires. */
const ctx = <T>(id: string) => ({ params: Promise.resolve({ id }) }) as unknown as T;
const json = async <T>(res: Response) => (await res.json()) as T;

const list = async (query = "") => {
  const res = await listRoute.GET(get(query));
  return { res, body: await json<RecommendationListDto>(res) };
};
const titles = (b: RecommendationListDto) => b.items.map((i) => i.title);

interface Seed {
  alpha: string;
  beta: string;
  charlie: string;
  ids: Record<string, string>;
}
let seed: Seed;

const T = (jour: number) => new Date(`2026-10-${String(jour).padStart(2, "0")}T08:00:00.000Z`);

beforeEach(async () => {
  await db.prisma.seoEvidence.deleteMany();
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.auditStructuredIssue.deleteMany();
  await db.prisma.auditIssue.deleteMany();
  await db.prisma.auditPage.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.seoActionRun.deleteMany();
  await db.prisma.seoRecommendation.deleteMany();
  await db.prisma.claudeRun.deleteMany();
  await db.prisma.site.deleteMany();

  const alpha = await db.prisma.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } });
  const beta = await db.prisma.site.create({ data: { name: "Bêta", domain: "beta.test", scopeValue: "beta.test" } });
  const charlie = await db.prisma.site.create({ data: { name: "Charlie", domain: "charlie.test", scopeValue: "charlie.test", archivedAt: T(5) } });

  const ids: Record<string, string> = {};
  const add = async (nom: string, c: RecommendationCandidate, jour: number, status?: RecommendationStatus) => {
    const { recommendation } = await store.upsertRecommendation(c, T(jour));
    if (status) await db.prisma.seoRecommendation.update({ where: { id: recommendation.id }, data: { status } });
    ids[nom] = recommendation.id;
  };
  await add("a1", { siteId: alpha.id, source: "AUDIT", key: "a1", title: "Meta description manquante", priority: "HIGH", kind: "CODE" }, 1);
  await add("a2", { siteId: alpha.id, source: "ALERT", key: "a2", title: "Lien cassé sur le blog", priority: "LOW", kind: "CODE" }, 2);
  await add("a3", { siteId: alpha.id, source: "IDEA", key: "a3", title: "Nouvel article pilier", priority: "MEDIUM", kind: "WORDPRESS_DRAFT" }, 3, "APPROVED");
  await add("a4", { siteId: alpha.id, source: "AUDIT", key: "a4", title: "Backlinks à acquérir", priority: "HIGH", kind: "EXTERNAL_MANUAL" }, 4, "DISMISSED");
  await add("b1", { siteId: beta.id, source: "AGENT", key: "b1", title: "Réécrire la page d'accueil", priority: "MEDIUM", kind: "CODE" }, 6);
  await add("b2", { siteId: beta.id, source: "SEARCH_CONSOLE", key: "b2", title: "Requête en baisse", priority: "HIGH", kind: "CODE" }, 7, "DONE");
  await add(
    "c1",
    { siteId: charlie.id, source: "POSITIONS", key: "c1", title: "Position perdue", priority: "LOW", kind: "EXTERNAL_AUTO", pageUrl: "https://charlie.test/tarifs" },
    8,
  );
  seed = { alpha: alpha.id, beta: beta.id, charlie: charlie.id, ids };
});

describe("GET /recommandations", () => {
  it("sans filtre : tout, trié HIGH puis MEDIUM puis LOW, en-tête no-store", async () => {
    const { res, body } = await list();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(body.total).toBe(7);
    expect(body.limit).toBe(50);
    expect(body.offset).toBe(0);
    expect(body.items.map((i) => i.priority)).toEqual(["HIGH", "HIGH", "HIGH", "MEDIUM", "MEDIUM", "LOW", "LOW"]);
    // À priorité égale : le plus récemment vu d'abord.
    expect(body.items.slice(0, 3).map((i) => i.id)).toEqual([seed.ids.b2, seed.ids.a4, seed.ids.a1]);
  });

  it("joint le site (archivé compris) et sérialise les dates en ISO", async () => {
    const { body } = await list();
    const a1 = body.items.find((i) => i.id === seed.ids.a1)!;
    expect(a1.site).toEqual({ id: seed.alpha, name: "Alpha", domain: "alpha.test", archived: false });
    expect(a1.firstSeenAt).toBe("2026-10-01T08:00:00.000Z");
    expect(a1.decidedAt).toBeNull();
    expect(typeof a1.createdAt).toBe("string");
    const c1 = body.items.find((i) => i.id === seed.ids.c1)!;
    expect(c1.site).toMatchObject({ name: "Charlie", archived: true });
  });

  it("liste tous les sites, archivés compris, triés par nom", async () => {
    const { body } = await list();
    expect(body.sites.map((s) => s.name)).toEqual(["Alpha", "Bêta", "Charlie"]);
    expect(body.sites.map((s) => s.archived)).toEqual([false, false, true]);
  });

  it("tri « recent » : par dernière vue décroissante", async () => {
    const { body } = await list("sort=recent");
    expect(body.items[0].id).toBe(seed.ids.c1);
    expect(body.items[6].id).toBe(seed.ids.a1);
  });

  it("filtre par site (un, plusieurs, paramètre répété)", async () => {
    expect((await list(`site=${seed.beta}`)).body.total).toBe(2);
    expect((await list(`site=${seed.beta},${seed.charlie}`)).body.total).toBe(3);
    expect((await list(`site=${seed.beta}&site=${seed.charlie}`)).body.total).toBe(3);
    expect((await list("site=inconnu")).body.total).toBe(0);
  });

  it("filtre par statut, priorité, type et source", async () => {
    expect(titles((await list("status=PROPOSED")).body).sort()).toEqual(
      ["Lien cassé sur le blog", "Meta description manquante", "Position perdue", "Réécrire la page d'accueil"].sort(),
    );
    expect((await list("status=DISMISSED,DONE")).body.total).toBe(2);
    expect((await list("priority=LOW")).body.total).toBe(2);
    expect((await list("priority=HIGH,MEDIUM")).body.total).toBe(5);
    expect(titles((await list("kind=WORDPRESS_DRAFT")).body)).toEqual(["Nouvel article pilier"]);
    expect((await list("kind=EXTERNAL_MANUAL,EXTERNAL_AUTO")).body.total).toBe(2);
    expect((await list("source=AUDIT")).body.total).toBe(2);
    expect(titles((await list("source=AGENT")).body)).toEqual(["Réécrire la page d'accueil"]);
  });

  it("statut RESOLVED : filtre et compteur", async () => {
    await db.prisma.seoRecommendation.update({ where: { id: seed.ids.a2 }, data: { status: "RESOLVED" } });
    const { res, body } = await list("status=RESOLVED");
    expect(res.status).toBe(200);
    expect(titles(body)).toEqual(["Lien cassé sur le blog"]);
    expect(body.items[0].status).toBe("RESOLVED");
    expect(body.counts.RESOLVED).toBe(1);
    expect(body.counts.PROPOSED).toBe(3);
  });

  it("expose integrationBranch et dismissReason dans la liste et le détail", async () => {
    await db.prisma.seoRecommendation.update({ where: { id: seed.ids.a1 }, data: { integrationBranch: "claude/seo-meta", dismissReason: "Raison" } });
    const item = (await list()).body.items.find((i) => i.id === seed.ids.a1)!;
    expect(item).toMatchObject({ integrationBranch: "claude/seo-meta", dismissReason: "Raison" });
    const detail = await json<RecommendationDetailDto>(await detailRoute.GET(get(), ctx(seed.ids.a1)));
    expect(detail.recommendation).toMatchObject({ integrationBranch: "claude/seo-meta", dismissReason: "Raison" });
    const autre = (await list()).body.items.find((i) => i.id === seed.ids.a2)!;
    expect(autre).toMatchObject({ integrationBranch: null, dismissReason: null });
  });

  it("recherche sur le titre et sur l'adresse de la page", async () => {
    expect(titles((await list("q=meta")).body)).toEqual(["Meta description manquante"]);
    expect(titles((await list("q=tarifs")).body)).toEqual(["Position perdue"]);
    expect((await list("q=zzzz")).body.total).toBe(0);
  });

  it("filtres combinés", async () => {
    const { body } = await list(`site=${seed.alpha}&status=PROPOSED,APPROVED&priority=HIGH,LOW&kind=CODE&source=AUDIT,ALERT&q=lien`);
    expect(titles(body)).toEqual(["Lien cassé sur le blog"]);
    expect((await list(`site=${seed.alpha}&priority=HIGH&status=DONE`)).body.total).toBe(0);
  });

  it("paramètres présents mais vides : aucun filtre", async () => {
    const { body } = await list("site=&status=&priority=&kind=&source=&q=&limit=&offset=");
    expect(body.total).toBe(7);
    expect(body.limit).toBe(50);
  });

  it("pagination : limit, offset, total conservé, bornes", async () => {
    const p1 = (await list("limit=3&offset=0")).body;
    const p2 = (await list("limit=3&offset=3")).body;
    const p3 = (await list("limit=3&offset=6")).body;
    expect([p1.items.length, p2.items.length, p3.items.length]).toEqual([3, 3, 1]);
    expect(p1.total).toBe(7);
    expect(p3.total).toBe(7);
    const tous = [...p1.items, ...p2.items, ...p3.items].map((i) => i.id);
    expect(new Set(tous).size).toBe(7);

    expect((await list("limit=3&offset=50")).body.items).toEqual([]);
    expect((await list("limit=3&offset=50")).body.total).toBe(7);
    expect((await list("limit=9999")).body.limit).toBe(200);
    expect((await list("limit=0")).body.limit).toBe(1);
    expect((await list("offset=-5")).body.offset).toBe(0);
  });

  it("compteurs par statut : par site demandé, indépendants des autres filtres", async () => {
    const tous = (await list()).body.counts;
    expect(tous).toMatchObject({ PROPOSED: 4, APPROVED: 1, DISMISSED: 1, DONE: 1, FAILED: 0, MERGED: 0 });

    const alpha = (await list(`site=${seed.alpha}`)).body.counts;
    expect(alpha).toMatchObject({ PROPOSED: 2, APPROVED: 1, DISMISSED: 1, DONE: 0 });

    // Les autres filtres ne changent pas les compteurs.
    const filtre = await list(`site=${seed.alpha}&status=DISMISSED&priority=HIGH&q=backlinks`);
    expect(filtre.body.total).toBe(1);
    expect(filtre.body.counts).toEqual(alpha);
  });

  it("base sans recommandation : liste vide, compteurs à zéro", async () => {
    await db.prisma.seoRecommendation.deleteMany();
    const { res, body } = await list();
    expect(res.status).toBe(200);
    expect(body.items).toEqual([]);
    expect(body.total).toBe(0);
    expect(Object.values(body.counts).every((n) => n === 0)).toBe(true);
    expect(body.sites).toHaveLength(3);
  });

  it("valeur inconnue : 400 avec un message en français", async () => {
    for (const q of ["status=NOPE", "priority=URGENT", "kind=AUTRE", "source=BLOG", "sort=alpha", "limit=abc"]) {
      const res = await listRoute.GET(get(q));
      expect(res.status, q).toBe(400);
      expect((await json<{ error: string }>(res)).error).toMatch(/Valeur inconnue|nombre entier/);
    }
  });
});

describe("GET /recommandations/[id]", () => {
  it("renvoie la recommandation et le journal des exécutions (le plus récent d'abord)", async () => {
    const id = seed.ids.a3;
    const r1 = await journal.startActionRun(id, "WORDPRESS_DRAFT", T(10));
    await journal.finishActionRun(r1.id, { status: "FAILED", log: "échec réseau" }, T(11));
    const r2 = await journal.startActionRun(id, "WORDPRESS_DRAFT", T(12));
    await journal.finishActionRun(r2.id, { status: "SUCCEEDED", log: "brouillon créé", costUsd: 0.25 }, T(13));

    const res = await detailRoute.GET(get(), ctx(id));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json<RecommendationDetailDto>(res);
    expect(body.recommendation).toMatchObject({ id, status: "APPROVED", site: { name: "Alpha" } });
    expect(body.runs.map((r) => r.id)).toEqual([r2.id, r1.id]);
    expect(body.runs[0]).toMatchObject({ recommendationId: id, status: "SUCCEEDED", costUsd: 0.25, finishedAt: "2026-10-13T08:00:00.000Z" });
    expect(body.runs[0].log).toContain("brouillon créé");
    expect(body.runs[1].status).toBe("FAILED");
  });

  describe("fusion", () => {
    const fusionDe = async (id: string) => (await json<RecommendationDetailDto>(await detailRoute.GET(get(), ctx(id)))).fusion;
    const fusionner = async (id: string, etat: Record<string, unknown>) => {
      await db.prisma.seoRecommendation.update({ where: { id }, data: { prNumber: 7, prState: "MERGED", status: "MERGED" } });
      if (Object.keys(etat).length) await db.prisma.autopilotRecState.create({ data: { recommendationId: id, ...etat } });
    };

    it("sans fusion : null", async () => {
      expect(await fusionDe(seed.ids.a1)).toBeNull();
    });
    it("fusion à la main sur GitHub : origine, login, date et commit", async () => {
      await fusionner(seed.ids.a1, { mergedBy: "USER", mergedByLogin: "octocat", mergedAt: T(20), mergeCommitSha: "abcdef0123456789" });
      expect(await fusionDe(seed.ids.a1)).toMatchObject({ origine: "GITHUB", login: "octocat", le: T(20).toISOString(), commit: "abcdef0123456789" });
      expect((await fusionDe(seed.ids.a1))?.libelle).toContain("octocat");
    });
    it("fusion demandée dans le chat : événement MERGED d'acteur USER", async () => {
      await fusionner(seed.ids.a1, { mergedBy: "AUTOPILOT", mergedAt: T(20), mergeCommitSha: "abc1234" });
      await db.prisma.autopilotEvent.create({ data: { recommendationId: seed.ids.a1, type: "MERGED", actor: "USER", message: "Fusion demandée dans le chat." } });
      expect(await fusionDe(seed.ids.a1)).toMatchObject({ origine: "CHAT", login: null });
    });
    it("fusion automatique de l'autopilote", async () => {
      await fusionner(seed.ids.a1, { mergedBy: "AUTOPILOT", mergedAt: T(20), mergeCommitSha: "abc1234" });
      await db.prisma.autopilotEvent.create({ data: { recommendationId: seed.ids.a1, type: "MERGED", actor: "AUTOPILOT", message: "Fusion automatique." } });
      expect(await fusionDe(seed.ids.a1)).toMatchObject({ origine: "AUTOPILOTE", le: T(20).toISOString() });
    });
    it("pull request fusionnée sans état : INCONNUE, sans date", async () => {
      await fusionner(seed.ids.a1, {});
      expect(await fusionDe(seed.ids.a1)).toMatchObject({ origine: "INCONNUE", login: null, le: null });
    });
  });

  it("sans exécution : journal vide", async () => {
    const body = await json<RecommendationDetailDto>(await detailRoute.GET(get(), ctx(seed.ids.a1)));
    expect(body.runs).toEqual([]);
  });

  it("identifiant inconnu : 404", async () => {
    const res = await detailRoute.GET(get(), ctx("inconnu"));
    expect(res.status).toBe(404);
    expect((await json<{ error: string }>(res)).error).toBe("Recommandation introuvable.");
  });

  it("expose publicationGate / publicationBlockers / publicationWarnings sur READY_TO_MERGE et détail PR CODE (jamais WordPress)", async () => {
    const audit = await db.prisma.siteAudit.create({
      // Récent par rapport à l'horloge réelle : au-delà de 14 jours, un constat d'audit ne bloque plus.
      data: { siteId: seed.alpha, status: "SUCCESS", trigger: "MANUAL", startedAt: new Date(), finishedAt: new Date() },
    });
    const page = await db.prisma.auditPage.create({
      data: { auditId: audit.id, url: "https://alpha.test/tarifs", statusCode: 200 },
    });
    await db.prisma.auditIssue.createMany({
      data: [
        { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" },
        { auditId: audit.id, pageId: page.id, checkId: "description-missing", severity: "WARNING" },
      ],
    });
    await db.prisma.seoRecommendation.update({
      where: { id: seed.ids.a2 },
      data: { status: "READY_TO_MERGE", pageUrl: "https://alpha.test/tarifs", prNumber: 42, prState: "OPEN" },
    });
    await db.prisma.seoRecommendation.update({
      where: { id: seed.ids.a3 },
      data: { status: "READY_TO_MERGE", pageUrl: "https://alpha.test/tarifs" },
    });

    const { body } = await list("status=READY_TO_MERGE");
    const codeItem = body.items.find((i) => i.id === seed.ids.a2)!;
    expect(codeItem.publicationGate?.blocked).toBe(true);
    expect(codeItem.publicationGate?.audit).toMatchObject({ ageDays: 0, stale: false });
    expect(codeItem.publicationBlockers?.map((b) => b.code)).toEqual(["title-missing"]);
    expect(codeItem.publicationWarnings?.map((w) => w.code)).toEqual(["description-missing"]);

    // WordPress : aucun garde-fou exposé
    const wpItem = body.items.find((i) => i.id === seed.ids.a3)!;
    expect(wpItem.publicationGate).toBeUndefined();
    expect(wpItem.publicationBlockers).toBeUndefined();

    // Détail PR CODE
    const detail = await json<RecommendationDetailDto>(await detailRoute.GET(get(), ctx(seed.ids.a2)));
    expect(detail.recommendation.publicationGate?.blocked).toBe(true);
    expect(detail.recommendation.publicationBlockers?.map((b) => b.code)).toEqual(["title-missing"]);
  });

  it("garde-fou illisible : état « contrôle impossible » dans la liste et le détail, sans détail technique ; échec du site d'essai montré sans page visée", async () => {
    await db.prisma.seoRecommendation.update({
      where: { id: seed.ids.a2 },
      data: { status: "READY_TO_MERGE", pageUrl: "https://alpha.test/tarifs", prNumber: 42, prState: "OPEN" },
    });
    const spy = vi.spyOn(db.prisma.siteAudit, "findFirst").mockRejectedValue(new Error("SQLITE_BUSY: database is locked"));
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { body } = await list("status=READY_TO_MERGE");
      const detail = await json<RecommendationDetailDto>(await detailRoute.GET(get(), ctx(seed.ids.a2)));
      for (const item of [body.items.find((i) => i.id === seed.ids.a2)!, detail.recommendation]) {
        expect(item.publicationGate).toMatchObject({ blocked: true, unavailable: true, blockers: [] });
        expect(JSON.stringify(item.publicationGate)).not.toContain("SQLITE");
      }
    } finally {
      spy.mockRestore();
      log.mockRestore();
    }

    await db.prisma.seoRecommendation.update({ where: { id: seed.ids.a2 }, data: { pageUrl: null, integrationState: "BUILD_FAILED" } });
    const { body } = await list("status=READY_TO_MERGE");
    expect(body.items.find((i) => i.id === seed.ids.a2)?.publicationBlockers?.map((b) => b.code)).toEqual(["build_failed"]);
  });
});

describe("POST /recommandations/[id]/rejeter", () => {
  it("rejette sans corps : 200, DISMISSED, decidedAt posé", async () => {
    const res = await dismissRoute.POST(post(seed.ids.a1, "rejeter"), ctx(seed.ids.a1));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { recommendation } = await json<RecommendationChangeDto>(res);
    expect(recommendation).toMatchObject({ id: seed.ids.a1, status: "DISMISSED", site: { name: "Alpha" } });
    expect(recommendation.decidedAt).not.toBeNull();
    expect((await store.getRecommendation(seed.ids.a1))?.status).toBe("DISMISSED");
  });

  it("motif valide : conservé (DTO et base) ; corps objet vide ou vide : dismissReason null", async () => {
    const r1 = await dismissRoute.POST(post(seed.ids.a1, "rejeter", JSON.stringify({ motif: "  Hors périmètre\u0007 du client\nvoir contrat  " })), ctx(seed.ids.a1));
    expect(r1.status).toBe(200);
    expect((await json<RecommendationChangeDto>(r1)).recommendation.dismissReason).toBe("Hors périmètre du client\nvoir contrat");
    expect((await store.getRecommendation(seed.ids.a1))?.dismissReason).toBe("Hors périmètre du client\nvoir contrat");
    const r2 = await dismissRoute.POST(post(seed.ids.a2, "rejeter", "{}"), ctx(seed.ids.a2));
    expect(r2.status).toBe(200);
    expect((await json<RecommendationChangeDto>(r2)).recommendation.dismissReason).toBeNull();
    const r3 = await dismissRoute.POST(post(seed.ids.b1, "rejeter"), ctx(seed.ids.b1));
    expect((await json<RecommendationChangeDto>(r3)).recommendation.dismissReason).toBeNull();
    const r4 = await dismissRoute.POST(post(seed.ids.c1, "rejeter", JSON.stringify({ motif: "   " })), ctx(seed.ids.c1));
    expect((await json<RecommendationChangeDto>(r4)).recommendation.dismissReason).toBeNull();
  });

  it("motif contenant un secret : masqué à la lecture (détail)", async () => {
    const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
    const res = await dismissRoute.POST(post(seed.ids.a1, "rejeter", JSON.stringify({ motif: `essayé avec ${secret}` })), ctx(seed.ids.a1));
    expect(res.status).toBe(200);
    // Même forcé en clair en base, le DTO du détail le masque.
    await db.prisma.seoRecommendation.update({ where: { id: seed.ids.a1 }, data: { dismissReason: `essayé avec ${secret}` } });
    const detail = await detailRoute.GET(get(), ctx(seed.ids.a1));
    const texte = JSON.stringify(await json<RecommendationDetailDto>(detail));
    expect(texte).not.toContain(secret);
    expect(texte).toContain("[masqué]");
  });

  it("rejette une recommandation RESOLVED : 200, DISMISSED", async () => {
    await db.prisma.seoRecommendation.update({ where: { id: seed.ids.a1 }, data: { status: "RESOLVED" } });
    const res = await dismissRoute.POST(post(seed.ids.a1, "rejeter", JSON.stringify({ motif: "Déjà corrigé" })), ctx(seed.ids.a1));
    expect(res.status).toBe(200);
    expect((await json<RecommendationChangeDto>(res)).recommendation).toMatchObject({ status: "DISMISSED", dismissReason: "Déjà corrigé" });
  });

  it("motif de 500 caractères accepté, de 501 refusé (400, rien n'est modifié)", async () => {
    const ok = await dismissRoute.POST(post(seed.ids.a1, "rejeter", JSON.stringify({ motif: "m".repeat(500) })), ctx(seed.ids.a1));
    expect(ok.status).toBe(200);
    const trop = await dismissRoute.POST(post(seed.ids.a2, "rejeter", JSON.stringify({ motif: "m".repeat(501) })), ctx(seed.ids.a2));
    expect(trop.status).toBe(400);
    expect((await json<{ error: string }>(trop)).error).toMatch(/500 caractères/);
    expect((await store.getRecommendation(seed.ids.a2))?.status).toBe("PROPOSED");
  });

  it("corps invalide (JSON cassé, motif non textuel, tableau) : 400", async () => {
    for (const corps of ["{pas du json", JSON.stringify({ motif: 42 }), "[]", '"texte"']) {
      const res = await dismissRoute.POST(post(seed.ids.a1, "rejeter", corps), ctx(seed.ids.a1));
      expect(res.status, corps).toBe(400);
    }
    expect((await store.getRecommendation(seed.ids.a1))?.status).toBe("PROPOSED");
  });

  it("corps trop volumineux : refusé", async () => {
    const res = await dismissRoute.POST(post(seed.ids.a1, "rejeter", JSON.stringify({ motif: "m".repeat(20 * 1024) })), ctx(seed.ids.a1));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect((await store.getRecommendation(seed.ids.a1))?.status).toBe("PROPOSED");
  });

  it("rejeter deux fois : la seconde donne 409", async () => {
    expect((await dismissRoute.POST(post(seed.ids.a1, "rejeter"), ctx(seed.ids.a1))).status).toBe(200);
    const res = await dismissRoute.POST(post(seed.ids.a1, "rejeter"), ctx(seed.ids.a1));
    expect(res.status).toBe(409);
    expect((await json<{ error: string }>(res)).error).toMatch(/Transition refusée/);
  });

  it("depuis un statut qui ne le permet pas (terminé) : 409, statut inchangé", async () => {
    const res = await dismissRoute.POST(post(seed.ids.b2, "rejeter"), ctx(seed.ids.b2));
    expect(res.status).toBe(409);
    expect((await store.getRecommendation(seed.ids.b2))?.status).toBe("DONE");
  });

  it("identifiant inconnu : 404", async () => {
    const res = await dismissRoute.POST(post("inconnu", "rejeter"), ctx("inconnu"));
    expect(res.status).toBe(404);
  });
});

describe("POST /recommandations/[id]/rouvrir", () => {
  it("rouvre une recommandation rejetée : PROPOSED", async () => {
    const res = await reopenRoute.POST(post(seed.ids.a4, "rouvrir"), ctx(seed.ids.a4));
    expect(res.status).toBe(200);
    const { recommendation } = await json<RecommendationChangeDto>(res);
    expect(recommendation).toMatchObject({ id: seed.ids.a4, status: "PROPOSED", site: { name: "Alpha" } });
    expect((await store.getRecommendation(seed.ids.a4))?.status).toBe("PROPOSED");
  });

  it("rejeter puis rouvrir de bout en bout", async () => {
    expect((await dismissRoute.POST(post(seed.ids.b1, "rejeter"), ctx(seed.ids.b1))).status).toBe(200);
    expect((await reopenRoute.POST(post(seed.ids.b1, "rouvrir"), ctx(seed.ids.b1))).status).toBe(200);
    expect((await list(`status=PROPOSED&site=${seed.beta}`)).body.total).toBe(1);
  });

  it("rouvrir efface le motif de rejet", async () => {
    await dismissRoute.POST(post(seed.ids.b1, "rejeter", JSON.stringify({ motif: "Pas pour l'instant" })), ctx(seed.ids.b1));
    const res = await reopenRoute.POST(post(seed.ids.b1, "rouvrir"), ctx(seed.ids.b1));
    expect(res.status).toBe(200);
    expect((await json<RecommendationChangeDto>(res)).recommendation).toMatchObject({ status: "PROPOSED", dismissReason: null });
  });

  it("rouvrir une recommandation déjà PROPOSED (ou DONE) : 409", async () => {
    const r1 = await reopenRoute.POST(post(seed.ids.a1, "rouvrir"), ctx(seed.ids.a1));
    expect(r1.status).toBe(409);
    expect((await json<{ error: string }>(r1)).error).toMatch(/Transition refusée/);
    expect((await reopenRoute.POST(post(seed.ids.b2, "rouvrir"), ctx(seed.ids.b2))).status).toBe(409);
  });

  it("identifiant inconnu : 404", async () => {
    expect((await reopenRoute.POST(post("inconnu", "rouvrir"), ctx("inconnu"))).status).toBe(404);
  });
});

describe("garde d'entrée (proxy) sur ces routes", () => {
  const env = { DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" };
  let proxy: typeof import("@/proxy").proxy;

  beforeAll(async () => {
    proxy = (await import("@/proxy")).proxy;
  });
  beforeEach(() => {
    vi.stubEnv("DASHBOARD_PASSWORD", env.DASHBOARD_PASSWORD);
    vi.stubEnv("ENCRYPTION_KEY", env.ENCRYPTION_KEY);
  });
  afterEach(() => vi.unstubAllEnvs());

  const guard = (path: string, init: { method?: string; cookie?: string; headers?: Record<string, string> } = {}) =>
    proxy(new NextRequest(`http://dashboard.test${path}`, { method: init.method, headers: { ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers } }));
  const passes = (res: Response) => res.headers.get("x-middleware-next") === "1";

  it("sans session : 401 en lecture comme en écriture", async () => {
    for (const [method, path] of [
      ["GET", "/api/seo/superviseur/recommandations"],
      ["GET", "/api/seo/superviseur/recommandations/x"],
      ["POST", "/api/seo/superviseur/recommandations/x/rejeter"],
      ["POST", "/api/seo/superviseur/recommandations/x/rouvrir"],
    ] as const) {
      const res = guard(path, { method, headers: method === "POST" ? { origin: "http://dashboard.test", host: "dashboard.test" } : {} });
      expect(res.status, `${method} ${path}`).toBe(401);
      expect(await res.json()).toEqual({ error: "Non authentifié." });
    }
  });

  it("avec une session complète : la requête passe", () => {
    const secret = sessionSecret(env)!;
    const cookie = `${SESSION_COOKIE}=${signSession(newClaims(true), secret)}`;
    expect(passes(guard("/api/seo/superviseur/recommandations", { cookie }))).toBe(true);
    expect(
      passes(guard("/api/seo/superviseur/recommandations/x/rejeter", { method: "POST", cookie, headers: { origin: "http://dashboard.test", host: "dashboard.test" } })),
    ).toBe(true);
  });

  it("POST d'une autre origine : 403, même avec une session", () => {
    const secret = sessionSecret(env)!;
    const cookie = `${SESSION_COOKIE}=${signSession(newClaims(true), secret)}`;
    for (const action of ["rejeter", "rouvrir"]) {
      const res = guard(`/api/seo/superviseur/recommandations/x/${action}`, { method: "POST", cookie, headers: { origin: "https://evil.example" } });
      expect(res.status).toBe(403);
    }
    expect(guard("/api/seo/superviseur/recommandations/x/rejeter", { method: "POST", headers: { origin: "https://evil.example" } }).status).toBe(403);
  });
});
