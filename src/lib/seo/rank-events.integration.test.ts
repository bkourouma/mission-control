import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import type { RankEvent } from "@/lib/seo/rank-releve-types";

/** Journal des relevés de positions contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let ev: typeof import("@/lib/seo/rank-events");

const NOW = new Date("2026-10-21T10:00:00Z");
const MIN = 60_000;
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(NOW.getTime() + offsetMs).toISOString();
const prisma = () => db.prisma as unknown as PrismaClient;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankevents-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  ev = await import("@/lib/seo/rank-events");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
});

const request = (siteId: string, at = iso(0)): RankEvent => ({ type: "request", siteId, at, device: "desktop", tags: ["acc:k1:d:2384:2026-10-19:od"], estimatedUsd: 0.006 });
const failure = (over: Partial<Extract<RankEvent, { type: "failure" }>> = {}): RankEvent => ({
  type: "failure",
  siteId: "siteA",
  at: iso(0),
  tag: "acc:k1:d:2384:2026-10-19",
  source: "ingest",
  message: "Lecture impossible.",
  onDemand: false,
  ...over,
});

describe("journal des relevés", () => {
  it("aller-retour : id de ligne, ligne neutre pour la dépense, JSON relu à l'identique", async () => {
    const id = await ev.recordRankEvent(prisma(), request("siteA"));
    expect(id).toEqual(expect.any(Number));
    const row = await db.prisma.dataForSeoSpend.findUniqueOrThrow({ where: { id: id! } });
    expect(row).toMatchObject({ service: "serp_event", costUsd: 0, month: "2026-10", createdAt: NOW });
    expect(row.taskId!.startsWith("request|siteA|")).toBe(true);

    const done: RankEvent = { type: "done", siteId: null, at: iso(MIN), tag: "acc:k1:d:2384:2026-10-19:od", checkedAt: iso(MIN) };
    await ev.recordRankEvent(prisma(), done);
    const all = await ev.loadRankEvents(prisma());
    expect(all).toHaveLength(2);
    expect(all[0]).toEqual({ ...done, id: expect.any(Number) });
    expect(all[1]).toEqual({ ...request("siteA"), id });
  });

  it("échec global (siteId null, source list) : visible depuis chaque site, sans doublon ; les autres types restent par site", async () => {
    const global = failure({ siteId: null, tag: null, source: "list", message: "La liste des relevés prêts n'a pas pu être lue chez DataForSEO." });
    expect(global.siteId).toBeNull();
    await ev.recordRankEvent(prisma(), global);
    await ev.recordRankEvent(prisma(), failure({ siteId: null, source: "expired", at: iso(-MIN) })); // mot-clé orphelin expiré (tag conservé)
    await ev.recordRankEvent(prisma(), failure({ siteId: "siteA", at: iso(-2 * MIN) }));
    await ev.recordRankEvent(prisma(), failure({ siteId: "siteB", at: iso(-3 * MIN) }));
    await ev.recordRankEvent(prisma(), { type: "done", siteId: null, at: iso(0), tag: "acc:k9:d:2384:2026-10-19", checkedAt: iso(0) });

    const a = await ev.loadRankEvents(prisma(), { siteId: "siteA", types: ["failure"] });
    expect(a.map((e) => e.siteId)).toEqual([null, null, "siteA"]);
    const b = await ev.loadRankEvents(prisma(), { siteId: "siteB", types: ["failure"] });
    expect(b.map((e) => e.siteId)).toEqual([null, null, "siteB"]);
    expect(new Set(a.map((e) => e.id)).size).toBe(a.length);
    // Seuls les échecs sont globaux : un « done » sans site n'apparaît pas dans la vue d'un site.
    expect((await ev.loadRankEvents(prisma(), { siteId: "siteA" })).filter((e) => e.type === "done")).toHaveLength(0);

    const open = await ev.loadOpenWeeklyFailures(prisma(), { siteId: "siteB", now: NOW });
    expect(open.map((f) => f.source)).toEqual(["list", "expired", "ingest"]);
    expect(open[0]!.message).toBe("La liste des relevés prêts n'a pas pu être lue chez DataForSEO.");
    // Sans site : tout, une seule fois.
    expect((await ev.loadOpenWeeklyFailures(prisma(), { now: NOW })).length).toBe(4);
  });

  it("relevés à la demande revenus : le dernier résultat par étiquette, hors échecs d'envoi et relevés de la semaine", async () => {
    const tag = (k: string) => `acc:${k}:d:2384:2026-10-19:od`;
    await ev.recordRankEvent(prisma(), { type: "done", siteId: "siteA", at: iso(-30 * MIN), tag: tag("k1"), checkedAt: iso(-30 * MIN) });
    await ev.recordRankEvent(prisma(), failure({ tag: tag("k1"), onDemand: true, at: iso(-MIN) }));
    await ev.recordRankEvent(prisma(), failure({ tag: tag("k2"), onDemand: true, source: "post", at: iso(-MIN) }));
    await ev.recordRankEvent(prisma(), failure({ tag: "acc:k3:d:2384:2026-10-19", at: iso(-MIN) }));
    const outcomes = await ev.loadOnDemandOutcomes(prisma(), { siteId: "siteA", since: new Date(iso(-HOUR)) });
    expect([...outcomes]).toEqual([[tag("k1"), { at: new Date(iso(-MIN)), ok: false, noResult: false }]]);
  });

  it("filtre par site, par type, depuis, limite ; lignes illisibles ignorées", async () => {
    await ev.recordRankEvent(prisma(), request("siteA", iso(-3 * HOUR)));
    await ev.recordRankEvent(prisma(), request("siteB", iso(-2 * HOUR)));
    await ev.recordRankEvent(prisma(), failure({ at: iso(-HOUR) }));
    await ev.recordRankEvent(prisma(), failure({ siteId: "siteB", at: iso(0) }));
    await db.prisma.dataForSeoSpend.createMany({
      data: [
        { month: "2026-10", createdAt: NOW, service: "serp_event", costUsd: 0, taskId: "failure|siteA|{pas du json" },
        { month: "2026-10", createdAt: NOW, service: "serp_event", costUsd: 0, taskId: null },
        { month: "2026-10", createdAt: NOW, service: "serp_event", costUsd: 0, taskId: "n'importe quoi" },
      ],
    });
    expect(await ev.loadRankEvents(prisma())).toHaveLength(4);
    expect((await ev.loadRankEvents(prisma(), { siteId: "siteA" })).map((e) => e.type)).toEqual(["failure", "request"]);
    expect((await ev.loadRankEvents(prisma(), { types: ["request"] })).map((e) => e.siteId)).toEqual(["siteB", "siteA"]);
    expect((await ev.loadRankEvents(prisma(), { siteId: "siteB", types: ["failure"] })).map((e) => e.at)).toEqual([iso(0)]);
    expect(await ev.loadRankEvents(prisma(), { since: new Date(NOW.getTime() - 90 * MIN) })).toHaveLength(2);
    expect(await ev.loadRankEvents(prisma(), { limit: 1 })).toHaveLength(1);
  });

  it("un échec identique est dédoublonné dans la fenêtre, pas au-delà ni si autre site, source, tag ou message", async () => {
    expect(await ev.recordRankEvent(prisma(), failure(), { dedupeMs: 15 * MIN })).toEqual(expect.any(Number));
    expect(await ev.recordRankEvent(prisma(), failure({ at: iso(10 * MIN) }), { dedupeMs: 15 * MIN })).toBeNull();
    expect(await ev.recordRankEvent(prisma(), failure({ at: iso(20 * MIN) }), { dedupeMs: 15 * MIN })).toEqual(expect.any(Number));
    expect(await ev.recordRankEvent(prisma(), failure({ at: iso(21 * MIN), siteId: "siteB" }), { dedupeMs: 15 * MIN })).toEqual(expect.any(Number));
    expect(await ev.recordRankEvent(prisma(), failure({ at: iso(21 * MIN), source: "post" }), { dedupeMs: 15 * MIN })).toEqual(expect.any(Number));
    expect(await ev.recordRankEvent(prisma(), failure({ at: iso(21 * MIN), tag: null }), { dedupeMs: 15 * MIN })).toEqual(expect.any(Number));
    expect(await ev.recordRankEvent(prisma(), failure({ at: iso(21 * MIN), message: "Autre." }), { dedupeMs: 15 * MIN })).toEqual(expect.any(Number));
    // Sans fenêtre : toujours écrit.
    expect(await ev.recordRankEvent(prisma(), failure({ at: iso(21 * MIN) }))).toEqual(expect.any(Number));
    expect(await db.prisma.dataForSeoSpend.count({ where: { service: "serp_event" } })).toBe(7);
  });

  it("message tronqué à 300 caractères", async () => {
    await ev.recordRankEvent(prisma(), failure({ message: "x".repeat(1000) }));
    const [e] = await ev.loadRankEvents(prisma());
    expect(e!.type === "failure" && e!.message.length).toBe(300);
  });

  it("prune : supprime au-delà de 30 jours, seulement le journal", async () => {
    await ev.recordRankEvent(prisma(), request("siteA", iso(-31 * 24 * HOUR)));
    await ev.recordRankEvent(prisma(), request("siteA", iso(-29 * 24 * HOUR)));
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-09", createdAt: new Date(NOW.getTime() - 60 * 24 * HOUR), service: "serp_task_post", costUsd: 1, taskId: null } });
    expect(await ev.pruneRankEvents(prisma(), NOW)).toBe(1);
    expect(await ev.loadRankEvents(prisma())).toHaveLength(1);
    expect(await db.prisma.dataForSeoSpend.count({ where: { service: "serp_task_post" } })).toBe(1);
  });

  it("échecs hebdomadaires ouverts : récents seulement, hors relevés refaits, sans tag 2 h", async () => {
    await db.prisma.site.create({ data: { id: "siteA", name: "A", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
    for (const id of ["k1", "k2", "k3", "k4"]) {
      await db.prisma.seoKeyword.create({ data: { id, siteId: "siteA", seoSiteId: "siteA", siteDomain: "exemple.com", query: `mot ${id}`, status: "TRACKED" } });
    }
    const tag = (k: string) => `acc:${k}:d:2384:2026-10-19`;
    const rec = (e: RankEvent) => ev.recordRankEvent(prisma(), e);
    await rec(failure({ tag: tag("k1"), at: iso(-HOUR) })); // reste ouvert
    await rec(failure({ tag: tag("k2"), at: iso(-HOUR) })); // relevé refait (ligne) : disparaît
    await db.prisma.seoRankCheck.create({ data: { siteId: "siteA", keywordId: "k2", device: "desktop", locationCode: 2384, languageCode: "fr", weekStart: "2026-10-19", source: "dataforseo", taskId: "t" } });
    await rec(failure({ tag: tag("k3"), at: iso(-2 * HOUR) })); // `done` plus récent pour la version à la demande : disparaît
    await rec({ type: "done", siteId: "siteA", at: iso(-HOUR), tag: `${tag("k3")}:od`, checkedAt: iso(-HOUR) });
    await rec(failure({ tag: tag("k4"), at: iso(-25 * HOUR) })); // trop ancien
    await rec(failure({ tag: null, source: "list", message: "Liste récente.", at: iso(-HOUR) })); // sans tag < 2 h : ouvert
    await rec(failure({ tag: null, source: "post", message: "Envoi ancien.", at: iso(-3 * HOUR) })); // sans tag > 2 h : disparaît
    await rec(failure({ tag: tag("k1"), onDemand: true, message: "À la demande.", at: iso(-30 * MIN) })); // à la demande : jamais compté
    await rec(failure({ siteId: "siteB", tag: tag("k1"), message: "Autre site.", at: iso(-20 * MIN) }));

    const open = await ev.loadOpenWeeklyFailures(prisma(), { siteId: "siteA", now: NOW });
    expect(open.map((f) => f.message)).toEqual(["Liste récente.", "Lecture impossible."]);
    expect(open[1]!.tag).toBe(tag("k1"));
    const all = await ev.loadOpenWeeklyFailures(prisma(), { now: NOW });
    expect(all.map((f) => f.message)).toEqual(["Autre site.", "Liste récente.", "Lecture impossible."]);
  });
});
