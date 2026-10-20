import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createGscClient, type GscTransport } from "@/lib/gsc";
import { eachDay, shiftDays } from "@/lib/seo/period";

/**
 * Import Search Console contre une VRAIE base SQLite temporaire (migrations réelles) et un faux Google (transport
 * injectable) qui simule searchAnalytics : dimensions, dates, pagination par pages pleines, totaux plus grands que la
 * somme des lignes (requêtes anonymisées), jours pas encore publiés.
 */

let dir: string;
let db: typeof import("@/lib/db");
let imp: typeof import("@/lib/seo/gsc-import");

// 20 oct. 2026, 12 h UTC → jour Paris = 20 ; dernier jour disponible = 18 oct. (Los Angeles 20 oct. − 2 jours).
const NOW = new Date("2026-10-20T12:00:00Z");
const END = "2026-10-18";
const BACKFILL_START = "2025-06-19"; // 16 mois avant le 18 oct. 2026, plus un jour
const PROPERTY = "sc-domain:exemple.com";
const SECRET = "SECRET-CLE-PRIVEE";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gsc-import-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  imp = await import("@/lib/seo/gsc-import");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany(); // cascade : lignes, totaux et journal
});

// ── Faux Google ──────────────────────────────────────────────

interface Call {
  dims: string;
  start: string;
  end: string;
  startRow: number;
  rowLimit: number;
}

interface FakeOptions {
  /** Dernier jour publié par Google (les suivants ne renvoient rien). */
  availableUntil?: string;
  /** Nombre de lignes détaillées par jour. */
  perDay?: number;
  /** Variation des chiffres d'un jour (Google révise ses données). */
  bump?: (date: string) => number;
  /** Appareils renvoyés par la requête « date, device » (défaut : les trois). */
  devices?: string[];
  /** Fait échouer l'appel (erreur brute, avec un secret dans son message). */
  fail?: (call: Call) => boolean;
}

function fakeGoogle(opts: FakeOptions = {}) {
  const calls: Call[] = [];
  const perDay = () => opts.perDay ?? 2;
  const detail = (date: string) =>
    Array.from({ length: perDay() }, (_, i) => ({
      keys: [date, `requête ${i}`, `https://exemple.com/p${i}`, i % 2 ? "fra" : "civ", i % 2 ? "MOBILE" : "DESKTOP"],
      clicks: 2 + (opts.bump?.(date) ?? 0),
      impressions: 20,
      ctr: 0.1,
      position: 5 + i,
    }));
  const days = (start: string, end: string) => {
    const last = opts.availableUntil ?? END;
    return eachDay({ from: start, to: end <= last ? end : last });
  };

  const transport: GscTransport = async (_method, url, body) => {
    if (!url.includes("/searchAnalytics/query")) throw new Error("appel inattendu");
    expect(url).toContain(encodeURIComponent(PROPERTY));
    const b = body as { startDate: string; endDate: string; dimensions: string[]; rowLimit: number; startRow: number };
    const call: Call = { dims: b.dimensions.join(","), start: b.startDate, end: b.endDate, startRow: b.startRow, rowLimit: b.rowLimit };
    calls.push(call);
    if (opts.fail?.(call)) throw new Error(`échec réseau ${SECRET}`);
    const list = days(b.startDate, b.endDate);
    let rows: unknown[] = [];
    if (call.dims === "date,query,page,country,device") rows = list.flatMap(detail);
    // Les totaux incluent les requêtes anonymisées : toujours supérieurs à la somme des lignes détaillées.
    if (call.dims === "date") rows = list.map((d) => ({ keys: [d], clicks: detail(d).reduce((s, r) => s + r.clicks, 0) + 5, impressions: perDay() * 20 + 50, ctr: 0.09, position: 5.2 }));
    if (call.dims === "date,device") {
      rows = list.flatMap((d) => [
        { keys: [d, "DESKTOP"], clicks: 7, impressions: 90, ctr: 0.08, position: 5 },
        { keys: [d, "MOBILE"], clicks: 3, impressions: 40, ctr: 0.07, position: 6 },
        { keys: [d, "TABLET"], clicks: 0, impressions: 1, ctr: 0, position: 9 },
      ].filter((r) => !opts.devices || opts.devices.includes(r.keys[1])));
    }
    return { rows: rows.slice(b.startRow, b.startRow + b.rowLimit) };
  };
  return { client: createGscClient({ clientEmail: "sa@projet.iam.gserviceaccount.com", privateKey: "k" }, transport), calls, opts };
}

// ── Outils ───────────────────────────────────────────────────

