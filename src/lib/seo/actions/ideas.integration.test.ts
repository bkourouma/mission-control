import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ideaListQuerySchema } from "@/lib/seo/actions/types";

/** Service des idées du plan d'actions contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("@/lib/seo/actions/ideas");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-ideas-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  svc = await import("@/lib/seo/actions/ideas");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoTask.deleteMany();
  await db.prisma.seoIdea.deleteMany();
  await db.prisma.seoBusinessGoal.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (name: string) => db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", language: "fr" } });
const query = (over: Record<string, unknown> = {}) => ideaListQuerySchema.parse(over);

let seq = 0;
function mkIdea(siteId: string, over: Record<string, unknown> = {}) {
  seq++;
  return db.prisma.seoIdea.create({
    data: { siteId, dedupKey: `idea:${siteId}:r:${seq}`, type: "technical", source: "audit", title: `Idée ${seq}`, rationale: JSON.stringify({ n: seq }), priority: "medium", status: "NEW", ...over },
  });
}

async function expectHttp(p: Promise<unknown>, status: number, message?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toMatchObject({ name: "HttpError", status });
  if (message) expect((err as Error).message).toBe(message);
}

describe("listIdeas", () => {
  it("renvoie toutes les idées sans filtre de statut, triées par priorité puis lastSeenAt décroissant", async () => {
    const s = await mkSite("Alpha");
    const low = await mkIdea(s.id, { priority: "low", lastSeenAt: new Date("2026-10-20T00:00:00Z") });
    const medOld = await mkIdea(s.id, { priority: "medium", lastSeenAt: new Date("2026-10-01T00:00:00Z") });
    const medNew = await mkIdea(s.id, { priority: "medium", lastSeenAt: new Date("2026-10-10T00:00:00Z"), status: "DISMISSED" });
    const high = await mkIdea(s.id, { priority: "high", lastSeenAt: new Date("2026-09-01T00:00:00Z"), status: "TASKED" });
    const list = await svc.listIdeas(s.id, query());
    expect(list.map((i) => i.id)).toEqual([high.id, medNew.id, medOld.id, low.id]);
    expect(JSON.parse(JSON.stringify(list))).toEqual(list);
  });

  // Le score affiché est recalculé à la lecture : on fournit des idées dont la règle et les chiffres donnent un score connu.
  // « striking-distance » : impressions × 0,1 (CTR en position 3, période 30 jours) ÷ 2 (effort moyen) ; « orphan-pages » : 0 ;
  // règle inconnue : null.
  const scored = (siteId: string, impressions: number) => ({
    dedupKey: `idea:${siteId}:striking-distance:q${++seq}`,
    rationale: JSON.stringify({ impressions, periode_jours: 30 }),
  });
  const zeroScore = (siteId: string) => ({ dedupKey: `idea:${siteId}:orphan-pages:s${++seq}`, rationale: JSON.stringify({ pages_orphelines: 2 }) });

  it("trie par priorité, puis score d'opportunité décroissant, les idées sans score en dernier de leur priorité", async () => {
    const s = await mkSite("Alpha");
    const at = new Date("2026-10-10T00:00:00Z");
    // La valeur enregistrée est volontairement trompeuse : seul le score recalculé compte.
    const nullHigh = await mkIdea(s.id, { priority: "high", lastSeenAt: at, opportunityScore: 99 });
    const lowScore = await mkIdea(s.id, { priority: "high", lastSeenAt: at, opportunityScore: 1, ...scored(s.id, 50) });
    const top = await mkIdea(s.id, { priority: "low", lastSeenAt: at, opportunityScore: 1, ...scored(s.id, 1600) });
    const zero = await mkIdea(s.id, { priority: "high", lastSeenAt: at, opportunityScore: 99, ...zeroScore(s.id) });
    const tieMedium = await mkIdea(s.id, { priority: "medium", lastSeenAt: at, opportunityScore: 1, ...scored(s.id, 50) });
    const nullLow = await mkIdea(s.id, { priority: "low", lastSeenAt: at, opportunityScore: 77 });
    const list = await svc.listIdeas(s.id, query());
    expect(list.map((i) => i.id)).toEqual([lowScore.id, zero.id, nullHigh.id, tieMedium.id, top.id, nullLow.id]);
    expect(list.map((i) => i.opportunityScore)).toEqual([2.5, 0, null, 2.5, 80, null]);
  });

  it("renvoie la décomposition recalculée à la lecture (règle de la clé, objectif métier, courbe)", async () => {
    const s = await mkSite("Alpha");
    await db.prisma.seoBusinessGoal.create({ data: { siteId: s.id, name: "Demandes", metric: "conversions", valuePerResult: 5, currency: "XOF", pagePath: "/blog", enabled: true } });
    const idea = await mkIdea(s.id, {
      dedupKey: `idea:${s.id}:striking-distance:x`,
      page: "https://alpha.com/blog/article",
      rationale: JSON.stringify({ impressions: 1000, clics: 0, periode_jours: 30 }),
      opportunityScore: 250,
    });
    const [dto] = await svc.listIdeas(s.id, query());
    expect(dto.id).toBe(idea.id);
    expect(dto.opportunityScore).toBe(250);
    expect(dto.opportunity).toEqual({ score: 250, gainClicks: 100, valuePerResult: 5, valueSource: "goal", currency: "XOF", effort: "medium", effortDivisor: 2 });
    expect((await svc.getIdea(s.id, idea.id)).opportunity?.score).toBe(250);
    expect((await svc.setIdeaStatus(s.id, idea.id, "DISMISSED")).opportunity?.score).toBe(250);
  });

  it("une idée sans règle connue n'a pas de score : décomposition sans gain", async () => {
    const s = await mkSite("Alpha");
    await mkIdea(s.id);
    const [dto] = await svc.listIdeas(s.id, query());
    expect(dto.opportunityScore).toBeNull();
    expect(dto.opportunity).toMatchObject({ score: null, gainClicks: null, effort: "medium", valueSource: "default" });
  });

  it("départage à égalité par identifiant", async () => {
    const s = await mkSite("Alpha");
    const at = new Date("2026-10-10T00:00:00Z");
    const a = await mkIdea(s.id, { lastSeenAt: at });
    const b = await mkIdea(s.id, { lastSeenAt: at });
    const ids = [a.id, b.id].sort();
    expect((await svc.listIdeas(s.id, query())).map((i) => i.id)).toEqual(ids);
  });

  it("filtre par type, statut et priorité", async () => {
    const s = await mkSite("Alpha");
    await mkIdea(s.id, { type: "content", priority: "high" });
    await mkIdea(s.id, { type: "technical", priority: "high", status: "DISMISSED" });
    await mkIdea(s.id, { type: "content", priority: "low" });
    expect(await svc.listIdeas(s.id, query({ type: "content" }))).toHaveLength(2);
    expect(await svc.listIdeas(s.id, query({ status: "DISMISSED" }))).toHaveLength(1);
    expect(await svc.listIdeas(s.id, query({ priority: "high" }))).toHaveLength(2);
    expect(await svc.listIdeas(s.id, query({ type: "content", priority: "high", status: "NEW" }))).toHaveLength(1);
    expect(await svc.listIdeas(s.id, query({ status: "TASKED" }))).toEqual([]);
  });

  it("applique la limite après le tri", async () => {
    const s = await mkSite("Alpha");
    await mkIdea(s.id, { priority: "low" });
    const high = await mkIdea(s.id, { priority: "high" });
    await mkIdea(s.id, { priority: "medium" });
    const list = await svc.listIdeas(s.id, query({ limit: 2 }));
    expect(list).toHaveLength(2);
    expect(list[0]!.id).toBe(high.id);
    expect(list.map((i) => i.priority)).toEqual(["high", "medium"]);
  });

  it("n'expose que les idées du site demandé", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    await mkIdea(a.id);
    await mkIdea(b.id);
    const list = await svc.listIdeas(a.id, query());
    expect(list).toHaveLength(1);
    expect(list[0]!.siteId).toBe(a.id);
  });
});

describe("getIdea", () => {
  it("renvoie l'idée du site, 404 pour un autre site ou un identifiant inconnu", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const idea = await mkIdea(a.id);
    expect(await svc.getIdea(a.id, idea.id)).toMatchObject({ id: idea.id, siteId: a.id, rationale: { n: expect.any(Number) } });
    await expectHttp(svc.getIdea(b.id, idea.id), 404, "Idée introuvable.");
    await expectHttp(svc.getIdea(a.id, "inconnu"), 404, "Idée introuvable.");
  });
});

describe("setIdeaStatus", () => {
  it("écarte puis rétablit une idée", async () => {
    const s = await mkSite("Alpha");
    const idea = await mkIdea(s.id);
    expect((await svc.setIdeaStatus(s.id, idea.id, "DISMISSED")).status).toBe("DISMISSED");
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("DISMISSED");
    expect((await svc.setIdeaStatus(s.id, idea.id, "NEW")).status).toBe("NEW");
  });

  it("est sans effet quand le statut demandé est déjà le bon", async () => {
    const s = await mkSite("Alpha");
    const idea = await mkIdea(s.id, { status: "DISMISSED" });
    const before = await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } });
    const dto = await svc.setIdeaStatus(s.id, idea.id, "DISMISSED");
    expect(dto.updatedAt).toBe(before.updatedAt.toISOString());
  });

  it("refuse (409) d'écarter ou de rétablir une idée transformée en tâche", async () => {
    const s = await mkSite("Alpha");
    const idea = await mkIdea(s.id, { status: "TASKED" });
    await expectHttp(svc.setIdeaStatus(s.id, idea.id, "DISMISSED"), 409, "Cette idée est déjà transformée en tâche.");
    await expectHttp(svc.setIdeaStatus(s.id, idea.id, "NEW"), 409, "Cette idée est déjà transformée en tâche.");
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("TASKED");
  });

  it("404 pour une idée d'un autre site", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const idea = await mkIdea(a.id);
    await expectHttp(svc.setIdeaStatus(b.id, idea.id, "DISMISSED"), 404, "Idée introuvable.");
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  });
});
