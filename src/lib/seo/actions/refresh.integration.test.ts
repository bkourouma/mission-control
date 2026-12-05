import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { IdeaCandidate, IdeaGenerator } from "@/lib/seo/actions/idea-candidate";
import { candidateKey } from "@/lib/seo/actions/idea-candidate";

/** Actualisation des idées contre une VRAIE base SQLite temporaire (migrations réelles), avec des générateurs factices. */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("@/lib/seo/actions/refresh");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-refresh-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  svc = await import("@/lib/seo/actions/refresh");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  svc.resetRefreshCacheForTests();
  await db.prisma.seoTask.deleteMany();
  await db.prisma.seoIdea.deleteMany();
  await db.prisma.seoBusinessGoal.deleteMany();
  await db.prisma.seoCtrCurve.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const T0 = new Date("2026-10-21T12:00:00.000Z");
const T1 = new Date("2026-10-21T13:00:00.000Z");
const HOURS = 3_600_000;

const mkSite = (name: string, extra: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", language: "fr", ...extra } });

const cand = (subject: string, over: Partial<IdeaCandidate> = {}): IdeaCandidate => ({
  type: "technical",
  source: "audit",
  rule: "regle-a",
  subject,
  page: `https://exemple.com/${subject}`,
  keyword: null,
  title: `Traiter ${subject}`,
  rationale: { n: 1 },
  priority: "medium",
  ...over,
});

const gen = (id: "audit" | "search" | "ux" | "writing", fn: IdeaGenerator) => ({ id, run: fn });
const fixed = (id: "audit" | "search" | "ux" | "writing", list: IdeaCandidate[]) => gen(id, async () => list);
const failing = (id: "audit" | "search" | "ux" | "writing") =>
  gen(id, async () => {
    throw new Error("panne simulée");
  });

const rows = (siteId: string) => db.prisma.seoIdea.findMany({ where: { siteId }, orderBy: { dedupKey: "asc" } });

async function expectHttp(p: Promise<unknown>, status: number, message?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toMatchObject({ name: "HttpError", status });
  if (message) expect((err as Error).message).toBe(message);
}

describe("refreshIdeas", () => {
  it("crée les idées NEW avec la clé de dédoublonnage et la justification", async () => {
    const s = await mkSite("Alpha");
    const sum = await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a", { keyword: "mot", rationale: { z: 2, a: 1 } }), cand("b", { priority: "high" })])]);
    expect(sum).toEqual({ created: 2, updated: 0, removed: 0, failedGenerators: [], skipped: false });
    const list = await rows(s.id);
    expect(list).toHaveLength(2);
    const a = list.find((r) => r.dedupKey === candidateKey(s.id, { rule: "regle-a", subject: "a" }))!;
    expect(a).toMatchObject({ status: "NEW", title: "Traiter a", keyword: "mot", page: "https://exemple.com/a", priority: "medium" });
    expect(JSON.parse(a.rationale)).toEqual({ a: 1, z: 2 });
    expect(a.lastSeenAt.toISOString()).toBe(T0.toISOString());
  });

  it("est idempotent : mêmes lignes, même nombre, seule lastSeenAt avance", async () => {
    const s = await mkSite("Alpha");
    const gens = [fixed("audit", [cand("a"), cand("b")])];
    await svc.refreshIdeas(s.id, T0, gens);
    const before = await rows(s.id);
    const sum = await svc.refreshIdeas(s.id, T1, gens);
    expect(sum).toMatchObject({ created: 0, updated: 0, removed: 0 });
    const after = await rows(s.id);
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
    for (let i = 0; i < after.length; i++) {
      expect({ ...after[i]!, lastSeenAt: null }).toEqual({ ...before[i]!, lastSeenAt: null });
      expect(after[i]!.lastSeenAt.toISOString()).toBe(T1.toISOString());
      expect(after[i]!.updatedAt.getTime()).toBe(before[i]!.updatedAt.getTime());
    }
  });

  it("met à jour une idée NEW dont une valeur change", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a")])]);
    const before = (await rows(s.id))[0]!;
    const sum = await svc.refreshIdeas(s.id, T1, [fixed("audit", [cand("a", { title: "Nouveau titre", priority: "high", keyword: "kw", type: "content", source: "gsc", page: null, rationale: { n: 9 } })])]);
    expect(sum).toMatchObject({ created: 0, updated: 1, removed: 0 });
    const after = (await rows(s.id))[0]!;
    expect(after).toMatchObject({ id: before.id, status: "NEW", title: "Nouveau titre", priority: "high", keyword: "kw", type: "content", source: "gsc", page: null });
    expect(JSON.parse(after.rationale)).toEqual({ n: 9 });
    expect(after.createdAt.getTime()).toBe(before.createdAt.getTime());
    expect(after.lastSeenAt.toISOString()).toBe(T1.toISOString());
  });

  it("ne recrée, ne rouvre et ne modifie ni une idée TASKED ni une idée DISMISSED", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("t"), cand("d"), cand("n")])]);
    await db.prisma.seoIdea.updateMany({ where: { siteId: s.id, dedupKey: candidateKey(s.id, { rule: "regle-a", subject: "t" }) }, data: { status: "TASKED" } });
    await db.prisma.seoIdea.updateMany({ where: { siteId: s.id, dedupKey: candidateKey(s.id, { rule: "regle-a", subject: "d" }) }, data: { status: "DISMISSED" } });
    const before = await rows(s.id);
    const sum = await svc.refreshIdeas(s.id, T1, [fixed("audit", [cand("t", { title: "Autre", priority: "high" }), cand("d", { title: "Autre", priority: "high" }), cand("n")])]);
    expect(sum).toMatchObject({ created: 0, updated: 0, removed: 0 });
    const after = await rows(s.id);
    expect(after).toHaveLength(3);
    for (const subject of ["t", "d"]) {
      const key = candidateKey(s.id, { rule: "regle-a", subject });
      const b = before.find((r) => r.dedupKey === key)!;
      const a = after.find((r) => r.dedupKey === key)!;
      expect({ ...a, lastSeenAt: null }).toEqual({ ...b, lastSeenAt: null });
    }
    expect(after.find((r) => r.dedupKey.endsWith(":t"))!.status).toBe("TASKED");
    expect(after.find((r) => r.dedupKey.endsWith(":d"))!.status).toBe("DISMISSED");
  });

  it("supprime les NEW obsolètes quand tous les générateurs réussissent, jamais les TASKED, DISMISSED ni les idées d'actualités de blog (news:*)", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a"), cand("b"), cand("c"), cand("d")])]);
    await db.prisma.seoIdea.create({
      data: {
        siteId: s.id,
        dedupKey: `news:${s.id}:actu-test`,
        type: "content",
        source: "serp",
        title: "Actu blog conservée",
        status: "NEW",
        createdAt: T0,
        updatedAt: T0,
        lastSeenAt: T0,
      },
    });
    await db.prisma.seoIdea.updateMany({ where: { siteId: s.id, dedupKey: { endsWith: ":b" } }, data: { status: "TASKED" } });
    await db.prisma.seoIdea.updateMany({ where: { siteId: s.id, dedupKey: { endsWith: ":c" } }, data: { status: "DISMISSED" } });
    const sum = await svc.refreshIdeas(s.id, T1, [fixed("audit", [cand("a")])]);
    expect(sum).toMatchObject({ created: 0, removed: 1, failedGenerators: [] });
    const left = (await rows(s.id)).map((r) => `${r.dedupKey.split(":").pop()}:${r.status}`).sort();
    expect(left).toEqual(["a:NEW", "actu-test:NEW", "b:TASKED", "c:DISMISSED"]);
  });

  it("applique les autres générateurs et conserve les obsolètes quand l'un lève une exception", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a"), cand("old")])]);
    const sum = await svc.refreshIdeas(s.id, T1, [failing("audit"), fixed("search", [cand("a", { title: "Mis à jour" }), cand("new")])]);
    expect(sum).toEqual({ created: 1, updated: 1, removed: 0, failedGenerators: ["audit"], skipped: false });
    const list = await rows(s.id);
    expect(list.map((r) => r.dedupKey.split(":").pop()).sort()).toEqual(["a", "new", "old"]);
    expect(list.find((r) => r.dedupKey.endsWith(":a"))!.title).toBe("Mis à jour");
  });

  it("ignore une candidate invalide sans lever d'exception", async () => {
    const s = await mkSite("Alpha");
    const bad = [
      cand("t", { type: "inconnu" as never }),
      cand("s", { source: "inconnue" as never }),
      cand("p", { priority: "critique" as never }),
      cand("e", { title: "  " }),
      null as never,
      cand("ok"),
    ];
    const sum = await svc.refreshIdeas(s.id, T0, [fixed("audit", bad)]);
    expect(sum).toMatchObject({ created: 1, failedGenerators: [] });
    expect((await rows(s.id))[0]!.dedupKey.endsWith(":ok")).toBe(true);
  });

  it("garde la première (la plus prioritaire) sur une clé en double", async () => {
    const s = await mkSite("Alpha");
    const sum = await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a", { title: "Bas", priority: "low" })]), fixed("search", [cand("a", { title: "Haut", priority: "high" })])]);
    expect(sum.created).toBe(1);
    expect(await rows(s.id)).toMatchObject([{ title: "Haut", priority: "high" }]);
  });

  it("plafonne à 200 candidates par site, les plus prioritaires d'abord", async () => {
    const s = await mkSite("Alpha");
    const many = Array.from({ length: 230 }, (_, i) => cand(`p${i}`, { priority: i < 20 ? "high" : "low" }));
    const sum = await svc.refreshIdeas(s.id, T0, [fixed("audit", many)]);
    expect(sum.created).toBe(200);
    const list = await rows(s.id);
    expect(list).toHaveLength(200);
    expect(list.filter((r) => r.priority === "high")).toHaveLength(20);
  });

  it("isole les sites", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    await svc.refreshIdeas(a.id, T0, [fixed("audit", [cand("x"), cand("y")])]);
    await svc.refreshIdeas(b.id, T0, [fixed("audit", [cand("x")])]);
    expect(await rows(a.id)).toHaveLength(2);
    expect(await rows(b.id)).toHaveLength(1);
    await svc.refreshIdeas(b.id, T1, [fixed("audit", [])]);
    expect(await rows(a.id)).toHaveLength(2);
    expect(await rows(b.id)).toHaveLength(0);
  });

  it("ne fait rien pour un site archivé", async () => {
    const s = await mkSite("Alpha", { archivedAt: new Date("2026-09-01T00:00:00Z") });
    const sum = await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a")])]);
    expect(sum).toEqual({ created: 0, updated: 0, removed: 0, failedGenerators: [], skipped: true });
    expect(await rows(s.id)).toHaveLength(0);
  });

  it("répond 404 pour un site inconnu", async () => {
    await expectHttp(svc.refreshIdeas("inconnu", T0, [fixed("audit", [])]), 404, "Site introuvable.");
  });

  it("avec les vrais générateurs sur un site vide : aucune exception, aucune idée", async () => {
    const s = await mkSite("Alpha");
    const sum = await svc.refreshIdeas(s.id, T0);
    expect(sum.skipped).toBe(false);
    expect(sum.failedGenerators).toEqual([]);
    expect(await rows(s.id)).toHaveLength(0);
  });

  it("expose les cinq générateurs par défaut", () => {
    expect(svc.DEFAULT_GENERATORS.map((g) => g.id)).toEqual(["audit", "search", "ux", "writing", "indexation"]);
  });
});

