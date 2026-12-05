import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeaCandidate } from "@/lib/seo/actions/idea-candidate";
import type { SeoIdeaDto, SeoTaskDto } from "@/lib/seo/actions/types";

/** Routes /api/seo/[siteId]/actions/idees/** contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let refresh: typeof import("@/lib/seo/actions/refresh");
let listRoute: typeof import("./idees/route");
let refreshRoute: typeof import("./idees/actualiser/route");
let itemRoute: typeof import("./idees/[ideaId]/route");
let taskRoute: typeof import("./idees/[ideaId]/tache/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-ideasroutes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  refresh = await import("@/lib/seo/actions/refresh");
  listRoute = await import("./idees/route");
  refreshRoute = await import("./idees/actualiser/route");
  itemRoute = await import("./idees/[ideaId]/route");
  taskRoute = await import("./idees/[ideaId]/tache/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  refresh.resetRefreshCacheForTests();
  await db.prisma.seoTask.deleteMany();
  await db.prisma.seoIdea.deleteMany();
  await db.prisma.seoBusinessGoal.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
const json = async <T>(res: Response) => (await res.json()) as T;
const mkSite = (name: string, data: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, ...data } });
const archive = (siteId: string) => db.prisma.site.update({ where: { id: siteId }, data: { archivedAt: new Date() } });

type ListCtx = Parameters<typeof listRoute.GET>[1];
type RefreshCtx = Parameters<typeof refreshRoute.POST>[1];
type ItemCtx = Parameters<typeof itemRoute.GET>[1];
type TaskCtx = Parameters<typeof taskRoute.POST>[1];

const base = (siteId: string) => `/${siteId}/actions/idees`;
const listCtx = (siteId: string) => ctx<ListCtx>({ siteId });
const itemCtx = (siteId: string, ideaId: string) => ctx<ItemCtx>({ siteId, ideaId });
const taskCtx = (siteId: string, ideaId: string) => ctx<TaskCtx>({ siteId, ideaId });

const STALE = () => new Date(Date.now() - 7 * 3600 * 1000);

let seq = 0;
/** Insère une idée à la main ; `lastSeenAt` récent par défaut (donc non périmée). */
function mkIdea(siteId: string, data: Record<string, unknown> = {}) {
  seq += 1;
  return db.prisma.seoIdea.create({
    data: { siteId, dedupKey: `idea:${siteId}:test:${seq}`, type: "content", source: "audit", title: `Idée ${seq}`, priority: "medium", status: "NEW", lastSeenAt: new Date(), ...data },
  });
}