const quiet = () => {};
let seq = 0;
async function makeSite(extra: { gscProperty?: string | null; archivedAt?: Date | null } = {}) {
  const n = ++seq;
  return db.prisma.site.create({
    data: { name: `Site ${n}`, domain: `site${n}.com`, scopeValue: `site${n}.com`, gscProperty: extra.gscProperty === undefined ? PROPERTY : extra.gscProperty, archivedAt: extra.archivedAt ?? null },
  });
}

function importer(google: ReturnType<typeof fakeGoogle> | null, over: Partial<import("@/lib/seo/gsc-import").GscImportDeps> = {}) {
  const deps = {
    client: google ? google.client : null,
    sleep: async () => {},
    now: () => NOW,
    backoffMs: [0, 0],
    throttleMs: 0,
    log: quiet,
    ...over,
  };
  return imp.createGscImporter(deps);
}

const runsOf = (siteId: string) => db.prisma.seoSyncRun.findMany({ where: { siteId }, orderBy: { startedAt: "asc" } });
const markSuccessfulBackfill = (siteId: string, startedAt = new Date("2026-10-10T12:00:00Z")) =>
  db.prisma.seoSyncRun.create({ data: { siteId, source: "GSC", kind: "BACKFILL", status: "SUCCESS", startedAt, finishedAt: startedAt } });

// ── Backfill ─────────────────────────────────────────────────

describe("backfill de 16 mois", () => {
  it("importe par tranches consécutives, du plus ancien au plus récent, puis trace la collecte", async () => {
    const site = await makeSite();
    const google = fakeGoogle();
    const summary = await importer(google, { chunkDays: 30 }).runGscImports();

    const days = eachDay({ from: BACKFILL_START, to: END }).length;
    expect(summary).toEqual({ sites: 1, rows: days * 2, failures: 0 });

    // Lectures de lignes : tranches de 30 jours contiguës, la première part du début des 16 mois, la dernière finit à END.
    const rowCalls = google.calls.filter((c) => c.dims === "date,query,page,country,device");
    expect(rowCalls[0].start).toBe(BACKFILL_START);
    expect(rowCalls.at(-1)!.end).toBe(END);
    rowCalls.slice(1).forEach((c, i) => expect(c.start).toBe(shiftDays(rowCalls[i].end, 1)));
    expect(rowCalls.slice(0, -1).every((c) => eachDay({ from: c.start, to: c.end }).length === 30)).toBe(true);

    const [run, ...others] = await runsOf(site.id);
    expect(others).toEqual([]);
    expect(run).toMatchObject({ source: "GSC", kind: "BACKFILL", status: "SUCCESS", attempts: 1, rowCount: days * 2, rangeFrom: BACKFILL_START, rangeTo: END, error: null });
    expect(run.finishedAt).not.toBeNull();
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id } })).toBe(days * 2);
  }, 120_000);

  it("une fois le backfill réussi, l'import suivant (jour suivant) est un DAILY", async () => {
    const site = await makeSite();
    await importer(fakeGoogle(), { chunkDays: 200 }).runGscImports();
    const next = fakeGoogle();
    await importer(next, { now: () => new Date("2026-10-21T12:00:00Z") }).runGscImports();
    const runs = await runsOf(site.id);
    expect(runs.map((r) => r.kind)).toEqual(["BACKFILL", "DAILY"]);
    expect(next.calls.every((c) => c.start === "2026-10-16" && c.end === "2026-10-19")).toBe(true);
  }, 120_000);

  it("après un échec au milieu, la reprise repart après la dernière date importée au lieu de tout refaire", async () => {
    const site = await makeSite();
    // 3e tranche (à partir de 200 jours) : Google échoue toujours → 3 tentatives puis FAILED.
    const cut = shiftDays(BACKFILL_START, 200);
    const broken = fakeGoogle({ fail: (c) => c.start >= cut });
    const first = await importer(broken, { chunkDays: 100 }).runGscImports();
    expect(first).toMatchObject({ sites: 1, failures: 1 });

    const [failed] = await runsOf(site.id);
    expect(failed).toMatchObject({ kind: "BACKFILL", status: "FAILED", attempts: 3, rangeFrom: shiftDays(BACKFILL_START, 200), rangeTo: shiftDays(BACKFILL_START, 199) });
    expect(failed.rowCount).toBe(200 * 2);
    expect(failed.error).toBe("Google a répondu une erreur.");
    expect(JSON.stringify(failed)).not.toContain(SECRET);

    const lastDay = await db.prisma.gscDay.findFirst({ where: { siteId: site.id, device: "ALL" }, orderBy: { date: "desc" } });
    expect(lastDay!.date).toBe(shiftDays(BACKFILL_START, 199));

    // Pas de martelage : même heure → rien ; 7 h plus tard → reprise, sans toucher aux jours déjà importés.
    const silent = fakeGoogle();
    expect(await importer(silent, { chunkDays: 100 }).runGscImports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(silent.calls).toHaveLength(0);

    const healthy = fakeGoogle();
    const later = await importer(healthy, { chunkDays: 100, now: () => new Date(NOW.getTime() + 7 * 3_600_000) }).runGscImports();
    const remaining = eachDay({ from: cut, to: END }).length;
    expect(later).toEqual({ sites: 1, rows: remaining * 2, failures: 0 });
    expect(healthy.calls[0].start).toBe(cut);
    expect(healthy.calls.every((c) => c.start >= cut)).toBe(true);

    const runs = await runsOf(site.id);
    expect(runs.map((r) => r.status)).toEqual(["FAILED", "SUCCESS"]);
    expect(runs[1]).toMatchObject({ kind: "BACKFILL", rangeFrom: cut, rangeTo: END });
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id } })).toBe(eachDay({ from: BACKFILL_START, to: END }).length * 2);
  }, 120_000);
});

