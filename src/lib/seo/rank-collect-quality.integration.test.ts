import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger, type PrismaLike } from "@/lib/dataforseo/spend-prisma";
import type { Transport } from "@/lib/dataforseo/transport";
import { createFakeDataForSeo, type FakeDataForSeoOptions, type FakeSerpSpec, type FakeTask } from "@/lib/seo/rank-collect-testkit";

/** Qualité des relevés : pages tronquées, tâches perdues, ordre des confirmations, relevés à la demande (faux DataForSEO, vraie base). */
let dir: string;
let db: typeof import("@/lib/db");
let rc: typeof import("@/lib/seo/rank-collect");
let od: typeof import("@/lib/seo/rank-on-demand");
let sel: typeof import("@/lib/seo/rank-releve-selection");
let state: typeof import("@/lib/seo/rank-releve-state");
let ev: typeof import("@/lib/seo/rank-events");

const W = "2026-10-19";
const PW = "2026-10-12";
const T0 = new Date("2026-10-19T00:10:00Z");
const MIN = 60_000;
const ENV = { DATAFORSEO_LOGIN: "a", DATAFORSEO_PASSWORD: "b" };
let clock = T0;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rank-quality-"));
  process.env.DATABASE_URL = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env }, stdio: "pipe" });
  db = await import("@/lib/db");
  rc = await import("@/lib/seo/rank-collect");
  od = await import("@/lib/seo/rank-on-demand");
  sel = await import("@/lib/seo/rank-releve-selection");
  state = await import("@/lib/seo/rank-releve-state");
  ev = await import("@/lib/seo/rank-events");
}, 90_000);
afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  clock = T0;
  await db.prisma.seoSiteAlertSettings.deleteMany();
  await db.prisma.seoRankCheck.deleteMany();
  await db.prisma.seoKeyword.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
});

const stamp = (d: Date) => `${d.toISOString().slice(0, 19).replace("T", " ")} +00:00`;
const at = (minutes: number) => new Date(T0.getTime() + minutes * MIN);
const server = (o: FakeDataForSeoOptions = {}) => createFakeDataForSeo({ datetimeFor: () => stamp(clock), ...o });
const client = (f: { transport: Transport }) =>
  createDataForSeoClient({ transport: f.transport, ledger: createPrismaSpendLedger(db.prisma as unknown as PrismaLike), now: () => clock });
const pass = (f: { transport: Transport }, now: Date) => {
  clock = now;
  return rc.collectRanks({ client: client(f), now, cooldown: new Map() });
};
const addSite = (id = "s") => db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
const addKw = (i: number, tags?: string[]) =>
  db.prisma.seoKeyword.create({
    data: { id: `k${i}`, siteId: "s", seoSiteId: "s", siteDomain: "exemple.com", query: `mot ${i}`, status: "TRACKED", createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)), ...(tags ? { tags: JSON.stringify(tags) } : {}) },
  });
const row = (k: string, week: string, position: number | null, device = "desktop", over: Record<string, unknown> = {}) =>
  db.prisma.seoRankCheck.create({
    data: {
      siteId: "s", keywordId: k, device, locationCode: 2384, languageCode: "fr", weekStart: week, checkedAt: new Date(`${week}T00:10:00Z`),
      position, url: position ? "https://exemple.com/p" : null, results: '[[1,"a.com"]]', ...over,
    },
  });
const get = (k: string, device = "desktop", week = W) => db.prisma.seoRankCheck.findFirstOrThrow({ where: { keywordId: k, device, weekStart: week } });
const filler = (n: number) => Array.from({ length: n }, (_, i) => ({ domain: `c${i}.org`, url: `https://c${i}.org/` }));
const OWN = { domain: "exemple.com", url: "https://exemple.com/p" };
/** Page de `length` résultats où le site est au rang `rank` (null = absent). */
const page = (length: number, rank: number | null = null, extra: Partial<FakeSerpSpec> = {}): FakeSerpSpec => {
  const results = filler(length);
  if (rank !== null) results[rank - 1] = OWN;
  return { exactResults: true, results, ...extra };
};
const confirmations = (f: { tasks: FakeTask[] }) => f.tasks.filter((t) => t.tag!.endsWith(":cf"));
const release = async (f: { transport: Transport }, now: Date) => {
  clock = now;
  return od.requestOnDemandRanks({ siteId: "s", keywordIds: ["k1"], device: "desktop", client: client(f), now } as Parameters<typeof od.requestOnDemandRanks>[0]);
};
const ingest = (f: { transport: Transport }, now: Date) => {
  clock = now;
  return rc.ingestPending({ client: client(f), now });
};
const collectionStatus = (now: Date) => rc.getCollectionStatus({ siteId: "s", now, env: ENV } as Parameters<typeof rc.getCollectionStatus>[0]);