describe("refreshIdeasIfStale", () => {
  it("calcule quand rien n'est en base et que le cache est vide", async () => {
    const s = await mkSite("Alpha");
    const spy = vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockResolvedValue([cand("a")]);
    const res = await svc.refreshIdeasIfStale(s.id, T0);
    expect(res.ran).toBe(true);
    expect(res.summary).toMatchObject({ created: 1, skipped: false });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("ne fait rien tant que la dernière actualisation a moins de 6 h (cache mémoire)", async () => {
    const s = await mkSite("Alpha");
    const spy = vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockResolvedValue([cand("a")]);
    await svc.refreshIdeasIfStale(s.id, T0);
    const res = await svc.refreshIdeasIfStale(s.id, new Date(T0.getTime() + 6 * HOURS));
    expect(res).toEqual({ ran: false });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("recalcule au-delà de 6 h", async () => {
    const s = await mkSite("Alpha");
    const spy = vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockResolvedValue([cand("a")]);
    await svc.refreshIdeasIfStale(s.id, T0);
    const res = await svc.refreshIdeasIfStale(s.id, new Date(T0.getTime() + 6 * HOURS + 1));
    expect(res.ran).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("sans cache, se fonde sur la dernière date de vue en base", async () => {
    const s = await mkSite("Alpha");
    await db.prisma.seoIdea.create({ data: { siteId: s.id, dedupKey: "idea:x", type: "technical", source: "audit", title: "T", lastSeenAt: T0 } });
    const spy = vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockResolvedValue([]);
    expect(await svc.refreshIdeasIfStale(s.id, new Date(T0.getTime() + 2 * HOURS))).toEqual({ ran: false });
    expect(spy).not.toHaveBeenCalled();
    expect((await svc.refreshIdeasIfStale(s.id, new Date(T0.getTime() + 7 * HOURS))).ran).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("accepte un âge maximal personnalisé", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeasIfStale(s.id, T0, 1000);
    expect((await svc.refreshIdeasIfStale(s.id, new Date(T0.getTime() + 500), 1000)).ran).toBe(false);
    expect((await svc.refreshIdeasIfStale(s.id, new Date(T0.getTime() + 1500), 1000)).ran).toBe(true);
  });

  it("partage l'exécution entre deux appels simultanés sur un même site", async () => {
    const s = await mkSite("Alpha");
    const spy = vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return [cand("a")];
    });
    const [r1, r2] = await Promise.all([svc.refreshIdeasIfStale(s.id, T0), svc.refreshIdeasIfStale(s.id, T0)]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(r1).toBe(r2);
    expect(await rows(s.id)).toHaveLength(1);
  });

  it("refreshIdeas partage aussi l'exécution en cours (verrou commun avec la lecture paresseuse)", async () => {
    const s = await mkSite("Alpha");
    const spy = vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 50));
      return [cand("a")];
    });
    const [lazy, forced, forcedAgain] = await Promise.all([svc.refreshIdeasIfStale(s.id, T0), svc.refreshIdeas(s.id, T0), svc.refreshIdeas(s.id, T0)]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(forced).toBe(forcedAgain);
    expect(lazy.summary).toBe(forced);
    expect(await rows(s.id)).toHaveLength(1);
    // Le verrou est libéré : un appel ultérieur relance bien les générateurs.
    await svc.refreshIdeas(s.id, T1);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("refreshIdeas lève une exception (404) pour un site inconnu et libère le verrou", async () => {
    await expect(svc.refreshIdeas("inconnu", T0)).rejects.toMatchObject({ status: 404 });
    await expect(svc.refreshIdeas("inconnu", T0)).rejects.toMatchObject({ status: 404 });
  });

  it("ne lève jamais : site inconnu => erreur journalisée, résumé ignoré", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await svc.refreshIdeasIfStale("inconnu", T0);
    expect(res).toEqual({ ran: false, summary: { created: 0, updated: 0, removed: 0, failedGenerators: [], skipped: true } });
    expect(err).toHaveBeenCalledTimes(1);
    expect(String(err.mock.calls[0]![0])).toMatch(/Actualisation impossible/);
  });

  it("ne fait rien pour un site archivé", async () => {
    const s = await mkSite("Alpha", { archivedAt: new Date("2026-09-01T00:00:00Z") });
    const res = await svc.refreshIdeasIfStale(s.id, T0);
    expect(res.ran).toBe(false);
    expect(res.summary?.skipped).toBe(true);
  });
});

describe("refreshIdeasTick", () => {
  it("actualise chaque site non archivé, un à la fois, et renvoie leur nombre", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const arch = await mkSite("Gamma", { archivedAt: new Date("2026-09-01T00:00:00Z") });
    let active = 0;
    let maxActive = 0;
    vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockImplementation(async (siteId) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return [cand(`s-${siteId}`)];
    });
    expect(await svc.refreshIdeasTick(T0)).toBe(2);
    expect(maxActive).toBe(1);
    expect(await rows(a.id)).toHaveLength(1);
    expect(await rows(b.id)).toHaveLength(1);
    expect(await rows(arch.id)).toHaveLength(0);
    // Tout est frais : un second passage n'actualise rien.
    expect(await svc.refreshIdeasTick(new Date(T0.getTime() + HOURS))).toBe(0);
  });

  it("un site en échec n'arrête pas les autres", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    vi.spyOn(svc.DEFAULT_GENERATORS[0]!, "run").mockImplementation(async (siteId) => {
      if (siteId === a.id) throw new Error("panne simulée");
      return [cand("ok")];
    });
    const n = await svc.refreshIdeasTick(T0);
    expect(n).toBe(2);
    expect(await rows(b.id)).toHaveLength(1);
    expect(await rows(a.id)).toHaveLength(0);
  });

  it("renvoie 0 sans site", async () => {
    expect(await svc.refreshIdeasTick(T0)).toBe(0);
  });
});

describe("score d'opportunité enregistré", () => {
  const striking = (subject: string, over: Partial<IdeaCandidate> = {}) =>
    cand(subject, { rule: "striking-distance", type: "strategy", source: "gsc", rationale: { impressions: 1000, clics: 0, periode_jours: 30 }, ...over });
  const scoreOf = async (siteId: string, subject: string) =>
    (await rows(siteId)).find((r) => r.dedupKey === candidateKey(siteId, { rule: "striking-distance", subject }))!;

  it("calcule le score à la création : gain × valeur par défaut 1 ÷ effort moyen ; règle inconnue : null", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("search", [striking("a"), cand("inconnue")])]);
    // 1000 × (0,10 − 0) = 100 clics ; ÷ 2
    expect((await scoreOf(s.id, "a")).opportunityScore).toBe(50);
    expect((await rows(s.id)).find((r) => r.dedupKey.includes("regle-a"))!.opportunityScore).toBeNull();
  });

  it("utilise l'objectif métier actif (valeur) et la courbe de CTR du site, lus une fois", async () => {
    const s = await mkSite("Alpha");
    await db.prisma.seoBusinessGoal.create({ data: { siteId: s.id, name: "Demandes", metric: "conversions", valuePerResult: 4, currency: "XOF", enabled: true } });
    await db.prisma.seoBusinessGoal.create({ data: { siteId: s.id, name: "Éteint", metric: "conversions", valuePerResult: 1000, enabled: false } });
    const curve = Array.from({ length: 20 }, (_, i) => (i === 2 ? 0.2 : 0.01));
    await db.prisma.seoCtrCurve.create({ data: { siteId: s.id, device: "all", points: JSON.stringify(curve) } });
    const goalSpy = vi.spyOn(db.prisma.seoBusinessGoal, "findMany");
    await svc.refreshIdeas(s.id, T0, [fixed("search", [striking("a"), striking("b")])]);
    expect(goalSpy).toHaveBeenCalledTimes(1);
    // 1000 × 0,2 = 200 clics × 4 ÷ 2
    expect((await scoreOf(s.id, "a")).opportunityScore).toBe(400);
    expect((await scoreOf(s.id, "b")).opportunityScore).toBe(400);
  });

  it("une courbe illisible retombe sur la courbe par défaut", async () => {
    const s = await mkSite("Alpha");
    await db.prisma.seoCtrCurve.create({ data: { siteId: s.id, device: "all", points: "pas du json" } });
    await svc.refreshIdeas(s.id, T0, [fixed("search", [striking("a")])]);
    expect((await scoreOf(s.id, "a")).opportunityScore).toBe(50);
  });

  it("met à jour le score d'une idée modifiée, sans toucher à sa priorité", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("search", [striking("a", { priority: "low" })])]);
    await svc.refreshIdeas(s.id, T1, [fixed("search", [striking("a", { priority: "low", rationale: { impressions: 2000, clics: 0, periode_jours: 30 } })])]);
    const r = await scoreOf(s.id, "a");
    expect(r.opportunityScore).toBe(100);
    expect(r.priority).toBe("low");
  });

  it("corrige le score d'une idée inchangée (null ou périmé) sans toucher à updatedAt, y compris pour une idée TASKED", async () => {
    const s = await mkSite("Alpha");
    const gens = [fixed("search", [striking("a"), striking("t")])];
    await svc.refreshIdeas(s.id, T0, gens);
    const t = await scoreOf(s.id, "t");
    await db.prisma.seoIdea.update({ where: { id: t.id }, data: { status: "TASKED" } });
    const a0 = await scoreOf(s.id, "a");
    await db.prisma.seoIdea.update({ where: { id: a0.id }, data: { opportunityScore: null } });
    await db.prisma.seoBusinessGoal.create({ data: { siteId: s.id, name: "Demandes", metric: "conversions", valuePerResult: 3, enabled: true } });
    const before = await rows(s.id);
    await svc.refreshIdeas(s.id, T1, gens);
    const after = await rows(s.id);
    for (const r of after) {
      expect(r.opportunityScore).toBe(150); // 100 clics × 3 ÷ 2
      expect(r.updatedAt.toISOString()).toBe(before.find((b) => b.id === r.id)!.updatedAt.toISOString());
    }
    expect(after.find((r) => r.id === t.id)!.status).toBe("TASKED");
  });

  it("un second passage identique n'écrit plus le score (rien ne change que la date de vue)", async () => {
    const s = await mkSite("Alpha");
    const gens = [fixed("search", [striking("a")])];
    await svc.refreshIdeas(s.id, T0, gens);
    const sum = await svc.refreshIdeas(s.id, T1, gens);
    expect(sum).toMatchObject({ created: 0, updated: 0 });
    expect((await scoreOf(s.id, "a")).opportunityScore).toBe(50);
  });
});