// ── DAILY, idempotence, totaux ───────────────────────────────

describe("import quotidien", () => {
  it("réimporte les 4 derniers jours disponibles, avec les totaux exacts (ALL + appareils) qui incluent les anonymisées", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    const google = fakeGoogle();
    const summary = await importer(google).runGscImports();
    expect(summary).toEqual({ sites: 1, rows: 8, failures: 0 });

    const rowCalls = google.calls.filter((c) => c.dims === "date,query,page,country,device");
    expect(rowCalls).toHaveLength(1);
    expect([rowCalls[0].start, rowCalls[0].end]).toEqual(["2026-10-15", "2026-10-18"]);

    const rows = await db.prisma.gscRow.findMany({ where: { siteId: site.id }, orderBy: [{ date: "asc" }, { query: "asc" }] });
    expect(rows).toHaveLength(8);
    expect(rows[0]).toMatchObject({ date: "2026-10-15", query: "requête 0", page: "https://exemple.com/p0", country: "civ", device: "DESKTOP", clicks: 2, impressions: 20 });
    expect(rows[1]).toMatchObject({ country: "fra", device: "MOBILE" });

    const sumClicks = rows.filter((r) => r.date === "2026-10-18").reduce((s, r) => s + r.clicks, 0);
    const day = await db.prisma.gscDay.findMany({ where: { siteId: site.id, date: "2026-10-18" } });
    expect(day.map((d) => d.device).sort()).toEqual(["ALL", "DESKTOP", "MOBILE", "TABLET"]);
    expect(day.find((d) => d.device === "ALL")!.clicks).toBe(sumClicks + 5); // supérieur à la somme des lignes
    expect(day.find((d) => d.device === "DESKTOP")!.clicks).toBe(7);
    expect(await db.prisma.gscDay.count({ where: { siteId: site.id, device: "ALL" } })).toBe(4);

    const daily = (await runsOf(site.id)).find((r) => r.kind === "DAILY");
    expect(daily).toMatchObject({ status: "SUCCESS", rowCount: 8, rangeFrom: "2026-10-15", rangeTo: "2026-10-18" });
  });

  it("remplace complètement les totaux du jour : un appareil disparu d'un jour réimporté est supprimé, ALL est à jour", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    await importer(fakeGoogle()).runGscImports();
    const before = await db.prisma.gscDay.findMany({ where: { siteId: site.id, date: "2026-10-18" } });
    expect(before.map((d) => d.device).sort()).toEqual(["ALL", "DESKTOP", "MOBILE", "TABLET"]);

    // Relance manuelle : Google ne renvoie plus que DESKTOP et révise les chiffres.
    const google = fakeGoogle({ devices: ["DESKTOP"], bump: () => 10 });
    const second = importer(google);
    const result = await second.requestGscSync(site.id);
    expect(result.started).toBe(true);
    await second.whenIdle();

    const after = await db.prisma.gscDay.findMany({ where: { siteId: site.id, date: "2026-10-18" } });
    expect(after.map((d) => d.device).sort()).toEqual(["ALL", "DESKTOP"]);
    const rows = await db.prisma.gscRow.findMany({ where: { siteId: site.id, date: "2026-10-18" } });
    expect(after.find((d) => d.device === "ALL")!.clicks).toBe(rows.reduce((s, r) => s + r.clicks, 0) + 5);
    expect(await db.prisma.gscDay.count({ where: { siteId: site.id, device: "ALL" } })).toBe(4);
  });

  it("pagine par pages pleines : startRow avance de la taille de page tant qu'une page est pleine", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    const google = fakeGoogle({ perDay: 3 }); // 12 lignes sur 4 jours
    const summary = await importer(google, { pageSize: 5 }).runGscImports();
    expect(summary.rows).toBe(12);
    const rowCalls = google.calls.filter((c) => c.dims === "date,query,page,country,device");
    expect(rowCalls.map((c) => c.startRow)).toEqual([0, 5, 10]);
    expect(rowCalls.every((c) => c.rowLimit === 5)).toBe(true);
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id } })).toBe(12);
  });

  it("par défaut la page est de 25 000 lignes (maximum de l'API)", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    const google = fakeGoogle();
    await importer(google).runGscImports();
    expect(google.calls.length).toBeGreaterThan(0);
    expect(google.calls.every((c) => c.rowLimit === 25_000 && c.startRow === 0)).toBe(true);
  });

  it("idempotent : deux imports donnent les mêmes lignes, un jour révisé est remplacé, un jour vide ne supprime rien", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    await importer(fakeGoogle()).runGscImports();
    const snapshot = async () => (await db.prisma.gscRow.findMany({ where: { siteId: site.id }, omit: { id: true } })).map((r) => JSON.stringify(r)).sort();
    const before = await snapshot();

    // Même jour, relance manuelle (hors règle « une réussite par jour ») : aucun doublon, mêmes lignes.
    const again = importer(fakeGoogle());
    expect(await again.requestGscSync(site.id)).toMatchObject({ started: true, reason: null });
    await again.whenIdle();
    expect(await snapshot()).toEqual(before);
    expect(await db.prisma.gscDay.count({ where: { siteId: site.id } })).toBe(16);

    // Lendemain : le 17 oct. est révisé, le 19 oct. n'est pas encore publié (et garde sa ligne antérieure).
    await db.prisma.gscRow.create({ data: { siteId: site.id, date: "2026-10-19", query: "ancienne", page: "https://exemple.com/", country: "civ", device: "DESKTOP", clicks: 1, impressions: 1, ctr: 1, position: 1 } });
    await db.prisma.gscRow.create({ data: { siteId: site.id, date: "2026-10-17", query: "disparue chez Google", page: "https://exemple.com/", country: "civ", device: "DESKTOP", clicks: 1, impressions: 1, ctr: 1, position: 1 } });
    const next = fakeGoogle({ bump: (d) => (d === "2026-10-17" ? 10 : 0), availableUntil: END });
    const tomorrow = importer(next, { now: () => new Date("2026-10-21T12:00:00Z") });
    expect(await tomorrow.runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    expect(next.calls[0]).toMatchObject({ start: "2026-10-16", end: "2026-10-19" });

    const revised = await db.prisma.gscRow.findMany({ where: { siteId: site.id, date: "2026-10-17" }, orderBy: { query: "asc" } });
    expect(revised.map((r) => [r.query, r.clicks])).toEqual([["requête 0", 12], ["requête 1", 12]]); // « disparue chez Google » supprimée
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id, date: "2026-10-19" } })).toBe(1); // jour vide : rien supprimé
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id, date: "2026-10-18" } })).toBe(2);
  });

  it("une seule collecte réussie par jour : le 2e tick du jour n'appelle pas Google", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    await importer(fakeGoogle()).runGscImports();
    const second = fakeGoogle();
    expect(await importer(second, { now: () => new Date("2026-10-20T20:00:00Z") }).runGscImports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(second.calls).toHaveLength(0);
    expect((await runsOf(site.id)).filter((r) => r.kind === "DAILY")).toHaveLength(1);
  });
});