describe("dépense bornée", () => {
  it("salve de 44 relevés illisibles : 44 envois et 5 confirmations dans la semaine, et l'écran ne dit pas « à jour »", async () => {
    await addSite();
    for (let i = 1; i <= 22; i++) {
      await addKw(i);
      await row(`k${i}`, PW, 4);
      await row(`k${i}`, PW, 4, "mobile");
    }
    const f = server({ serpFor: () => page(0) });
    for (let m = 0; m < 3 * 24 * 60; m += 30) {
      await pass(f, at(m));
      await ingest(f, clock);
    }
    expect(f.tasks).toHaveLength(49);
    expect(confirmations(f)).toHaveLength(5);
    const status = await collectionStatus(clock);
    expect(status).toMatchObject({ state: "degraded", expected: 44, collected: 0, unreadable: 44, missing: 0, lastCheckedAt: new Date(`${PW}T00:10:00Z`).toISOString() });
    expect(status.message).toContain("44 page(s) de résultats illisible(s)");
  }, 120_000);

  it("trace écrite puis envoi interrompu : aucun second `:cf`, l'attente prend fin", async () => {
    await addSite();
    await addKw(1);
    await row("k1", W, null, "desktop", { status: "SUSPECT", confirmStatus: "PENDING" });
    await row("k1", W, 3, "mobile");
    const f = server();
    clock = at(30);
    const real = client(f);
    const killed = { ...real, serp: { ...real.serp, postTasks: async () => { throw new Error("processus tué"); } } };
    await rc.collectRanks({ client: killed as unknown as typeof real, now: clock, cooldown: new Map() });
    for (let m = 40; m < 2 * 24 * 60; m += 60) await pass(f, at(m));
    expect(confirmations(f)).toHaveLength(0);
    expect((await get("k1")).confirmStatus).toBe("EXPIRED");
  }, 60_000);

  it("résultats partiels (40106) : le relevé payé est gardé, avec sa profondeur, et jamais repayé", async () => {
    await addSite();
    await addKw(1);
    const f = server({ serpFor: () => page(60, 12, { statusCode: 40106, pagesCount: 10 }) });
    for (let m = 0; m < 3 * 24 * 60; m += 60) await pass(f, at(m));
    expect(f.tasks).toHaveLength(2);
    expect(await get("k1")).toMatchObject({ status: "OK", position: 12, depthRead: 60 });
  }, 60_000);

  it.each([40101, 40103])("échec annoncé (%i) : une seule relance, puis relevé noté illisible", async (statusCode) => {
    await addSite();
    await addKw(1);
    await row("k1", PW, 8);
    const f = server({ serpFor: () => ({ statusCode }) });
    await pass(f, at(0));
    expect(f.tasks).toHaveLength(2);
    for (let m = 10; m < 2 * 24 * 60; m += 60) await pass(f, at(m));
    expect(f.tasks.filter((t) => !t.tag!.endsWith(":cf"))).toHaveLength(4);
    expect(await get("k1")).toMatchObject({ status: "ERREUR", statusReason: "task_failed", position: null });
    expect(await get("k1", "mobile")).toMatchObject({ status: "ERREUR", confirmStatus: "NONE" });
    expect((await collectionStatus(clock)).state).toBe("degraded");
  }, 60_000);

  it("échec passager (40101) puis réponse : la relance suffit, aucune trace dans le classement", async () => {
    await addSite();
    await addKw(1);
    const f = server({ serpFor: (t) => (Number(t.id.split("-").pop()) <= 2 ? { statusCode: 40101 } : page(100, 3)) });
    for (let m = 0; m < 24 * 60; m += 30) await pass(f, at(m));
    expect(f.tasks).toHaveLength(4);
    expect(await get("k1")).toMatchObject({ status: "OK", position: 3 });
  }, 60_000);

  it.each([40401, 40403])("tâche perdue pour de bon (%i) : aucune relance", async (statusCode) => {
    await addSite();
    await addKw(1);
    const f = server({ serpFor: () => ({ statusCode }) });
    for (let m = 0; m < 2 * 24 * 60; m += 60) await pass(f, at(m));
    expect(f.tasks).toHaveLength(2);
    expect(await get("k1")).toMatchObject({ status: "ERREUR", statusReason: "task_failed" });
  }, 60_000);

  it("relevés qui ne reviennent jamais : trois envois au plus par appareil dans la semaine", async () => {
    await addSite();
    await addKw(1);
    const f = server();
    f.setReady(false);
    for (let m = 0; m < 7 * 24 * 60 - 20; m += 60) await pass(f, at(m));
    expect(f.tasks).toHaveLength(6);
    expect(await get("k1")).toMatchObject({ status: "ERREUR", statusReason: "task_failed", confirmStatus: "NONE" });
  }, 60_000);

  it("DataForSEO injoignable pendant 72 h : rien n'est abandonné ni compté, tout est relevé au retour", async () => {
    await addSite();
    for (let i = 1; i <= 22; i++) await addKw(i);
    const f = server();
    let down = true;
    const transport: Transport = (req) => (down ? Promise.reject(new Error("injoignable")) : f.transport(req));
    for (let m = 0; m < 72 * 60; m += 60) await pass({ transport }, at(m));
    expect(await db.prisma.seoRankCheck.count()).toBe(0);
    expect(await db.prisma.dataForSeoSpend.count({ where: { service: "serp_relaunch" } })).toBe(0);
    down = false;
    for (let m = 72 * 60; m < 75 * 60; m += 30) await pass({ transport }, at(m));
    expect(f.tasks).toHaveLength(44);
    expect(await db.prisma.seoRankCheck.count({ where: { weekStart: W, status: "OK" } })).toBe(44);
  }, 60_000);

  it("liste illisible pendant 30 h alors que les relevés sont prêts : lus au retour, rien n'est repayé", async () => {
    await addSite();
    await addKw(1);
    await row("k1", PW, 4);
    const f = server({ serpFor: (t) => (t.device === "desktop" && !t.tag!.endsWith(":cf") ? page(100) : page(100, 4)) });
    for (const m of [0, 5, 40]) await pass(f, at(m)); // relevé bureau douteux, `:cf` envoyé
    expect(confirmations(f)).toHaveLength(1);
    const blind: Transport = (req) => (/tasks_ready/.test(req.path) ? Promise.reject(new Error("injoignable")) : f.transport(req));
    for (let m = 60; m < 32 * 60; m += 60) await pass({ transport: blind }, at(m));
    expect((await get("k1")).confirmStatus).toBe("PENDING");
    await pass(f, at(32 * 60));
    expect(await get("k1")).toMatchObject({ status: "OK", position: 4, confirmStatus: "CONFIRMED" });
    expect(f.tasks).toHaveLength(3);
  }, 30_000);

  it("une ligne impossible à écrire ne bloque pas la collecte des autres mots-clés", async () => {
    await addSite();
    await addKw(1);
    await addKw(2);
    const tag = (k: string) => `acc:${k}:d:2384:${W}`;
    for (const k of ["k1", "k2"]) await row(k, W, 3, "mobile");
    await db.prisma.dataForSeoSpend.createMany({
      data: [
        ...["k1", "k2"].map((k) => ({ month: "2026-10", createdAt: at(0), service: "serp_pending", costUsd: 0, taskId: tag(k) })),
        ...[1, 2].map((n) => ({ month: "2026-10", createdAt: at(0), service: "serp_relaunch", costUsd: 0, taskId: `${tag("k1")}|expire-${n}` })),
      ],
    });
    await db.prisma.$executeRawUnsafe(`CREATE TRIGGER zz_refus BEFORE INSERT ON "SeoRankCheck" WHEN NEW."keywordId" = 'k1' BEGIN SELECT RAISE(ABORT, 'refus'); END`);
    try {
      const f = server();
      const report = await pass(f, at(25 * 60));
      expect(report.posted).toBe(1);
      expect(f.tasks.map((t) => t.tag)).toEqual([tag("k2")]);
      const failures = await ev.loadOpenWeeklyFailures(db.prisma, { siteId: "s", now: clock });
      expect(failures.find((e) => e.tag === tag("k1"))?.message).toContain("n'a pas pu être enregistré");
      expect(await db.prisma.dataForSeoSpend.count({ where: { service: "serp_pending", taskId: tag("k1") } })).toBe(1);
    } finally {
      await db.prisma.$executeRawUnsafe("DROP TRIGGER zz_refus");
    }
  });

  it("une tâche en échec qui reste dans la liste des relevés prêts ne masque pas sa relance", async () => {
    await addSite();
    await addKw(1);
    const f = server({ failedStayReady: true, serpFor: (t) => (Number(t.id.split("-").pop()) <= 2 ? { statusCode: 40103 } : page(100, 3)) });
    for (const m of [0, 10, 20, 30]) await pass(f, at(m));
    expect(f.tasks).toHaveLength(4);
    expect(await get("k1")).toMatchObject({ status: "OK", position: 3 });
  });

  it("base occupée au moment d'écrire : le relevé déjà payé est réécrit, pas repayé", async () => {
    await addSite();
    await addKw(1);
    const f = server();
    await pass(f, at(0));
    let refusals = 2;
    const busy = new Proxy(db.prisma, {
      get(target, prop) {
        if (prop !== "$transaction") return Reflect.get(target, prop);
        return (fn: (tx: unknown) => Promise<unknown>) => {
          if (refusals-- > 0) return Promise.reject(Object.assign(new Error("database is locked"), { code: "P1008" }));
          return target.$transaction(fn as never);
        };
      },
    });
    clock = at(5);
    const report = await rc.collectRanks({ client: client(f), now: clock, cooldown: new Map(), prisma: busy });
    expect(report).toMatchObject({ ingested: 2, ingestErrors: 0 });
    expect(f.tasks).toHaveLength(2);
    expect((await get("k1")).position).toBe(3);
  });

  it("écriture toujours refusée : le passage continue, le marqueur est conservé", async () => {
    await addSite();
    await addKw(1);
    const f = server();
    await pass(f, at(0));
    const broken = new Proxy(db.prisma, {
      get: (target, prop) => (prop === "$transaction" ? () => Promise.reject(Object.assign(new Error("database is locked"), { code: "P1008" })) : Reflect.get(target, prop)),
    });
    clock = at(5);
    const report = await rc.ingestPending({ client: client(f), now: clock, prisma: broken });
    expect(report).toEqual({ ingested: 0, ingestErrors: 2 });
    expect(await db.prisma.dataForSeoSpend.count({ where: { service: "serp_pending" } })).toBe(2);
  });
});