/** Aucun détail interne ne doit sortir dans un message d'erreur. */
function expectCleanError(body: { error?: string }) {
  expect(typeof body.error).toBe("string");
  expect(body.error).not.toMatch(/prisma|sqlite|stack|at \w+ \(|\.ts|Error:|undefined|ZodError/i);
}

const candidate = (over: Partial<IdeaCandidate> = {}): IdeaCandidate => ({
  type: "technical",
  source: "audit",
  rule: "regle-test",
  subject: "sujet",
  page: null,
  keyword: null,
  title: "Idée générée",
  rationale: {},
  priority: "high",
  ...over,
});

/** Remplace les quatre générateurs par des doublures (le premier produit `out`) ; renvoie les espions. */
function stubGenerators(out: IdeaCandidate[] = [candidate()]) {
  return refresh.DEFAULT_GENERATORS.map((g, i) => vi.spyOn(g, "run").mockResolvedValue(i === 0 ? out : []));
}
const calls = (spies: ReturnType<typeof stubGenerators>) => spies.reduce((n, s) => n + s.mock.calls.length, 0);

const listJson = async (siteId: string, query = "") =>
  json<{ ideas: SeoIdeaDto[]; refreshed: boolean }>(await listRoute.GET(req("GET", `${base(siteId)}${query}`), listCtx(siteId)));

describe("GET /actions/idees", () => {
  it("liste les idées du site, haute priorité d'abord, sans jamais montrer celles d'un autre site", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    await mkIdea(a.id, { title: "Basse", priority: "low" });
    await mkIdea(a.id, { title: "Haute", priority: "high" });
    await mkIdea(a.id, { title: "Moyenne", priority: "medium" });
    await mkIdea(b.id, { title: "Autre site", priority: "high" });

    const res = await listRoute.GET(req("GET", `${base(a.id)}?sans_actualisation=1`), listCtx(a.id));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json<{ ideas: SeoIdeaDto[]; refreshed: boolean }>(res);
    expect(body.refreshed).toBe(false);
    expect(body.ideas.map((i) => i.title)).toEqual(["Haute", "Moyenne", "Basse"]);
    expect(body.ideas.every((i) => i.siteId === a.id)).toBe(true);
  });

  it("renvoie le score d'opportunité et sa décomposition, trié par priorité puis score décroissant (sans score en dernier dans sa priorité)", async () => {
    const s = await mkSite("Alpha");
    // Le score affiché est celui recalculé à la lecture (la valeur enregistrée, ici trompeuse, est ignorée).
    const nul = await mkIdea(s.id, { priority: "high", opportunityScore: 99 });
    const mid = await mkIdea(s.id, { priority: "low", opportunityScore: 12.5, dedupKey: `idea:${s.id}:low-ctr:q`, rationale: JSON.stringify({ impressions: 500, clics: 0, position_moyenne: 3, periode_jours: 30 }) });
    const top = await mkIdea(s.id, { priority: "low", opportunityScore: 1, dedupKey: `idea:${s.id}:low-ctr:r`, rationale: JSON.stringify({ impressions: 900, clics: 0, position_moyenne: 3, periode_jours: 30 }) });
    const lowNul = await mkIdea(s.id, { priority: "low", opportunityScore: 77 });
    const res = await listRoute.GET(req("GET", `${base(s.id)}?sans_actualisation=1`), listCtx(s.id));
    expect(res.status).toBe(200);
    const body = await json<{ ideas: SeoIdeaDto[] }>(res);
    expect(body.ideas.map((i) => i.id)).toEqual([nul.id, top.id, mid.id, lowNul.id]);
    expect(body.ideas.map((i) => i.opportunityScore)).toEqual([null, 90, 50, null]);
    const withBreakdown = body.ideas.find((i) => i.id === mid.id)!;
    expect(withBreakdown.opportunity).toMatchObject({ gainClicks: 50, effort: "small", effortDivisor: 1, valueSource: "default", valuePerResult: 1 });
  });

  it("renvoie la règle et l'adresse absolue de la page de l'idée", async () => {
    const s = await mkSite("Alpha");
    const withPage = await mkIdea(s.id, { dedupKey: `idea:${s.id}:tracked-keyword-without-document:appartement`, page: "/location", keyword: "appartement à louer", rationale: JSON.stringify({ volume_mensuel: 1000, position_actuelle: 21 }) });
    const absolute = await mkIdea(s.id, { page: "http://alpha.com/x" });
    const noPage = await mkIdea(s.id, { dedupKey: `idea:${s.id}:tracked-keyword-without-document:gestion`, keyword: "gestion locative" });
    const body = await listJson(s.id, "?sans_actualisation=1");
    const by = (id: string) => body.ideas.find((i) => i.id === id)!;
    expect(by(withPage.id)).toMatchObject({ rule: "tracked-keyword-without-document", pageUrl: "https://alpha.com/location" });
    expect(by(withPage.id).opportunity?.effort).toBe("medium");
    expect(by(absolute.id).pageUrl).toBe("http://alpha.com/x");
    expect(by(noPage.id)).toMatchObject({ rule: "tracked-keyword-without-document", pageUrl: null });
    expect(by(noPage.id).opportunity?.effort).toBe("large");
  });

  it("filtre par type, statut, priorité et limite", async () => {
    const site = await mkSite("Alpha");
    await mkIdea(site.id, { title: "A", type: "content", priority: "high" });
    await mkIdea(site.id, { title: "B", type: "technical", priority: "low" });
    await mkIdea(site.id, { title: "C", type: "technical", priority: "high", status: "DISMISSED" });
    await mkIdea(site.id, { title: "D", type: "ux", priority: "medium", status: "TASKED" });
    const q = (s: string) => `?sans_actualisation=1&${s}`;

    expect((await listJson(site.id, q(""))).ideas).toHaveLength(4);
    expect((await listJson(site.id, q("type=technical"))).ideas.map((i) => i.title).sort()).toEqual(["B", "C"]);
    expect((await listJson(site.id, q("status=DISMISSED"))).ideas.map((i) => i.title)).toEqual(["C"]);
    expect((await listJson(site.id, q("status=TASKED"))).ideas.map((i) => i.title)).toEqual(["D"]);
    expect((await listJson(site.id, q("priority=high"))).ideas.map((i) => i.title).sort()).toEqual(["A", "C"]);
    expect((await listJson(site.id, q("type=technical&priority=high&status=DISMISSED"))).ideas.map((i) => i.title)).toEqual(["C"]);
    const limited = await listJson(site.id, q("limit=2"));
    expect(limited.ideas).toHaveLength(2);
    expect(limited.ideas[0].priority).toBe("high");
  });

  it("paramètre invalide => 400 en français, sans détail technique", async () => {
    const site = await mkSite("Alpha");
    for (const q of ["status=NOPE", "type=zzz", "priority=urgent", "limit=0", "limit=201", "limit=abc"]) {
      const res = await listRoute.GET(req("GET", `${base(site.id)}?sans_actualisation=1&${q}`), listCtx(site.id));
      expect(res.status, q).toBe(400);
      const body = await json<{ error: string }>(res);
      expect(body.error).toMatch(/paramètre/);
      expectCleanError(body);
    }
  });

  it("site inconnu => 404", async () => {
    const res = await listRoute.GET(req("GET", base("inconnu")), listCtx("inconnu"));
    expect(res.status).toBe(404);
    expectCleanError(await json<{ error: string }>(res));
  });

  describe("actualisation paresseuse", () => {
    it("se déclenche quand les idées sont périmées (refreshed true)", async () => {
      const site = await mkSite("Alpha");
      await mkIdea(site.id, { lastSeenAt: STALE() });
      const spies = stubGenerators();
      const body = await listJson(site.id);
      expect(body.refreshed).toBe(true);
      expect(calls(spies)).toBe(4);
      expect(body.ideas.map((i) => i.title)).toEqual(["Idée générée"]);
    });

    it("se déclenche sur un site sans aucune idée", async () => {
      const site = await mkSite("Alpha");
      const spies = stubGenerators();
      expect((await listJson(site.id)).refreshed).toBe(true);
      expect(calls(spies)).toBe(4);
    });

    it("ne se déclenche pas quand les idées sont fraîches, ni juste après une actualisation", async () => {
      const site = await mkSite("Alpha");
      await mkIdea(site.id, { title: "Fraîche" });
      const spies = stubGenerators();
      const body = await listJson(site.id);
      expect(body.refreshed).toBe(false);
      expect(calls(spies)).toBe(0);
      expect(body.ideas.map((i) => i.title)).toEqual(["Fraîche"]);

      await db.prisma.seoIdea.updateMany({ data: { lastSeenAt: STALE() } });
      refresh.resetRefreshCacheForTests();
      expect((await listJson(site.id)).refreshed).toBe(true);
      expect((await listJson(site.id)).refreshed).toBe(false);
    });

    it("ne se déclenche pas avec sans_actualisation=1", async () => {
      const site = await mkSite("Alpha");
      await mkIdea(site.id, { lastSeenAt: STALE() });
      const spies = stubGenerators();
      const body = await listJson(site.id, "?sans_actualisation=1");
      expect(body.refreshed).toBe(false);
      expect(calls(spies)).toBe(0);
      expect(body.ideas).toHaveLength(1);
    });

    it("ne se déclenche pas sur un site archivé : lecture seule", async () => {
      const site = await mkSite("Alpha");
      await mkIdea(site.id, { lastSeenAt: STALE() });
      await archive(site.id);
      const spies = stubGenerators();
      const res = await listRoute.GET(req("GET", base(site.id)), listCtx(site.id));
      expect(res.status).toBe(200);
      const body = await json<{ ideas: SeoIdeaDto[]; refreshed: boolean }>(res);
      expect(body.refreshed).toBe(false);
      expect(body.ideas).toHaveLength(1);
      expect(calls(spies)).toBe(0);
    });

    it("un générateur en échec ne fait pas échouer la lecture ni fuiter son message", async () => {
      const site = await mkSite("Alpha");
      await mkIdea(site.id, { title: "Gardée", lastSeenAt: STALE() });
      const spies = stubGenerators();
      spies[1].mockRejectedValue(new Error("secret interne"));
      const res = await listRoute.GET(req("GET", base(site.id)), listCtx(site.id));
      expect(res.status).toBe(200);
      const body = await json<{ ideas: SeoIdeaDto[] }>(res);
      expect(JSON.stringify(body)).not.toContain("secret interne");
      expect(body.ideas.map((i) => i.title)).toContain("Gardée");
    });
  });
});