// ── Tentatives ───────────────────────────────────────────────

describe("tentatives et échecs", () => {
  it("2e tentative réussie : RETRYING visible pendant l'attente (tentative 2), puis SUCCESS", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    let failed = false;
    const google = fakeGoogle({
      fail: () => {
        if (failed) return false;
        failed = true;
        return true;
      },
    });
    const seen: { status: string; attempts: number }[] = [];
    const run = importer(google, {
      backoffMs: [30_000, 120_000],
      sleep: async (ms) => {
        if (ms < 1000) return;
        const daily = (await runsOf(site.id)).find((r) => r.kind === "DAILY")!;
        seen.push({ status: daily.status, attempts: daily.attempts });
      },
    });
    const summary = await run.runGscImports();
    expect(seen).toEqual([{ status: "RETRYING", attempts: 2 }]);
    expect(summary).toEqual({ sites: 1, rows: 8, failures: 0 });
    const daily = (await runsOf(site.id)).find((r) => r.kind === "DAILY")!;
    expect(daily).toMatchObject({ status: "SUCCESS", attempts: 2, error: null, rowCount: 8 });
  });

  it("l'attente par défaut est de 30 s puis 2 min", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    const google = fakeGoogle({ fail: () => true });
    const sleeps: number[] = [];
    const run = imp.createGscImporter({ client: google.client, now: () => NOW, throttleMs: 0, log: quiet, sleep: async (ms) => void sleeps.push(ms) });
    await run.runGscImports();
    expect(sleeps).toEqual([30_000, 120_000]);
  });

  it("3 échecs : FAILED, compté dans failures, message lisible sans secret ni réponse brute", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id);
    const google = fakeGoogle({ fail: () => true });
    const summary = await importer(google).runGscImports();
    expect(summary).toEqual({ sites: 1, rows: 0, failures: 1 });
    expect(google.calls).toHaveLength(3); // une lecture par tentative
    const daily = (await runsOf(site.id)).find((r) => r.kind === "DAILY")!;
    expect(daily).toMatchObject({ status: "FAILED", attempts: 3, error: "Google a répondu une erreur.", rowCount: 0 });
    expect(daily.finishedAt).not.toBeNull();
    expect(JSON.stringify(daily)).not.toContain(SECRET);
  });

  it("un site en échec n'arrête pas les suivants", async () => {
    const bad = await makeSite({ gscProperty: "sc-domain:mauvais.com" });
    const good = await makeSite();
    await markSuccessfulBackfill(bad.id);
    await markSuccessfulBackfill(good.id);
    const ok = fakeGoogle();
    const client = {
      serviceAccount: ok.client.serviceAccount,
      request: (async (method: "GET" | "POST", url: string, body?: unknown) => {
        if (url.includes(encodeURIComponent("sc-domain:mauvais.com"))) throw new Error(SECRET);
        return ok.client.request(method, url, body);
      }) as typeof ok.client.request,
    };
    const summary = await importer(null, { client }).runGscImports();
    expect(summary).toEqual({ sites: 2, rows: 8, failures: 1 });
    expect((await runsOf(good.id)).at(-1)!.status).toBe("SUCCESS");
    const failedRun = (await runsOf(bad.id)).at(-1)!;
    expect(failedRun.status).toBe("FAILED");
    expect(failedRun.error).not.toContain(SECRET);
  });
});

