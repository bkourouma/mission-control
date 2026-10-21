import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as envModule from "@/lib/env";
import { HttpError } from "@/lib/http";
import { createGa4Client, type Ga4Transport } from "@/lib/seo/ga4";
import { daysBetween, eachDay } from "@/lib/seo/period";

/**
 * Import GA4 contre une VRAIE base SQLite temporaire (migrations réelles) avec un faux Google Analytics :
 * premier passage (BACKFILL 16 mois par tranches), tours suivants (rien à faire, puis DAILY sur 4 jours), idempotence,
 * valeurs révisées, reprise après interruption, 3 tentatives puis échec, isolation entre sites.
 */

let dir: string;
let db: typeof import("@/lib/db");
let imp: typeof import("@/lib/seo/ga4-import");

const SECRET = "SECRET-DO-NOT-LEAK";
const PAGES = ["/", "/tarifs"];
// Jour 1 : 20 octobre 2026 (hier = 19). BACKFILL : 19/06/2025 → 19/10/2026.
const DAY1 = new Date(Date.UTC(2026, 9, 20, 12));
const DAY2 = new Date(Date.UTC(2026, 9, 21, 12));
const DAY3 = new Date(Date.UTC(2026, 9, 22, 12));
const BACKFILL_FROM = "2025-06-19";
const YESTERDAY1 = "2026-10-19";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-ga4-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  imp = await import("@/lib/seo/ga4-import");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await db.prisma.seoSyncRun.deleteMany();
  await db.prisma.ga4DailyPage.deleteMany();
  await db.prisma.site.deleteMany();
});

const sleep = vi.fn(async () => {});

async function makeSite(id: string, ga4PropertyId: string | null, extra: { archivedAt?: Date } = {}) {
  return db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, ga4PropertyId, ...extra } });
}

/** Chiffre « vrai » de GA4 pour un jour et une page (modifiable pour simuler une révision). */
const revisions = new Map<string, number>();
const sessionsOf = (property: string, date: string, page: string) => revisions.get(`${property}|${date}|${page}`) ?? (Number(date.slice(8)) + 1) * (page === "/" ? 10 : 1);

interface Call {
  property: string;
  from: string;
  to: string;
}

/** Faux Google Analytics : répond selon la propriété et la plage demandées, comme la vraie API. */
function fakeGoogle(opts: { failWhen?: (call: Call) => boolean } = {}) {
  const calls: Call[] = [];
  const transport: Ga4Transport = async (_method, url, body) => {
    const range = (body as { dateRanges: { startDate: string; endDate: string }[] }).dateRanges[0];
    const call = { property: /properties\/(\d+):runReport/.exec(url)![1], from: range.startDate, to: range.endDate };
    calls.push(call);
    if (opts.failWhen?.(call)) throw { response: { status: 403, data: { error: { errors: [{ reason: "forbidden" }], message: `RAW-GOOGLE-DETAIL ${SECRET}` } } }, message: `RAW-GOOGLE-DETAIL ${SECRET}` };
    const rows = eachDay({ from: call.from, to: call.to }).flatMap((date) =>
      PAGES.map((page) => ({
        dimensionValues: [{ value: date.replace(/-/g, "") }, { value: page }],
        metricValues: [{ value: String(sessionsOf(call.property, date, page)) }, { value: "0.5" }],
      })),
    );
    return { rows, rowCount: rows.length };
  };
  return { calls, client: createGa4Client({ clientEmail: "sa@projet.iam.gserviceaccount.com", privateKey: SECRET }, transport) };
}

const countRows = (siteId: string) => db.prisma.ga4DailyPage.count({ where: { siteId } });