describe("POST /actions/idees/actualiser", () => {
  const refreshPost = (siteId: string, body?: unknown) => refreshRoute.POST(req("POST", `${base(siteId)}/actualiser`, body), ctx<RefreshCtx>({ siteId }));

  it("force l'actualisation (corps vide) et renvoie le résumé et toutes les idées du site", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    await mkIdea(a.id, { title: "Écartée", status: "DISMISSED" });
    await mkIdea(a.id, { title: "Faite", status: "TASKED" });
    await mkIdea(a.id, { title: "Obsolète" });
    await mkIdea(b.id, { title: "Autre site" });
    const spies = stubGenerators();

    const res = await refreshPost(a.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json<{ summary: Record<string, unknown>; ideas: SeoIdeaDto[] }>(res);
    expect(body.summary).toEqual({ created: 1, updated: 0, removed: 1, failedGenerators: [], skipped: false });
    expect(calls(spies)).toBe(4);
    expect(body.ideas.map((i) => i.title).sort()).toEqual(["Faite", "Idée générée", "Écartée"]);
    expect(body.ideas.every((i) => i.siteId === a.id)).toBe(true);
    expect(await db.prisma.seoIdea.count({ where: { siteId: b.id } })).toBe(1);
  });

  it("actualise même quand les idées sont fraîches, et accepte un corps JSON vide", async () => {
    const site = await mkSite("Alpha");
    await mkIdea(site.id);
    const spies = stubGenerators();
    const res = await refreshPost(site.id, {});
    expect(res.status).toBe(200);
    expect(calls(spies)).toBe(4);
  });

  it("signale un générateur en échec sans détail technique", async () => {
    const site = await mkSite("Alpha");
    const spies = stubGenerators();
    spies[2].mockRejectedValue(new Error("secret interne"));
    const res = await refreshPost(site.id);
    expect(res.status).toBe(200);
    const body = await json<{ summary: { failedGenerators: string[] } }>(res);
    expect(body.summary.failedGenerators).toEqual(["ux"]);
    expect(JSON.stringify(body)).not.toContain("secret interne");
  });

  it("site archivé => 409 sans rien lancer ; site inconnu => 404", async () => {
    const site = await mkSite("Alpha");
    await archive(site.id);
    const spies = stubGenerators();
    const res = await refreshPost(site.id);
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ code: "site_archived" });
    expect(calls(spies)).toBe(0);

    const unknown = await refreshPost("inconnu");
    expect(unknown.status).toBe(404);
    expectCleanError(await json<{ error: string }>(unknown));
  });
});