// ── Sites concernés et collectes en cours ────────────────────

describe("sites concernés", () => {
  it("ignore un site archivé et un site sans propriété Search Console", async () => {
    await makeSite({ archivedAt: new Date() });
    await makeSite({ gscProperty: null });
    await makeSite({ gscProperty: "  " });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(google.calls).toHaveLength(0);
    expect(await db.prisma.seoSyncRun.count()).toBe(0);
  });

  it("sans GSC_CREDENTIALS (client absent) : rien n'est écrit", async () => {
    await makeSite();
    expect(await importer(null).runGscImports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(await db.prisma.seoSyncRun.count()).toBe(0);
  });

  it("respecte une collecte en cours depuis moins de 30 min, abandonne puis reprend celle qui est plus ancienne", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
    const stuck = await db.prisma.seoSyncRun.create({ data: { siteId: site.id, source: "GSC", kind: "DAILY", status: "RUNNING", startedAt: new Date(NOW.getTime() - 10 * 60_000) } });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(google.calls).toHaveLength(0);

    await db.prisma.seoSyncRun.update({ where: { id: stuck.id }, data: { status: "RETRYING", startedAt: new Date(NOW.getTime() - 45 * 60_000) } });
    expect(await importer(google).runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    const old = await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: stuck.id } });
    expect(old.status).toBe("FAILED");
    expect(old.error).toMatch(/interrompue/);
    expect((await runsOf(site.id)).at(-1)!.status).toBe("SUCCESS");
  });

  it("après un FAILED d'il y a moins de 6 h, pas de relance ; au-delà, oui", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
    const failedAt = new Date(NOW.getTime() - 5 * 3_600_000);
    await db.prisma.seoSyncRun.create({ data: { siteId: site.id, source: "GSC", kind: "DAILY", status: "FAILED", attempts: 3, error: "x", startedAt: failedAt, finishedAt: failedAt } });
    const google = fakeGoogle();
    expect((await importer(google).runGscImports()).sites).toBe(0);
    expect((await importer(google, { now: () => new Date(NOW.getTime() + 2 * 3_600_000) }).runGscImports()).sites).toBe(1);
  });
});