describe("confirmations", () => {
  it("le quota va d'abord aux mots-clés prioritaires puis aux meilleurs anciens rangs ; un ancien 95e n'est jamais confirmé", async () => {
    await addSite();
    const previous = [95, 95, 95, 95, 95, 2, 12, 9, 18, 19, 45];
    for (let i = 1; i <= 22; i++) {
      await addKw(i, i === 11 ? ["prioritaire"] : undefined);
      await row(`k${i}`, PW, previous[i - 1] ?? 30);
      await row(`k${i}`, W, 5, "mobile");
    }
    const f = server({ serpFor: (t) => (Number(t.keyword.split(" ")[1]) <= 11 ? page(100) : page(100, 30)) });
    await pass(f, at(0));
    await pass(f, at(5));
    await pass(f, at(40));
    expect(confirmations(f).map((t) => t.keyword)).toEqual(["mot 11", "mot 6", "mot 8", "mot 7", "mot 9"]);
    expect((await get("k10")).confirmStatus).toBe("UNCONFIRMED_CAP");
    expect(await get("k1")).toMatchObject({ status: "OK", confirmStatus: "NONE", position: null });
  }, 30_000);

  it("chute sur les deux appareils : une seule confirmation quand l'absence est établie, la seconde si le rang revient", async () => {
    await addSite();
    for (let i = 1; i <= 10; i++) {
      await addKw(i);
      await row(`k${i}`, PW, i <= 2 ? 3 : 30);
      await row(`k${i}`, PW, i <= 2 ? 3 : 30, "mobile");
    }
    const f = server({
      serpFor: (t) => {
        if (t.keyword === "mot 1") return page(100);
        if (t.keyword === "mot 2") return t.tag!.endsWith(":cf") ? page(100, 3) : page(100);
        return page(100, 30);
      },
    });
    for (const m of [0, 5, 40, 50, 60, 70, 80]) await pass(f, at(m));
    expect(confirmations(f).filter((t) => t.keyword === "mot 1")).toHaveLength(1);
    const k1 = [await get("k1"), await get("k1", "mobile")].map((r) => `${r.statusReason}/${r.confirmStatus}`).sort();
    expect(k1[0]).toBe("confirmed_null/CONFIRMED");
    expect(k1[1]).toMatch(/\/EXPIRED$/);
    // plafond du site = 2 : le second appareil de « mot 2 » n'a plus de quota
    expect(confirmations(f)).toHaveLength(2);
    expect([(await get("k2")).confirmStatus, (await get("k2", "mobile")).confirmStatus].sort()).toEqual(["CONFIRMED", "UNCONFIRMED_CAP"]);
  }, 30_000);

  it("une attente de la semaine passée, ou de plus de 24 h sans `:cf` en vol, prend fin", async () => {
    await addSite();
    await addKw(1);
    await row("k1", W, null, "desktop", { status: "SUSPECT", confirmStatus: "PENDING", checkedAt: new Date("2026-10-25T23:50:00Z") });
    await pass(server(), new Date("2026-10-26T00:10:00Z"));
    expect((await get("k1")).confirmStatus).toBe("EXPIRED");
  });

  it("un rang lu (4 puis 72) n'est pas effacé par une confirmation illisible", async () => {
    await addSite();
    await addKw(1);
    await row("k1", PW, 4);
    await row("k1", W, 5, "mobile");
    const f = server({ serpFor: (t) => (t.tag!.endsWith(":cf") ? { statusCode: 40102 } : page(100, 72)) });
    for (const m of [0, 5]) await pass(f, at(m));
    expect(await get("k1")).toMatchObject({ status: "SUSPECT", position: 72, confirmStatus: "PENDING" });
    for (const m of [40, 50]) await pass(f, at(m));
    expect(await get("k1")).toMatchObject({ status: "SUSPECT", position: 72, confirmStatus: "EXPIRED", url: "https://exemple.com/p" });
  });
});