describe("GET/PATCH /actions/idees/[ideaId]", () => {
  it("GET renvoie l'idée ; 404 si inconnue ou d'un autre site ; 404 si site inconnu", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const idea = await mkIdea(a.id, { title: "Mon idée", rationale: JSON.stringify({ clics: 12 }) });
    const other = await mkIdea(b.id);

    const res = await itemRoute.GET(req("GET", `${base(a.id)}/${idea.id}`), itemCtx(a.id, idea.id));
    expect(res.status).toBe(200);
    const body = await json<{ idea: SeoIdeaDto }>(res);
    expect(body.idea).toMatchObject({ id: idea.id, siteId: a.id, title: "Mon idée", status: "NEW", rationale: { clics: 12 } });

    for (const [siteId, ideaId] of [[a.id, other.id], [a.id, "inconnue"], ["inconnu", idea.id]]) {
      const r = await itemRoute.GET(req("GET", `${base(siteId)}/${ideaId}`), itemCtx(siteId, ideaId));
      expect(r.status, `${siteId}/${ideaId}`).toBe(404);
      expectCleanError(await json<{ error: string }>(r));
    }
  });

  it("PATCH écarte puis rétablit l'idée", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    const patch = (status: string) => itemRoute.PATCH(req("PATCH", `${base(site.id)}/${idea.id}`, { status }), itemCtx(site.id, idea.id));

    const dismissed = await patch("DISMISSED");
    expect(dismissed.status).toBe(200);
    expect((await json<{ idea: SeoIdeaDto }>(dismissed)).idea.status).toBe("DISMISSED");
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("DISMISSED");

    const restored = await patch("NEW");
    expect(restored.status).toBe(200);
    expect((await json<{ idea: SeoIdeaDto }>(restored)).idea.status).toBe("NEW");
    // Redemander le même statut est sans effet.
    expect((await patch("NEW")).status).toBe(200);
  });

  it("PATCH sur une idée déjà transformée en tâche => 409 sans rien changer", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id, { status: "TASKED" });
    for (const status of ["NEW", "DISMISSED"]) {
      const res = await itemRoute.PATCH(req("PATCH", `${base(site.id)}/${idea.id}`, { status }), itemCtx(site.id, idea.id));
      expect(res.status).toBe(409);
      expectCleanError(await json<{ error: string }>(res));
    }
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("TASKED");
  });

  it("PATCH : statut inconnu (dont TASKED), champ en trop, corps absent ou invalide => 400", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    const bodies: unknown[] = [{ status: "FINI" }, { status: "TASKED" }, { status: "NEW", title: "x" }, {}, "", "pas du json", ["x"], { status: 3 }];
    for (const b of bodies) {
      const res = await itemRoute.PATCH(req("PATCH", `${base(site.id)}/${idea.id}`, b), itemCtx(site.id, idea.id));
      expect(res.status, JSON.stringify(b)).toBe(400);
      expectCleanError(await json<{ error: string }>(res));
    }
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  });

  it("PATCH : idée d'un autre site => 404 et aucune modification ; site inconnu 404", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const other = await mkIdea(b.id);
    const res = await itemRoute.PATCH(req("PATCH", `${base(a.id)}/${other.id}`, { status: "DISMISSED" }), itemCtx(a.id, other.id));
    expect(res.status).toBe(404);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("NEW");
    const unknown = await itemRoute.PATCH(req("PATCH", `${base("inconnu")}/${other.id}`, { status: "DISMISSED" }), itemCtx("inconnu", other.id));
    expect(unknown.status).toBe(404);
  });

  it("site archivé : GET possible, PATCH 409 sans rien changer", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    await archive(site.id);
    expect((await itemRoute.GET(req("GET", `${base(site.id)}/${idea.id}`), itemCtx(site.id, idea.id))).status).toBe(200);
    const res = await itemRoute.PATCH(req("PATCH", `${base(site.id)}/${idea.id}`, { status: "DISMISSED" }), itemCtx(site.id, idea.id));
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ code: "site_archived" });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  });
});