// ── Relance manuelle ─────────────────────────────────────────

describe("requestGscSync", () => {
  it("refuse : site inconnu, archivé, sans propriété, Search Console non configuré, collecte déjà en cours", async () => {
    const google = fakeGoogle();
    const run = importer(google);
    expect(await run.requestGscSync("inconnu")).toEqual({ started: false, runId: null, reason: "not-found" });

    const archived = await makeSite({ archivedAt: new Date() });
    expect(await run.requestGscSync(archived.id)).toMatchObject({ started: false, reason: "archived" });

    const bare = await makeSite({ gscProperty: null });
    expect(await run.requestGscSync(bare.id)).toMatchObject({ started: false, reason: "no-property" });

    const site = await makeSite();
    expect(await importer(null).requestGscSync(site.id)).toMatchObject({ started: false, reason: "not-configured" });

    await db.prisma.seoSyncRun.create({ data: { siteId: site.id, source: "GSC", kind: "DAILY", status: "RETRYING", startedAt: new Date(NOW.getTime() - 5 * 60_000) } });
    expect(await run.requestGscSync(site.id)).toMatchObject({ started: false, reason: "already-running" });
    expect(google.calls).toHaveLength(0);
  });

  it("démarre : ligne RUNNING créée avant de répondre, import en tâche de fond, même après une réussite du jour", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-20T08:00:00Z")); // réussite du jour : le tick l'aurait sautée
    const google = fakeGoogle();
    const run = importer(google);
    const result = await run.requestGscSync(site.id);
    expect(result).toMatchObject({ started: true, reason: null });
    expect(result.runId).toBeTruthy();
    const created = await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: result.runId! } });
    expect(created).toMatchObject({ source: "GSC", kind: "DAILY", attempts: 1 });

    // Une 2e demande pendant l'import est refusée.
    expect(await run.requestGscSync(site.id)).toMatchObject({ started: false, reason: "already-running" });

    await run.whenIdle();
    const done = await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: result.runId! } });
    expect(done).toMatchObject({ status: "SUCCESS", rowCount: 8, rangeFrom: "2026-10-15", rangeTo: END });
  });
});

// ── Agrégats par dimension ───────────────────────────────────

type AggDim = "query" | "page" | "country";
interface AggLine {
  date: string;
  key: string;
  clicks: number;
  impressions: number;
  positionSum: number;
}
const byDateKey = (a: AggLine, b: AggLine) => `${a.date}|${a.key}`.localeCompare(`${b.date}|${b.key}`);

/** Agrégats attendus, calculés ici indépendamment du moteur (en JavaScript) depuis les lignes GscRow réellement écrites. */
async function expectedAggregates(siteId: string, dim: AggDim): Promise<AggLine[]> {
  const rows = await db.prisma.gscRow.findMany({ where: { siteId } });
  const map = new Map<string, AggLine>();
  for (const x of rows) {
    const k = `${x.date}|${x[dim]}`;
    const cur = map.get(k) ?? { date: x.date, key: x[dim], clicks: 0, impressions: 0, positionSum: 0 };
    cur.clicks += x.clicks;
    cur.impressions += x.impressions;
    cur.positionSum += x.position * x.impressions;
    map.set(k, cur);
  }
  return [...map.values()].sort(byDateKey);
}

async function storedAggregates(siteId: string, dim: AggDim): Promise<AggLine[]> {
  const where = { siteId };
  const list = dim === "query" ? await db.prisma.gscQueryDay.findMany({ where }) : dim === "page" ? await db.prisma.gscPageDay.findMany({ where }) : await db.prisma.gscCountryDay.findMany({ where });
  return list.map((x) => ({ date: x.date, key: (x as unknown as Record<AggDim, string>)[dim], clicks: x.clicks, impressions: x.impressions, positionSum: x.positionSum })).sort(byDateKey);
}

const storedAll = async (siteId: string) => ({ query: await storedAggregates(siteId, "query"), page: await storedAggregates(siteId, "page"), country: await storedAggregates(siteId, "country") });
const aggregateCount = async (siteId: string) => (await db.prisma.gscQueryDay.count({ where: { siteId } })) + (await db.prisma.gscPageDay.count({ where: { siteId } })) + (await db.prisma.gscCountryDay.count({ where: { siteId } }));
const clearAggregates = async (siteId?: string) => {
  const where = siteId ? { siteId } : {};
  await db.prisma.gscQueryDay.deleteMany({ where });
  await db.prisma.gscPageDay.deleteMany({ where });
  await db.prisma.gscCountryDay.deleteMany({ where });
};