describe("pages de résultats tronquées", () => {
  it("absent d'une page de 18 résultats : sans objet pour un ancien 35e, jamais « confirmé absent » pour un ancien 5e", async () => {
    await addSite();
    for (let i = 1; i <= 10; i++) {
      await addKw(i);
      await row(`k${i}`, PW, i === 1 ? 35 : 5);
      await row(`k${i}`, W, 5, "mobile");
    }
    const f = server({ serpFor: (t) => (["mot 1", "mot 2"].includes(t.keyword) ? page(18) : page(18, 1)) });
    for (const m of [0, 5]) await pass(f, at(m));
    expect(await get("k1")).toMatchObject({ status: "OK", statusReason: "truncated_serp", confirmStatus: "NONE", position: null, depthRead: 18 });
    expect(await get("k2")).toMatchObject({ status: "SUSPECT", statusReason: "truncated_serp", confirmStatus: "PENDING" });
    for (const m of [40, 50]) await pass(f, at(m));
    expect(confirmations(f).map((t) => t.keyword)).toEqual(["mot 2"]);
    expect(await get("k2")).toMatchObject({ status: "SUSPECT", statusReason: "truncated_serp", confirmStatus: "EXPIRED", confirmedAt: null });
  }, 30_000);

  it("la semaine suivante, le dernier rang connu reste celui d'avant la page tronquée", async () => {
    await addSite();
    await addKw(1);
    await row("k1", "2026-10-05", 6);
    await row("k1", PW, null, "desktop", { depthRead: 4, statusReason: "truncated_serp" });
    await row("k1", W, 5, "mobile");
    const f = server({ serpFor: () => page(100) });
    for (const m of [0, 5]) await pass(f, at(m));
    expect(await get("k1")).toMatchObject({ status: "SUSPECT", statusReason: "sudden_drop", depthRead: 100 });
  });

  it("rang propre en 4e et liens google.com/goto dont le site est connu : relevé OK", async () => {
    await addSite();
    await addKw(1);
    const results = filler(50).map((r, i) => (i === 3 ? OWN : i >= 30 ? { domain: "google.com", url: `https://www.google.com/goto?url=x${i}`, breadcrumb: `https://site${i}.ci › a` } : r));
    const f = server({ serpFor: () => ({ exactResults: true, results }) });
    for (const m of [0, 5]) await pass(f, at(m));
    expect(await get("k1")).toMatchObject({ status: "OK", statusReason: null, position: 4, organicCount: 50 });
  });
});