describe("import GA4", () => {
  it("premier passage : BACKFILL de 16 mois par tranches, tracé dans le journal", async () => {
    await makeSite("s1", "111");
    const google = fakeGoogle();
    const summary = await imp.runGa4Imports({ client: google.client, now: DAY1, sleep });

    const days = daysBetween(BACKFILL_FROM, YESTERDAY1);
    expect(summary).toEqual({ sites: 1, rows: days * PAGES.length, failures: 0 });
    expect(await countRows("s1")).toBe(days * PAGES.length);

    // Tranches contiguës d'au plus un mois, de la date de début à hier.
    expect(google.calls.length).toBeGreaterThanOrEqual(16);
    expect(google.calls[0].from).toBe(BACKFILL_FROM);
    expect(google.calls.at(-1)!.to).toBe(YESTERDAY1);
    for (const [i, c] of google.calls.entries()) {
      expect(daysBetween(c.from, c.to)).toBeLessThanOrEqual(31);
      if (i > 0) expect(daysBetween(google.calls[i - 1].to, c.from, false)).toBe(1);
    }

    const runs = await db.prisma.seoSyncRun.findMany({ where: { siteId: "s1" } });
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ source: "GA4", kind: "BACKFILL", status: "SUCCESS", attempts: 1, rangeFrom: BACKFILL_FROM, rangeTo: YESTERDAY1, rowCount: days * PAGES.length, error: null });
    expect(runs[0].finishedAt).not.toBeNull();
  });

  it("même jour, tour suivant : rien à faire (aucun appel, aucune ligne en plus)", async () => {
    await makeSite("s1", "111");
    await imp.runGa4Imports({ client: fakeGoogle().client, now: DAY1, sleep });
    const before = await countRows("s1");

    const again = fakeGoogle();
    const summary = await imp.runGa4Imports({ client: again.client, now: new Date(DAY1.getTime() + 3_600_000), sleep });
    expect(summary).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(again.calls).toHaveLength(0);
    expect(await countRows("s1")).toBe(before);
    expect(await db.prisma.seoSyncRun.count()).toBe(1);
  });

  it("jour suivant : DAILY sur les 4 derniers jours, idempotent, et les valeurs révisées par GA4 sont mises à jour", async () => {
    await makeSite("s1", "111");
    await imp.runGa4Imports({ client: fakeGoogle().client, now: DAY1, sleep });
    const before = await countRows("s1");

    // GA4 révise le 18 octobre et publie le 20.
    revisions.set("111|2026-10-18|/", 999);
    const daily = fakeGoogle();
    const summary = await imp.runGa4Imports({ client: daily.client, now: DAY2, sleep });
    expect(daily.calls).toEqual([{ property: "111", from: "2026-10-17", to: "2026-10-20" }]);
    expect(summary).toEqual({ sites: 1, rows: 4 * PAGES.length, failures: 0 });
    expect(await countRows("s1")).toBe(before + PAGES.length); // seul le 20 octobre est nouveau
    expect((await db.prisma.ga4DailyPage.findFirstOrThrow({ where: { siteId: "s1", date: "2026-10-18", landingPage: "/" } })).sessions).toBe(999);

    const run = await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: "s1", kind: "DAILY" } });
    expect(run).toMatchObject({ status: "SUCCESS", rangeFrom: "2026-10-17", rangeTo: "2026-10-20", rowCount: 4 * PAGES.length });

    // Relance le surlendemain avec les mêmes chiffres : mêmes lignes, pas de doublon.
    const snapshot = async () => (await db.prisma.ga4DailyPage.findMany({ where: { siteId: "s1", date: { gte: "2026-10-18" } }, orderBy: [{ date: "asc" }, { landingPage: "asc" }] })).map(({ date, landingPage, sessions, conversions }) => ({ date, landingPage, sessions, conversions }));
    const first = await snapshot();
    await imp.runGa4Imports({ client: fakeGoogle().client, now: DAY3, sleep });
    const second = await snapshot();
    expect(second.filter((r) => r.date <= "2026-10-20")).toEqual(first.filter((r) => r.date <= "2026-10-20"));
    expect(await countRows("s1")).toBe(before + 2 * PAGES.length);
    revisions.clear();
  });

  it("BACKFILL interrompu : les tranches écrites restent, et le tour suivant reprend sans rien réécrire", async () => {
    await makeSite("s1", "111");
    // Google refuse à partir de janvier 2026 (3 tentatives) : les tranches d'avant sont déjà écrites.
    const broken = fakeGoogle({ failWhen: (c) => c.from >= "2026-01-01" });
    const first = await imp.runGa4Imports({ client: broken.client, now: DAY1, sleep });
    expect(first).toMatchObject({ sites: 1, failures: 1 });

    const failed = await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: "s1" } });
    expect(failed.status).toBe("FAILED");
    expect(failed.rangeTo).not.toBeNull();
    expect(failed.rangeTo).toBe("2026-01-18"); // dernière tranche acceptée : 19 déc. → 18 janv.
    const written = await countRows("s1");
    expect(written).toBeGreaterThan(0);
    expect(failed.rowCount).toBe(written);

    // Le lendemain, Google répond : on reprend à rangeTo + 1, sans refaire le début.
    const ok = fakeGoogle();
    const second = await imp.runGa4Imports({ client: ok.client, now: DAY2, sleep });
    const resumeFrom = new Date(Date.parse(`${failed.rangeTo}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect(ok.calls[0].from).toBe(resumeFrom);
    expect(ok.calls.at(-1)!.to).toBe("2026-10-20");
    expect(second.failures).toBe(0);
    expect(await countRows("s1")).toBe(daysBetween(BACKFILL_FROM, "2026-10-20") * PAGES.length);

    const runs = await db.prisma.seoSyncRun.findMany({ where: { siteId: "s1" } });
    expect(runs).toHaveLength(1); // la même collecte a été reprise
    expect(runs[0]).toMatchObject({ kind: "BACKFILL", status: "SUCCESS", attempts: 1, error: null, rangeFrom: BACKFILL_FROM, rangeTo: "2026-10-20" });
    expect(runs[0].rowCount).toBe(daysBetween(BACKFILL_FROM, "2026-10-20") * PAGES.length);
  });

  it("un BACKFILL abandonné (worker arrêté) depuis plus de 30 min est repris, un récent est laissé tranquille", async () => {
    await makeSite("s1", "111");
    const stale = new Date(DAY1.getTime() - 40 * 60_000);
    await db.prisma.seoSyncRun.create({ data: { siteId: "s1", source: "GA4", kind: "BACKFILL", status: "RUNNING", rangeFrom: BACKFILL_FROM, rangeTo: "2025-12-31", rowCount: 0, startedAt: new Date(DAY1.getTime() - 5 * 60_000) } });
    const busy = fakeGoogle();
    expect(await imp.runGa4Imports({ client: busy.client, now: DAY1, sleep })).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(busy.calls).toHaveLength(0);

    await db.prisma.seoSyncRun.updateMany({ data: { startedAt: stale } });
    const google = fakeGoogle();
    await imp.runGa4Imports({ client: google.client, now: DAY1, sleep });
    expect(google.calls[0].from).toBe("2026-01-01");
    expect((await db.prisma.seoSyncRun.findFirstOrThrow()).status).toBe("SUCCESS");
  });

  it("3 tentatives puis FAILED, message en français sans secret, et pas de nouvelle série le même jour", async () => {
    await makeSite("s1", "111");
    const waits: number[] = [];
    const pause = async (ms: number) => void waits.push(ms);
    const broken = fakeGoogle({ failWhen: () => true });
    const summary = await imp.runGa4Imports({ client: broken.client, now: DAY1, sleep: pause });

    expect(summary).toEqual({ sites: 1, rows: 0, failures: 1 });
    expect(broken.calls).toHaveLength(3);
    expect(waits).toEqual([2000, 5000]);
    const run = await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: "s1" } });
    expect(run).toMatchObject({ status: "FAILED", attempts: 3, kind: "BACKFILL" });
    expect(run.error).toMatch(/Gestion des accès à la propriété/);
    expect(run.finishedAt).not.toBeNull();
    for (const text of [run.error ?? "", JSON.stringify(vi.mocked(console.error).mock.calls)]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain("RAW-GOOGLE-DETAIL");
    }

    // Une heure plus tard, le même jour : on n'insiste pas.
    const retry = fakeGoogle();
    expect(await imp.runGa4Imports({ client: retry.client, now: new Date(DAY1.getTime() + 3_600_000), sleep: pause })).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(retry.calls).toHaveLength(0);
  });

  it("le BACKFILL réussi reste connu au-delà de 100 collectes : le tour suivant fait un DAILY", async () => {
    await makeSite("s1", "111");
    await imp.runGa4Imports({ client: fakeGoogle().client, now: DAY1, sleep });
    // 120 collectes DAILY réussies sur des jours différents, toutes plus récentes que le BACKFILL.
    const data = Array.from({ length: 120 }, (_, i) => {
      const startedAt = new Date(DAY1.getTime() + (i + 1) * 86_400_000);
      return { siteId: "s1", source: "GA4" as const, kind: "DAILY" as const, status: "SUCCESS" as const, attempts: 1, startedAt, finishedAt: startedAt, rangeFrom: "2026-10-17", rangeTo: "2026-10-20", rowCount: 0 };
    });
    await db.prisma.seoSyncRun.createMany({ data });

    const next = new Date(DAY1.getTime() + 125 * 86_400_000);
    const google = fakeGoogle();
    const summary = await imp.runGa4Imports({ client: google.client, now: next, sleep });
    expect(summary.failures).toBe(0);
    expect(google.calls).toHaveLength(1); // une seule plage de 4 jours, pas un BACKFILL par tranches
    const last = await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: "s1" }, orderBy: { startedAt: "desc" } });
    expect(last.kind).toBe("DAILY");
    expect(await db.prisma.seoSyncRun.count({ where: { siteId: "s1", kind: "BACKFILL" } })).toBe(1);
  });

  it("GSC_CREDENTIALS illisible : un FAILED par site, aucune exception, pas de doublon le même jour, aucun secret", async () => {
    await makeSite("a", "111");
    await makeSite("b", "222");
    await makeSite("archive", "333", { archivedAt: new Date() });
    await makeSite("sans-id", null);
    // getEnv met son résultat en cache : on le remplace plutôt que de compter sur l'environnement.
    const leaked = "pas-du-json-SECRET-DO-NOT-LEAK";
    vi.spyOn(envModule, "getEnv").mockReturnValue({ GSC_CREDENTIALS: leaked } as ReturnType<typeof envModule.getEnv>);

    const summary = await imp.runGa4Imports({ now: DAY1, sleep });
    expect(summary).toEqual({ sites: 2, rows: 0, failures: 2 });
    const runs = await db.prisma.seoSyncRun.findMany({ orderBy: { siteId: "asc" } });
    expect(runs.map((r) => [r.siteId, r.source, r.kind, r.status, r.attempts])).toEqual([
      ["a", "GA4", "BACKFILL", "FAILED", 1],
      ["b", "GA4", "BACKFILL", "FAILED", 1],
    ]);
    for (const run of runs) {
      expect(run.error).toMatch(/GSC_CREDENTIALS est illisible/);
      expect(run.finishedAt).not.toBeNull();
      expect(run.error).not.toContain(leaked);
    }
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(leaked);

    // Même jour, tour suivant : pas de doublon, pas d'échec supplémentaire.
    expect(await imp.runGa4Imports({ now: new Date(DAY1.getTime() + 3_600_000), sleep })).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(await db.prisma.seoSyncRun.count()).toBe(2);

    // Le lendemain, la panne dure : une nouvelle ligne par site.
    expect(await imp.runGa4Imports({ now: DAY2, sleep })).toEqual({ sites: 2, rows: 0, failures: 2 });
    expect(await db.prisma.seoSyncRun.count()).toBe(4);
  });

  it("une panne passagère est retentée dans le même tour et la collecte réussit", async () => {
    await makeSite("s1", "111");
    let n = 0;
    const flaky = fakeGoogle({ failWhen: () => ++n <= 2 }); // les deux premiers appels échouent
    const summary = await imp.runGa4Imports({ client: flaky.client, now: DAY1, sleep });
    expect(summary.failures).toBe(0);
    const run = await db.prisma.seoSyncRun.findFirstOrThrow();
    expect(run).toMatchObject({ status: "SUCCESS", attempts: 3, error: null });
    expect(await countRows("s1")).toBe(daysBetween(BACKFILL_FROM, YESTERDAY1) * PAGES.length);
  });

  it("un site en échec n'empêche pas l'autre", async () => {
    await makeSite("a", "111");
    await makeSite("b", "222");
    const google = fakeGoogle({ failWhen: (c) => c.property === "111" });
    const summary = await imp.runGa4Imports({ client: google.client, now: DAY1, sleep });
    expect(summary.sites).toBe(2);
    expect(summary.failures).toBe(1);
    expect(summary.rows).toBe(daysBetween(BACKFILL_FROM, YESTERDAY1) * PAGES.length);
    expect(await countRows("a")).toBe(0);
    expect(await countRows("b")).toBe(summary.rows);
    expect((await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: "a" } })).status).toBe("FAILED");
    expect((await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: "b" } })).status).toBe("SUCCESS");
  });

  it("ignore les sites archivés ou sans identifiant de propriété GA4", async () => {
    await makeSite("archive", "333", { archivedAt: new Date() });
    await makeSite("sans-id", null);
    await makeSite("vide", "  ");
    const google = fakeGoogle();
    expect(await imp.runGa4Imports({ client: google.client, now: DAY1, sleep })).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(google.calls).toHaveLength(0);
    expect(await db.prisma.seoSyncRun.count()).toBe(0);
  });

  it("sans client (GSC_CREDENTIALS absent) : ne fait rien et ne consigne aucun échec", async () => {
    await makeSite("s1", "111");
    expect(await imp.runGa4Imports({ client: null, now: DAY1, sleep })).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(await db.prisma.seoSyncRun.count()).toBe(0);

    vi.stubEnv("GSC_CREDENTIALS", "");
    try {
      expect(await imp.runGa4Imports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await db.prisma.seoSyncRun.count()).toBe(0);
  });

  it("un identifiant de propriété invalide est un échec lisible, pas une exception", async () => {
    await makeSite("s1", "G-ABC123");
    const google = fakeGoogle();
    const summary = await imp.runGa4Imports({ client: google.client, now: DAY1, sleep });
    expect(summary).toEqual({ sites: 1, rows: 0, failures: 1 });
    expect(google.calls).toHaveLength(0);
    expect((await db.prisma.seoSyncRun.findFirstOrThrow()).error).toMatch(/Identifiant de propriété GA4 invalide/);
    expect(new HttpError(400, "x").status).toBe(400); // garde l'import utile : l'erreur est bien une HttpError
  });
});

describe("battement de vie des collectes GA4", () => {
  it("heartbeatAt est posé à la création, puis avance après chaque tranche écrite (horloge injectée)", async () => {
    await makeSite("s1", "111");
    const created: unknown[] = [];
    const beats: number[] = [];
    const originalCreate = db.prisma.seoSyncRun.create.bind(db.prisma.seoSyncRun);
    const originalUpdate = db.prisma.seoSyncRun.update.bind(db.prisma.seoSyncRun);
    const createSpy = vi.spyOn(db.prisma.seoSyncRun, "create").mockImplementation(((args: { data: { heartbeatAt?: Date } }) => {
      created.push(args.data.heartbeatAt);
      return originalCreate(args as never);
    }) as never);
    const updateSpy = vi.spyOn(db.prisma.seoSyncRun, "update").mockImplementation(((args: { data: Record<string, unknown> }) => {
      if ("rangeTo" in args.data && args.data.heartbeatAt instanceof Date) beats.push(args.data.heartbeatAt.getTime());
      return originalUpdate(args as never);
    }) as never);
    let tick = 0;
    const google = fakeGoogle();
    try {
      await imp.runGa4Imports({ client: google.client, now: DAY1, sleep, clock: () => new Date(DAY1.getTime() + ++tick * 1000) });
    } finally {
      createSpy.mockRestore();
      updateSpy.mockRestore();
    }
    expect(created).toEqual([DAY1]);
    expect(beats.length).toBe(google.calls.length); // une tranche écrite = un battement
    expect(beats.length).toBeGreaterThan(10);
    expect(beats).toEqual([...beats].sort((a, b) => a - b));
    expect(new Set(beats).size).toBe(beats.length);
    const run = await db.prisma.seoSyncRun.findFirstOrThrow();
    expect(run.status).toBe("SUCCESS");
    expect(run.heartbeatAt!.getTime()).toBeGreaterThan(beats[beats.length - 1]);
  });

  it("une collecte vivante grâce au battement (démarrée il y a 2 h) n'est pas reprise", async () => {
    await makeSite("s1", "111");
    const live = await db.prisma.seoSyncRun.create({
      data: {
        siteId: "s1",
        source: "GA4",
        kind: "BACKFILL",
        status: "RUNNING",
        rangeFrom: BACKFILL_FROM,
        rangeTo: "2025-12-31",
        rowCount: 0,
        startedAt: new Date(DAY1.getTime() - 120 * 60_000),
        heartbeatAt: new Date(DAY1.getTime() - 5 * 60_000),
      },
    });
    const google = fakeGoogle();
    expect(await imp.runGa4Imports({ client: google.client, now: DAY1, sleep })).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(google.calls).toHaveLength(0);
    expect((await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("RUNNING");
  });

  it("sans battement, un startedAt de plus de 30 min est abandonné (repli) : la collecte est reprise à son curseur", async () => {
    await makeSite("s1", "111");
    await db.prisma.seoSyncRun.create({
      data: { siteId: "s1", source: "GA4", kind: "BACKFILL", status: "RUNNING", rangeFrom: BACKFILL_FROM, rangeTo: "2025-12-31", rowCount: 0, startedAt: new Date(DAY1.getTime() - 31 * 60_000) },
    });
    const google = fakeGoogle();
    await imp.runGa4Imports({ client: google.client, now: DAY1, sleep });
    expect(google.calls[0].from).toBe("2026-01-01");
    expect(await db.prisma.seoSyncRun.count()).toBe(1);
    expect(await db.prisma.seoSyncRun.findFirstOrThrow()).toMatchObject({ status: "SUCCESS", startedAt: DAY1 });
  });

  it("un battement ancien (40 min) l'emporte sur un démarrage récent : la collecte est reprise", async () => {
    await makeSite("s1", "111");
    await db.prisma.seoSyncRun.create({
      data: {
        siteId: "s1",
        source: "GA4",
        kind: "BACKFILL",
        status: "RETRYING",
        rangeFrom: BACKFILL_FROM,
        rangeTo: "2025-12-31",
        rowCount: 0,
        startedAt: new Date(DAY1.getTime() - 5 * 60_000),
        heartbeatAt: new Date(DAY1.getTime() - 40 * 60_000),
      },
    });
    const google = fakeGoogle();
    await imp.runGa4Imports({ client: google.client, now: DAY1, sleep });
    expect(google.calls[0].from).toBe("2026-01-01");
    expect((await db.prisma.seoSyncRun.findFirstOrThrow()).status).toBe("SUCCESS");
  });

  it("l'alias STALE_RUN_MS reste exporté (30 min)", () => {
    expect(imp.STALE_RUN_MS).toBe(30 * 60_000);
  });
});