async function expectAggregatesMatchRows(siteId: string) {
  for (const dim of ["query", "page", "country"] as const) {
    const exp = await expectedAggregates(siteId, dim);
    const got = await storedAggregates(siteId, dim);
    expect(got).toHaveLength(exp.length);
    got.forEach((g, i) => {
      expect(g).toMatchObject({ date: exp[i].date, key: exp[i].key, clicks: exp[i].clicks, impressions: exp[i].impressions });
      expect(g.positionSum).toBeCloseTo(exp[i].positionSum, 9);
    });
  }
}

/** Importe un site (DAILY, 4 jours) avec `perDay` lignes par jour. Un site déjà importé aujourd'hui est sauté par le tick. */
async function importedSite(perDay = 4) {
  const site = await makeSite();
  await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
  await importer(fakeGoogle({ perDay })).runGscImports();
  return site;
}

describe("agrégats écrits avec l'import", () => {
  it("égaux à un calcul indépendant (clics, impressions, positionSum) pour requêtes, pages et pays", async () => {
    const site = await importedSite(4);
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id } })).toBe(16);
    await expectAggregatesMatchRows(site.id);
    // 4 jours : 4 requêtes, 4 pages, mais seulement 2 pays par jour (les lignes d'un même pays sont additionnées).
    expect(await db.prisma.gscQueryDay.count({ where: { siteId: site.id } })).toBe(16);
    expect(await db.prisma.gscCountryDay.count({ where: { siteId: site.id } })).toBe(8);
    const civ = await db.prisma.gscCountryDay.findFirstOrThrow({ where: { siteId: site.id, country: "civ", date: END } });
    expect(civ).toMatchObject({ clicks: 4, impressions: 40 });
    expect(civ.positionSum).toBeCloseTo(5 * 20 + 7 * 20, 9);
  });

  it("rejouer les mêmes jours ne double rien : mêmes lignes, mêmes valeurs", async () => {
    const site = await importedSite(4);
    const before = await storedAll(site.id);
    const run = importer(fakeGoogle({ perDay: 4 }));
    await run.requestGscSync(site.id);
    await run.whenIdle();
    await run.requestGscSync(site.id);
    await run.whenIdle();
    expect(await storedAll(site.id)).toEqual(before);
    await expectAggregatesMatchRows(site.id);
  });

  it("un jour qui n'a plus de lignes voit ses agrégats vidés, sans toucher aux autres sites", async () => {
    const site = await importedSite(4);
    const other = await importedSite(2);
    const otherBefore = await storedAll(other.id);
    expect(await aggregateCount(site.id)).toBeGreaterThan(0);

    const run = importer(fakeGoogle({ perDay: 0 })); // Google ne détaille plus rien, mais renvoie encore les totaux du jour
    await run.requestGscSync(site.id);
    await run.whenIdle();
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id } })).toBe(0);
    expect(await aggregateCount(site.id)).toBe(0);
    expect(await storedAll(other.id)).toEqual(otherBefore);
  });

  it("la reconstruction depuis GscRow redonne exactement les lignes écrites par l'import", async () => {
    const site = await importedSite(4);
    const written = await storedAll(site.id);
    const { rebuildGscAggregates } = await import("@/lib/seo/gsc-aggregates");
    await rebuildGscAggregates(site.id);
    expect(await storedAll(site.id)).toEqual(written);
  });
});