describe("idées d'indexation (lot 6)", () => {
  const indexation = (list: IdeaCandidate[] | Error) => ({
    id: "indexation" as const,
    run: async () => {
      if (list instanceof Error) throw list;
      return list;
    },
  });
  const home = (): IdeaCandidate => ({
    type: "technical",
    source: "gsc",
    rule: "indexation-excluded",
    subject: "/",
    page: "https://alpha.com/",
    keyword: null,
    title: "Faire indexer la page d'accueil",
    rationale: { raison_google: "Explorée, actuellement non indexée" },
    priority: "high",
  });

  it("l'idée apparaît quand l'accueil est exclu, puis disparaît quand il est indexé", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a")]), indexation([home()])]);
    expect((await rows(s.id)).map((r) => r.title)).toContain("Faire indexer la page d'accueil");
    await svc.refreshIdeas(s.id, T1, [fixed("audit", [cand("a")]), indexation([])]);
    expect((await rows(s.id)).map((r) => r.title)).not.toContain("Faire indexer la page d'accueil");
  });

  it("lecture de l'indexation en échec : le plan reste intact (aucune idée retirée), les autres idées sont mises à jour", async () => {
    const s = await mkSite("Alpha");
    await svc.refreshIdeas(s.id, T0, [fixed("audit", [cand("a"), cand("old")]), indexation([home()])]);
    const sum = await svc.refreshIdeas(s.id, T1, [fixed("audit", [cand("a", { title: "Mis à jour" })]), indexation(new Error("lecture impossible"))]);
    expect(sum.failedGenerators).toEqual(["indexation"]);
    expect(sum.removed).toBe(0);
    const list = await rows(s.id);
    expect(list.map((r) => r.title)).toEqual(expect.arrayContaining(["Faire indexer la page d'accueil", "Traiter old", "Mis à jour"]));
  });
});