describe("POST /actions/idees/[ideaId]/tache", () => {
  const post = (siteId: string, ideaId: string, body?: unknown) => taskRoute.POST(req("POST", `${base(siteId)}/${ideaId}/tache`, body), taskCtx(siteId, ideaId));

  it("corps vide : 201 { task, idea }, la tâche porte l'origine et l'idée devient TASKED", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id, { title: "Réécrire les titres", type: "content", priority: "high", page: "/accueil", keyword: "titre seo" });
    const res = await post(site.id, idea.id);
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json<{ task: SeoTaskDto; idea: SeoIdeaDto }>(res);
    expect(body.task).toMatchObject({ siteId: site.id, title: "Réécrire les titres", type: "content", priority: "HIGH", status: "TODO", sourceKind: "idea", sourceId: idea.id, page: "/accueil", keyword: "titre seo" });
    expect(body.idea).toMatchObject({ id: idea.id, status: "TASKED" });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("TASKED");
    expect(await db.prisma.seoTask.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("corps JSON vide {} accepté, options facultatives appliquées", async () => {
    const site = await mkSite("Alpha");
    const plain = await mkIdea(site.id, { priority: "low" });
    const r1 = await post(site.id, plain.id, {});
    expect(r1.status).toBe(201);
    expect((await json<{ task: SeoTaskDto }>(r1)).task).toMatchObject({ priority: "LOW", assignee: null, dueDate: null });

    const custom = await mkIdea(site.id, { priority: "low" });
    const r2 = await post(site.id, custom.id, { assignee: "  Awa  ", dueDate: "2026-12-01", priority: "HIGH" });
    expect(r2.status).toBe(201);
    expect((await json<{ task: SeoTaskDto }>(r2)).task).toMatchObject({ assignee: "Awa", dueDate: "2026-12-01", priority: "HIGH" });
  });

  it("une idée écartée peut être transformée", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id, { status: "DISMISSED" });
    const res = await post(site.id, idea.id);
    expect(res.status).toBe(201);
    expect((await json<{ idea: SeoIdeaDto }>(res)).idea.status).toBe("TASKED");
  });

  it("deuxième conversion => 409, une seule tâche", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    expect((await post(site.id, idea.id)).status).toBe(201);
    const again = await post(site.id, idea.id);
    expect(again.status).toBe(409);
    expectCleanError(await json<{ error: string }>(again));
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("idée d'un autre site ou inconnue => 404 sans rien créer ; site inconnu 404", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const other = await mkIdea(b.id);
    for (const [siteId, ideaId] of [[a.id, other.id], [a.id, "inconnue"], ["inconnu", other.id]]) {
      const res = await post(siteId, ideaId);
      expect(res.status, `${siteId}/${ideaId}`).toBe(404);
      expectCleanError(await json<{ error: string }>(res));
    }
    expect(await db.prisma.seoTask.count()).toBe(0);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: other.id } })).status).toBe("NEW");
  });

  it("corps invalide, champ inconnu, valeurs incorrectes ou trop gros => 400 sans rien créer", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    const bodies: unknown[] = ["pas du json", { inconnu: 1 }, { siteId: "autre" }, { priority: "MAX" }, { dueDate: "2026-13-45" }, { assignee: 12 }, ["x"]];
    for (const b of bodies) {
      const res = await post(site.id, idea.id, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expectCleanError(await json<{ error: string }>(res));
    }
    const big = await post(site.id, idea.id, { assignee: "x".repeat(70 * 1024) });
    expect(big.status).toBe(400);
    expect((await json<{ error: string }>(big)).error).toContain("trop volumineux");
    expect(await db.prisma.seoTask.count()).toBe(0);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  });

  it("site archivé => 409 sans rien créer", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    await archive(site.id);
    const res = await post(site.id, idea.id);
    expect(res.status).toBe(409);
    expect(await json(res)).toMatchObject({ code: "site_archived" });
    expect(await db.prisma.seoTask.count()).toBe(0);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  });
});