describe("reconstruction automatique des agrégats", () => {
  it("runGscImports reconstruit avant de résoudre le client (même sans GSC_CREDENTIALS), une seule fois", async () => {
    const site = await importedSite(4);
    const written = await storedAll(site.id);
    await clearAggregates();

    expect(await importer(null).runGscImports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(await storedAll(site.id)).toEqual(written);

    // Une 2e passe ne reconstruit plus : une valeur modifiée à la main reste telle quelle.
    await db.prisma.gscQueryDay.updateMany({ where: { siteId: site.id }, data: { clicks: 999 } });
    await importer(null).runGscImports();
    expect((await storedAggregates(site.id, "query")).every((x) => x.clicks === 999)).toBe(true);
  });

  it("reconstruit même quand la lecture des clés Google échoue", async () => {
    const site = await importedSite(2);
    await clearAggregates();
    const previous = process.env.GSC_CREDENTIALS;
    process.env.GSC_CREDENTIALS = "{pas du json";
    try {
      await imp.createGscImporter({ sleep: async () => {}, now: () => NOW, log: quiet }).runGscImports();
    } finally {
      if (previous === undefined) delete process.env.GSC_CREDENTIALS;
      else process.env.GSC_CREDENTIALS = previous;
    }
    expect(await aggregateCount(site.id)).toBeGreaterThan(0);
    await expectAggregatesMatchRows(site.id);
  });

  it("requestGscSync reconstruit le site visé seulement, avant de résoudre le client", async () => {
    const target = await importedSite(2);
    const other = await importedSite(2);
    await clearAggregates();
    expect(await importer(null).requestGscSync(target.id)).toMatchObject({ started: false, reason: "not-configured" });
    expect(await aggregateCount(target.id)).toBeGreaterThan(0);
    await expectAggregatesMatchRows(target.id);
    expect(await aggregateCount(other.id)).toBe(0);
  });
});

// ── Battement de vie ─────────────────────────────────────────

describe("battement de vie des collectes", () => {
  it("heartbeatAt est posé à la création de la collecte", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
    const run = importer(fakeGoogle());
    const result = await run.requestGscSync(site.id);
    const created = await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: result.runId! } });
    expect(created.heartbeatAt).not.toBeNull();
    await run.whenIdle();
  });

  it("heartbeatAt avance à chaque jour écrit (horloge injectée)", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
    let tick = 0;
    const clock = () => new Date(NOW.getTime() + ++tick * 1000);
    const beats: number[] = [];
    const original = db.prisma.seoSyncRun.update.bind(db.prisma.seoSyncRun);
    const spy = vi.spyOn(db.prisma.seoSyncRun, "update").mockImplementation(((args: { data: Record<string, unknown> }) => {
      const keys = Object.keys(args.data);
      if (keys.length === 1 && keys[0] === "heartbeatAt") beats.push((args.data.heartbeatAt as Date).getTime());
      return original(args as never);
    }) as never);
    try {
      await importer(fakeGoogle(), { now: clock }).runGscImports();
    } finally {
      spy.mockRestore();
    }
    // Battements « purs » : début de tranche (1) + 4 jours de la plage DAILY écrits (4).
    expect(beats).toHaveLength(5);
    expect(beats).toEqual([...beats].sort((a, b) => a - b));
    expect(new Set(beats).size).toBe(5);
    const done = await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: site.id, kind: "DAILY" } });
    expect(done.heartbeatAt!.getTime()).toBeGreaterThan(beats[4]);
  });

  it("une collecte vivante grâce au battement (démarrée il y a 2 h) n'est pas abandonnée", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
    const live = await db.prisma.seoSyncRun.create({
      data: { siteId: site.id, source: "GSC", kind: "DAILY", status: "RUNNING", startedAt: new Date(NOW.getTime() - 120 * 60_000), heartbeatAt: new Date(NOW.getTime() - 5 * 60_000) },
    });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toEqual({ sites: 0, rows: 0, failures: 0 });
    expect(await importer(google).requestGscSync(site.id)).toMatchObject({ started: false, reason: "already-running" });
    expect(google.calls).toHaveLength(0);
    expect((await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("RUNNING");
  });

  it("une collecte sans battement dont startedAt a plus de 30 min est abandonnée (repli sur startedAt)", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
    const stuck = await db.prisma.seoSyncRun.create({ data: { siteId: site.id, source: "GSC", kind: "DAILY", status: "RUNNING", startedAt: new Date(NOW.getTime() - 31 * 60_000) } });
    expect(await importer(fakeGoogle()).runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    expect(await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: stuck.id } })).toMatchObject({ status: "FAILED", error: imp.INTERRUPTED_MESSAGE });
  });

  it("un battement ancien (40 min) l'emporte sur un démarrage récent : abandonnée", async () => {
    const site = await makeSite();
    await markSuccessfulBackfill(site.id, new Date("2026-10-09T12:00:00Z"));
    const stuck = await db.prisma.seoSyncRun.create({
      data: { siteId: site.id, source: "GSC", kind: "DAILY", status: "RETRYING", startedAt: new Date(NOW.getTime() - 5 * 60_000), heartbeatAt: new Date(NOW.getTime() - 40 * 60_000) },
    });
    expect(await importer(fakeGoogle()).runGscImports()).toMatchObject({ sites: 1 });
    expect((await db.prisma.seoSyncRun.findUniqueOrThrow({ where: { id: stuck.id } })).status).toBe("FAILED");
  });

  it("l'alias ACTIVE_RUN_MAX_AGE_MS reste exporté (30 min)", () => {
    expect(imp.ACTIVE_RUN_MAX_AGE_MS).toBe(30 * 60_000);
  });
});