describe("relevé à la demande", () => {
  it("une chute relevée exprès ne remplace pas la position de la semaine, mais elle est dite ; le délai d'une heure tient", async () => {
    await addSite();
    await addKw(1);
    await row("k1", W, 3);
    await row("k1", W, 3, "mobile");
    const f = server({ rankFor: () => null });
    let sent = 0;
    for (let i = 0; i < 6; i++) {
      if ((await release(f, at(600 + i * 3))).launched) sent++;
      await ingest(f, at(601 + i * 3));
    }
    expect(sent).toBe(1);
    expect(await get("k1")).toMatchObject({ status: "OK", position: 3, url: "https://exemple.com/p", confirmStatus: "NONE" });
    const { runs } = await state.loadRelevesState({ siteId: "s", prisma: db.prisma, now: clock, env: ENV });
    expect(runs[0]).toMatchObject({ status: "success", items: [{ state: "done", message: "Chute à vérifier au prochain relevé hebdomadaire ; la position de la semaine est conservée." }] });
    await pass(f, at(630));
    expect(confirmations(f)).toHaveLength(0);
  });

  it("page illisible : position conservée, échec journalisé, mot-clé ni relancé dans l'heure ni rechoisi en premier", async () => {
    await addSite();
    for (const i of [1, 2]) {
      await addKw(i);
      await row(`k${i}`, W, 3, "desktop", { checkedAt: at(i) });
      await row(`k${i}`, W, 3, "mobile", { checkedAt: at(i) });
    }
    const f = server({ serpFor: () => page(0) });
    await release(f, at(600));
    await ingest(f, at(601));
    expect(await get("k1")).toMatchObject({ status: "OK", position: 3 });
    const events = await ev.loadRankEvents(db.prisma, { siteId: "s", types: ["done", "failure"], since: at(0) });
    expect(events.map((e) => e.type)).toEqual(["failure"]);
    expect((await release(f, at(630))).launched).toBe(false);
    expect(f.tasks).toHaveLength(1);
    const choice = await sel.loadKeywordSelection({ siteId: "s", device: "desktop", now: at(640) });
    expect(choice?.keywordIds).toEqual(["k2", "k1"]);
  });

  it.each([40101, 40103, 40403])("relevé en échec chez DataForSEO (%i) : message juste et nouvelle demande permise aussitôt", async (statusCode) => {
    await addSite();
    await addKw(1);
    await row("k1", W, 3);
    await row("k1", W, 3, "mobile");
    const f = server({ failedStayReady: true, serpFor: (t) => (t.id.endsWith("-1") ? { statusCode } : page(100, 7)) });
    await release(f, at(600));
    await ingest(f, at(601));
    const { runs } = await state.loadRelevesState({ siteId: "s", prisma: db.prisma, now: clock, env: ENV });
    expect(runs[0]).toMatchObject({ status: "failed", items: [{ state: "failed" }] });
    expect(runs[0]!.message).toContain("Il peut être redemandé");
    expect((await release(f, at(603))).launched).toBe(true);
    await ingest(f, at(604));
    expect(await get("k1")).toMatchObject({ status: "OK", position: 7 });
    expect(f.tasks).toHaveLength(2);
  });

  it("jamais revenu en 24 h : il peut être redemandé aussitôt", async () => {
    await addSite();
    await addKw(1);
    const f = server();
    f.setReady(false);
    await release(f, at(0));
    await ingest(f, at(24 * 60 + 5));
    expect((await release(f, at(24 * 60 + 6))).launched).toBe(true);
  });

  it("fait après un relevé SUSPECT, il sert de confirmation : aucun `:cf` n'est payé", async () => {
    await addSite();
    await addKw(1);
    await row("k1", PW, 4);
    await row("k1", W, null, "desktop", { status: "SUSPECT", statusReason: "sudden_drop", confirmStatus: "PENDING", checkedAt: at(0) });
    await row("k1", W, 3, "mobile");
    const f = server({ serpFor: () => page(100) });
    await release(f, at(65));
    await pass(f, at(70));
    await pass(f, at(200));
    expect(f.tasks.map((t) => t.tag)).toEqual([`acc:k1:d:2384:${W}:od`]);
    expect(await get("k1")).toMatchObject({ status: "OK", statusReason: "confirmed_null", confirmStatus: "CONFIRMED" });
  });

  it("une absence déjà confirmée puis relevée de nouveau reste confirmée, sans nouvelle attente", async () => {
    await addSite();
    await addKw(1);
    await row("k1", PW, 4);
    await row("k1", W, null, "desktop", { statusReason: "confirmed_null", confirmStatus: "CONFIRMED", depthRead: 100 });
    await row("k1", W, 3, "mobile");
    const f = server({ serpFor: () => page(100) });
    await release(f, at(600));
    await pass(f, at(605));
    await pass(f, at(700));
    expect(f.tasks).toHaveLength(1);
    expect(await get("k1")).toMatchObject({ status: "OK", position: null });
  });
});
