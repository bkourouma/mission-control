import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ChangementsDb } from "@/lib/seo/ranked-page-change";

/** Changements de page classée contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let rpc: typeof import("@/lib/seo/ranked-page-change");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankedpage-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  rpc = await import("@/lib/seo/ranked-page-change");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
});

const A = "https://exemple.com/a";
const B = "https://exemple.com/b";
const SERIE = { siteId: "s1", keywordId: "k1", device: "desktop", locationCode: 2384 };

async function seed() {
  await db.prisma.site.create({ data: { id: "s1", name: "s1", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
  await db.prisma.seoKeyword.create({ data: { id: "k1", siteId: "s1", seoSiteId: "s1", siteDomain: "exemple.com", query: "audit seo", status: "TRACKED" } });
}

async function releve(weekStart: string, url: string | null, extra: { siteId?: string | null; device?: string; position?: number | null } = {}) {
  const device = extra.device ?? "desktop";
  const data = {
    siteId: extra.siteId === undefined ? "s1" : extra.siteId,
    keywordId: "k1",
    device,
    locationCode: 2384,
    languageCode: "fr",
    weekStart,
    position: extra.position === undefined ? 3 : extra.position,
    url,
  };
  await db.prisma.seoRankCheck.upsert({
    where: { keywordId_device_locationCode_weekStart: { keywordId: "k1", device, locationCode: 2384, weekStart } },
    create: data,
    update: data,
  });
}

const changes = () => db.prisma.rankedPageChange.findMany({ orderBy: { date: "asc" } });
const sync = () => rpc.synchroniserChangementsSerie(db.prisma as unknown as ChangementsDb, SERIE);

describe("synchroniserChangementsSerie", () => {
  it("crée le changement, puis est idempotent", async () => {
    await seed();
    await releve("2026-10-05", A);
    await releve("2026-10-12", B, { position: 2 });
    expect(await sync()).toEqual({ crees: 1, misAJour: 0, supprimes: 0 });
    const first = await changes();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ siteId: "s1", motCleId: "k1", appareil: "desktop", codeLieu: 2384, date: "2026-10-12", pageAvant: A, pageApres: B, positionAvant: 3, positionApres: 2 });
    expect(await sync()).toEqual({ crees: 0, misAJour: 0, supprimes: 0 });
    expect(await changes()).toEqual(first);
  });

  it("un re-relevé de la même semaine qui revient à l'ancienne page supprime le changement ; un autre le met à jour", async () => {
    await seed();
    await releve("2026-10-05", A);
    await releve("2026-10-12", B);
    await sync();
    await releve("2026-10-12", "https://exemple.com/c");
    expect(await sync()).toEqual({ crees: 0, misAJour: 1, supprimes: 0 });
    expect((await changes())[0]!.pageApres).toBe("https://exemple.com/c");
    await releve("2026-10-12", `${A}/`);
    expect(await sync()).toEqual({ crees: 0, misAJour: 0, supprimes: 1 });
    expect(await changes()).toHaveLength(0);
  });

  it("ne supprime jamais un changement dont le relevé n'existe plus", async () => {
    await seed();
    await releve("2026-10-05", A);
    await releve("2026-10-12", B);
    await sync();
    await db.prisma.seoRankCheck.deleteMany({ where: { weekStart: "2026-10-12" } });
    expect(await sync()).toEqual({ crees: 0, misAJour: 0, supprimes: 0 });
    expect(await changes()).toHaveLength(1);
  });

  it("relevé orphelin (siteId null) : rien n'est écrit", async () => {
    await seed();
    await releve("2026-10-05", A, { siteId: null });
    await releve("2026-10-12", B, { siteId: null });
    expect(await rpc.synchroniserChangementsSerie(db.prisma as unknown as ChangementsDb, { ...SERIE, siteId: null })).toEqual({ crees: 0, misAJour: 0, supprimes: 0 });
    expect(await changes()).toHaveLength(0);
  });

  it("supprimer le mot-clé ou le site supprime ses changements (cascade)", async () => {
    await seed();
    await releve("2026-10-05", A);
    await releve("2026-10-12", B);
    await sync();
    await db.prisma.seoKeyword.delete({ where: { id: "k1" } });
    expect(await changes()).toHaveLength(0);
    await db.prisma.seoKeyword.create({ data: { id: "k1", siteId: "s1", seoSiteId: "s1", siteDomain: "exemple.com", query: "audit seo", status: "TRACKED" } });
    await releve("2026-10-05", A);
    await releve("2026-10-12", B);
    await sync();
    await db.prisma.site.delete({ where: { id: "s1" } });
    expect(await changes()).toHaveLength(0);
  });
});

describe("reconstituerChangementsPage", () => {
  it("simulation : n'écrit rien ; exécution : crée ; relancée : ne crée plus rien", async () => {
    await seed();
    await releve("2026-10-05", A);
    await releve("2026-10-12", B);
    await releve("2026-10-05", A, { device: "mobile" });
    await releve("2026-10-12", A, { device: "mobile" });
    await releve("2026-10-05", A, { siteId: null, device: "orphelin" });
    await releve("2026-10-12", B, { siteId: null, device: "orphelin" });
    const dbx = db.prisma as unknown as ChangementsDb;

    const sec = await rpc.reconstituerChangementsPage({ db: dbx, seche: true });
    expect(sec).toMatchObject({ seche: true, series: 2, changementsTrouves: 1, crees: 1, dejaPresents: 0, supprimes: 0, erreurs: [] });
    expect(sec.aCreer).toHaveLength(1);
    expect(await changes()).toHaveLength(0);

    const exec = await rpc.reconstituerChangementsPage({ db: dbx, seche: false });
    expect(exec).toMatchObject({ series: 2, changementsTrouves: 1, crees: 1, erreurs: [] });
    expect(await changes()).toHaveLength(1);

    const encore = await rpc.reconstituerChangementsPage({ db: dbx, seche: false });
    expect(encore).toMatchObject({ crees: 0, misAJour: 0, dejaPresents: 1, supprimes: 0 });
    expect(await changes()).toHaveLength(1);

    expect(await rpc.reconstituerChangementsPage({ db: dbx, siteId: "autre", seche: true })).toMatchObject({ series: 0 });
  });

  it("une erreur sur une série n'arrête pas les autres", async () => {
    await seed();
    await releve("2026-10-05", A);
    await releve("2026-10-12", B);
    await releve("2026-10-05", A, { device: "mobile" });
    await releve("2026-10-12", B, { device: "mobile" });
    const reel = db.prisma;
    const faux = {
      seoRankCheck: {
        groupBy: reel.seoRankCheck.groupBy.bind(reel.seoRankCheck),
        findMany: (args: { where: { device: string } }) => {
          if (args.where.device === "desktop") throw new Error("lecture impossible");
          return (reel.seoRankCheck.findMany as (a: unknown) => unknown)(args);
        },
      },
      rankedPageChange: reel.rankedPageChange,
    } as unknown as ChangementsDb;
    const bilan = await rpc.reconstituerChangementsPage({ db: faux, seche: false });
    expect(bilan.series).toBe(2);
    expect(bilan.erreurs).toHaveLength(1);
    expect(bilan.crees).toBe(1);
  });
});

describe("enregistrerChangementPageMeilleurEffort", () => {
  it("l'erreur d'écriture ne fait pas échouer l'enveloppe", async () => {
    await seed();
    await releve("2026-10-05", A);
    await releve("2026-10-12", B);
    const reel = db.prisma;
    const faux = {
      seoRankCheck: reel.seoRankCheck,
      rankedPageChange: { findMany: reel.rankedPageChange.findMany.bind(reel.rankedPageChange), upsert: () => { throw new Error("écriture refusée"); }, deleteMany: reel.rankedPageChange.deleteMany.bind(reel.rankedPageChange) },
    } as unknown as ChangementsDb;
    await expect(rpc.enregistrerChangementPageMeilleurEffort(faux, SERIE)).resolves.toBeNull();
    expect(await changes()).toHaveLength(0);
  });
});
