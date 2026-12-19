import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createGscClient, type GscTransport } from "@/lib/gsc";
import { eachDay, shiftDays } from "@/lib/seo/period";
import { sitePatchSchema } from "@/lib/seo/sites-schemas";

/**
 * Site qui a changé de domaine, contre une VRAIE base SQLite temporaire (migrations réelles) et un faux Google à deux
 * propriétés : l'import lit la nouvelle et l'ancienne, ramène les pages de l'ancienne sous la nouvelle adresse et additionne ;
 * le script change la propriété sans rien effacer et réécrit les pages déjà importées.
 */

let dir: string;
let db: typeof import("@/lib/db");
let imp: typeof import("@/lib/seo/gsc-import");
let chg: typeof import("@/lib/seo/changement-propriete-gsc");
let agg: typeof import("@/lib/seo/gsc-aggregates");
let sites: typeof import("@/lib/seo/sites");
let purge: typeof import("@/lib/seo/purge");

// 20 oct. 2026, 12 h UTC : dernier jour disponible = 18 oct. ; la collecte quotidienne relit du 15 au 18.
const NOW = new Date("2026-10-20T12:00:00Z");
const END = "2026-10-18";
const WINDOW = ["2026-10-15", "2026-10-16", "2026-10-17", "2026-10-18"];
const NEW = "https://nouveau.exemple/";
const OLD = "https://ancien.exemple/";

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-gsc-former-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  imp = await import("@/lib/seo/gsc-import");
  chg = await import("@/lib/seo/changement-propriete-gsc");
  agg = await import("@/lib/seo/gsc-aggregates");
  sites = await import("@/lib/seo/sites");
  purge = await import("@/lib/seo/purge");
}, 60_000);

afterAll(async () => {
  await purge?.whenPurgesIdle();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  purge.setBackgroundPurgeEnabled(false);
  await purge.whenPurgesIdle();
  await db.prisma.site.deleteMany(); // cascade : lignes, totaux et journal
});

// ── Faux Google à deux propriétés ────────────────────────────

interface FakeOptions {
  /** Statut HTTP renvoyé pour l'ancienne propriété (403 : accès retiré ; 500 : panne). */
  oldStatus?: number;
  /** Idem pour la propriété en vigueur. */
  newStatus?: number;
}

function fakeGoogle(opts: FakeOptions = {}) {
  const calls: { property: string; dims: string; start: string; end: string }[] = [];
  const daysOf = (start: string, end: string) => (start > END ? [] : eachDay({ from: start, to: end <= END ? end : END }));
  /** Lignes détaillées d'un jour : la page « tarifs » existe dans les deux propriétés (même clé une fois ramenée), « blog » seulement dans l'ancienne. */
  const detail = (property: string, d: string) =>
    property === NEW
      ? [{ keys: [d, "logiciel", `${NEW}tarifs`, "civ", "MOBILE"], clicks: 1, impressions: 10, ctr: 0.1, position: 4 }]
      : [
          { keys: [d, "logiciel", `${OLD}tarifs`, "civ", "MOBILE"], clicks: 3, impressions: 30, ctr: 0.1, position: 8 },
          { keys: [d, "guide", `${OLD}blog/guide?page=2`, "fra", "DESKTOP"], clicks: 2, impressions: 20, ctr: 0.1, position: 6 },
        ];

  const transport: GscTransport = async (_method, url, body) => {
    const property = url.includes(encodeURIComponent(NEW)) ? NEW : url.includes(encodeURIComponent(OLD)) ? OLD : null;
    if (!property || !url.includes("/searchAnalytics/query")) throw new Error(`appel inattendu : ${url}`);
    const b = body as { startDate: string; endDate: string; dimensions: string[]; rowLimit: number; startRow: number };
    calls.push({ property, dims: b.dimensions.join(","), start: b.startDate, end: b.endDate });
    const status = property === OLD ? opts.oldStatus : opts.newStatus;
    if (status) throw Object.assign(new Error(`HTTP ${status}`), { response: { status } });
    const days = daysOf(b.startDate, b.endDate);
    let rows: unknown[] = [];
    if (b.dimensions.join(",") === "date,query,page,country,device") rows = days.flatMap((d) => detail(property, d));
    if (b.dimensions.join(",") === "date") rows = days.map((d) => (property === NEW ? { keys: [d], clicks: 2, impressions: 20, ctr: 0.1, position: 4 } : { keys: [d], clicks: 8, impressions: 80, ctr: 0.1, position: 9 }));
    if (b.dimensions.join(",") === "date,device")
      rows = days.flatMap((d) =>
        property === NEW ? [{ keys: [d, "MOBILE"], clicks: 2, impressions: 20, ctr: 0.1, position: 4 }] : [{ keys: [d, "MOBILE"], clicks: 5, impressions: 50, ctr: 0.1, position: 8 }, { keys: [d, "DESKTOP"], clicks: 3, impressions: 30, ctr: 0.1, position: 10 }],
      );
    return { rows: rows.slice(b.startRow, b.startRow + b.rowLimit) };
  };
  return { client: createGscClient({ clientEmail: "sa@projet.iam.gserviceaccount.com", privateKey: "k" }, transport), calls };
}

// ── Outils ───────────────────────────────────────────────────

const logs: string[] = [];
function importer(google: ReturnType<typeof fakeGoogle>) {
  logs.length = 0;
  return imp.createGscImporter({ client: google.client, sleep: async () => {}, now: () => NOW, backoffMs: [0, 0], throttleMs: 0, log: (m: string) => void logs.push(m) });
}

let seq = 0;
async function makeSite(over: { gscProperty?: string; gscFormerProperty?: string | null; gscCatchupFrom?: string | null; domain?: string } = {}) {
  const n = ++seq;
  const site = await db.prisma.site.create({
    data: {
      name: `Site ${n}`,
      domain: over.domain ?? "nouveau.exemple",
      scopeValue: over.domain ?? "nouveau.exemple",
      gscProperty: over.gscProperty ?? NEW,
      gscFormerProperty: over.gscFormerProperty ?? null,
      gscCatchupFrom: over.gscCatchupFrom ?? null,
    },
  });
  // Une reprise de 16 mois déjà réussie : les collectes suivantes sont quotidiennes.
  const done = new Date("2026-10-10T12:00:00Z");
  await db.prisma.seoSyncRun.create({ data: { siteId: site.id, source: "GSC", kind: "BACKFILL", status: "SUCCESS", startedAt: done, finishedAt: done } });
  return site;
}

const rowsOf = (siteId: string, date?: string) => db.prisma.gscRow.findMany({ where: { siteId, ...(date ? { date } : {}) }, orderBy: [{ date: "asc" }, { page: "asc" }, { query: "asc" }] });
const totalsOf = async (siteId: string, date: string) => new Map((await db.prisma.gscDay.findMany({ where: { siteId, date } })).map((t) => [t.device, t]));

/** Historique importé avant le changement : pages sous l'ancienne adresse, sur des jours hors de la fenêtre quotidienne. */
async function seedHistory(siteId: string) {
  const days = ["2026-08-01", "2026-08-02", "2026-09-30"];
  await db.prisma.gscRow.createMany({
    data: days.flatMap((date) => [
      { siteId, date, query: "logiciel", page: `${OLD}tarifs`, country: "civ", device: "MOBILE", clicks: 4, impressions: 40, ctr: 0.1, position: 7 },
      { siteId, date, query: "guide", page: `${OLD}blog/guide?page=2`, country: "fra", device: "DESKTOP", clicks: 1, impressions: 10, ctr: 0.1, position: 5 },
      // Hôte qui ne fait que commencer comme l'ancien : jamais touché.
      { siteId, date, query: "voisin", page: "https://ancien.exemple.autre/tarifs", country: "civ", device: "MOBILE", clicks: 1, impressions: 5, ctr: 0.2, position: 3 },
    ]),
  });
  // Totaux : le site était importé chaque jour jusqu'à la veille (aucun trou à rattraper dans les 30 derniers jours).
  const imported = [...days.slice(0, 2), ...eachDay({ from: "2026-09-10", to: "2026-10-17" })];
  await db.prisma.gscDay.createMany({ data: imported.map((date) => ({ siteId, date, device: "ALL", clicks: 9, impressions: 90, ctr: 0.1, position: 6 })) });
  await agg.rebuildGscAggregates(siteId);
  return days;
}

const realDeps = (lisibles: string[] | null = [OLD, NEW]): import("@/lib/seo/changement-propriete-gsc").ChangementProprieteDeps => ({
  db: db.prisma,
  proprietesLisibles: async () => lisibles,
  compterPages: (id, prefixe) => chg.compterPagesSousPrefixe(db.prisma, id, prefixe),
  compterPagesAgregees: (id, prefixe) => chg.compterPagesAgregeesSousPrefixe(db.prisma, id, prefixe),
  reecrirePages: (id, a, b) => chg.reecrirePagesSousPrefixe(db.prisma, id, a, b),
  reconstruireAgregats: async (id) => {
    await agg.rebuildGscAggregates(id);
  },
  maintenant: () => NOW,
});

// ── Import ───────────────────────────────────────────────────

describe("import d'un site qui lit aussi son ancienne propriété", () => {
  it("ramène les pages de l'ancienne sous la nouvelle adresse et additionne les lignes de même clé", async () => {
    const site = await makeSite({ gscFormerProperty: OLD });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toEqual({ sites: 1, rows: WINDOW.length * 2, failures: 0 });

    // Les deux propriétés sont lues sur la même plage, la nouvelle d'abord.
    expect([...new Set(google.calls.map((c) => c.property))]).toEqual([NEW, OLD]);
    expect(new Set(google.calls.map((c) => `${c.start}→${c.end}`))).toEqual(new Set(["2026-10-15→2026-10-18"]));

    const rows = await rowsOf(site.id, "2026-10-18");
    expect(rows.map((r) => r.page)).toEqual([`${NEW}blog/guide?page=2`, `${NEW}tarifs`]);
    // « tarifs » : 1 clic sur 10 affichages en position 4 (nouvelle) + 3 sur 30 en position 8 (ancienne).
    expect(rows[1]).toMatchObject({ query: "logiciel", clicks: 4, impressions: 40, position: 7, ctr: 0.1 });
    expect(rows[0]).toMatchObject({ query: "guide", clicks: 2, impressions: 20, position: 6 });
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id, page: { startsWith: OLD } } })).toBe(0);

    // Agrégats par page : une seule histoire par page, sous la nouvelle adresse.
    const pages = await db.prisma.gscPageDay.findMany({ where: { siteId: site.id, date: "2026-10-18" }, orderBy: { page: "asc" } });
    expect(pages.map((p) => [p.page, p.clicks, p.impressions])).toEqual([
      [`${NEW}blog/guide?page=2`, 2, 20],
      [`${NEW}tarifs`, 4, 40],
    ]);

    // Totaux du jour : somme des deux propriétés, appareil par appareil.
    const totals = await totalsOf(site.id, "2026-10-18");
    expect(totals.get("ALL")).toMatchObject({ clicks: 10, impressions: 100, position: 8 });
    expect(totals.get("MOBILE")).toMatchObject({ clicks: 7, impressions: 70 });
    expect(totals.get("DESKTOP")).toMatchObject({ clicks: 3, impressions: 30, position: 10 });

    const run = await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: site.id, kind: "DAILY" } });
    expect(run).toMatchObject({ status: "SUCCESS", error: null });
  });

  it("relancé, ne compte rien deux fois", async () => {
    const site = await makeSite({ gscFormerProperty: OLD });
    await importer(fakeGoogle()).requestGscSync(site.id);
    await vi.waitFor(async () => expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, kind: "DAILY", status: "SUCCESS" } })).toBe(1));
    const first = await rowsOf(site.id);
    const again = importer(fakeGoogle());
    expect((await again.requestGscSync(site.id)).started).toBe(true);
    await vi.waitFor(async () => expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, kind: "DAILY", status: "SUCCESS" } })).toBe(2));
    const second = await rowsOf(site.id);
    expect(second.map((r) => [r.date, r.page, r.clicks, r.impressions])).toEqual(first.map((r) => [r.date, r.page, r.clicks, r.impressions]));
    expect((await totalsOf(site.id, "2026-10-18")).get("ALL")).toMatchObject({ clicks: 10, impressions: 100 });
  });

  it("continue sans l'ancienne propriété quand Google en refuse l'accès", async () => {
    const site = await makeSite({ gscFormerProperty: OLD });
    expect(await importer(fakeGoogle({ oldStatus: 403 })).runGscImports()).toEqual({ sites: 1, rows: WINDOW.length, failures: 0 });
    const rows = await rowsOf(site.id, "2026-10-18");
    expect(rows.map((r) => [r.page, r.clicks])).toEqual([[`${NEW}tarifs`, 1]]);
    expect((await totalsOf(site.id, "2026-10-18")).get("ALL")).toMatchObject({ clicks: 2, impressions: 20 });
    expect(logs.join("\n")).toContain("ancienne propriété inaccessible");
    expect(await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: site.id, kind: "DAILY" } })).toMatchObject({ status: "SUCCESS" });
  });

  it("une panne passagère de l'ancienne propriété suit les reprises habituelles et n'écrit rien de partiel", async () => {
    const site = await makeSite({ gscFormerProperty: OLD });
    expect(await importer(fakeGoogle({ oldStatus: 500 })).runGscImports()).toEqual({ sites: 1, rows: 0, failures: 1 });
    expect(await rowsOf(site.id)).toEqual([]);
    expect(await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: site.id, kind: "DAILY" } })).toMatchObject({ status: "FAILED", attempts: 3 });
  });

  it("un refus sur la propriété en vigueur reste un échec, comme avant", async () => {
    const site = await makeSite({ gscFormerProperty: OLD });
    expect(await importer(fakeGoogle({ newStatus: 403 })).runGscImports()).toMatchObject({ sites: 1, failures: 1 });
    const run = await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: site.id, kind: "DAILY" } });
    expect(run.status).toBe("FAILED");
    expect(run.error).toContain("Google refuse l'accès à cette propriété");
  });

  it("ne lit qu'une propriété pour un site sans ancienne propriété, ou quand les deux portent le même hôte", async () => {
    const plain = await makeSite();
    const sameHost = await makeSite({ gscFormerProperty: "https://www.nouveau.exemple/" });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toEqual({ sites: 2, rows: WINDOW.length * 2, failures: 0 });
    expect(new Set(google.calls.map((c) => c.property))).toEqual(new Set([NEW]));
    for (const s of [plain, sameHost]) expect((await rowsOf(s.id, "2026-10-18")).map((r) => [r.page, r.clicks])).toEqual([[`${NEW}tarifs`, 1]]);
  });
});

// ── Relecture demandée ───────────────────────────────────────

describe("relecture demandée depuis un jour donné", () => {
  const rangesOf = (google: ReturnType<typeof fakeGoogle>) => [...new Set(google.calls.map((c) => `${c.property} ${c.start}→${c.end}`))];
  const catchupOf = async (siteId: string) => (await db.prisma.site.findUniqueOrThrow({ where: { id: siteId } })).gscCatchupFrom;

  it("la collecte quotidienne repart de ce jour dans les deux propriétés, puis la demande est effacée", async () => {
    const site = await makeSite({ gscFormerProperty: OLD, gscCatchupFrom: "2026-10-09" });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    expect(rangesOf(google)).toEqual([`${NEW} 2026-10-09→${END}`, `${OLD} 2026-10-09→${END}`]);
    expect(await catchupOf(site.id)).toBeNull();
    // Chaque jour relu porte les deux propriétés réunies.
    expect((await rowsOf(site.id, "2026-10-09")).map((r) => [r.page, r.clicks])).toEqual([
      [`${NEW}blog/guide?page=2`, 2],
      [`${NEW}tarifs`, 4],
    ]);
    expect(await db.prisma.seoSyncRun.findFirstOrThrow({ where: { siteId: site.id, kind: "DAILY" } })).toMatchObject({ status: "SUCCESS", rangeFrom: "2026-10-09", rangeTo: END });

    // La collecte suivante retrouve sa fenêtre habituelle.
    const next = fakeGoogle();
    expect((await importer(next).requestGscSync(site.id)).started).toBe(true);
    await vi.waitFor(async () => expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, kind: "DAILY", status: "SUCCESS" } })).toBe(2));
    expect(rangesOf(next)).toEqual([`${NEW} ${WINDOW[0]}→${END}`, `${OLD} ${WINDOW[0]}→${END}`]);
  });

  it("est bornée aux trente derniers jours disponibles", async () => {
    const site = await makeSite({ gscCatchupFrom: "2026-01-01" });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    expect(rangesOf(google)).toEqual([`${NEW} ${shiftDays(END, -30)}→${END}`]);
    expect(await catchupOf(site.id)).toBeNull();
  });

  it("un jour déjà dans la fenêtre habituelle, ou une valeur illisible, ne change pas la plage et s'efface", async () => {
    const recent = await makeSite({ gscCatchupFrom: "2026-10-17" });
    const broken = await makeSite({ gscCatchupFrom: "hier" });
    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toMatchObject({ sites: 2, failures: 0 });
    expect(rangesOf(google)).toEqual([`${NEW} ${WINDOW[0]}→${END}`]);
    expect(await catchupOf(recent.id)).toBeNull();
    expect(await catchupOf(broken.id)).toBeNull();
  });

  it("sans l'ancienne propriété, ne réécrit pas les jours déjà importés hors de la fenêtre quotidienne", async () => {
    const site = await makeSite({ gscFormerProperty: OLD, gscCatchupFrom: "2026-10-09" });
    // Déjà importés avec les deux propriétés : le 10 et le 16 octobre. Le 9 et le 11 n'ont jamais été importés.
    for (const date of ["2026-10-10", "2026-10-16"]) {
      await db.prisma.gscRow.create({ data: { siteId: site.id, date, query: "logiciel", page: `${NEW}tarifs`, country: "civ", device: "MOBILE", clicks: 4, impressions: 40, ctr: 0.1, position: 7 } });
      await db.prisma.gscDay.create({ data: { siteId: site.id, date, device: "ALL", clicks: 10, impressions: 100, ctr: 0.1, position: 8 } });
    }
    expect(await importer(fakeGoogle({ oldStatus: 403 })).runGscImports()).toMatchObject({ sites: 1, failures: 0 });

    const clicks = async (date: string) => [(await rowsOf(site.id, date)).map((r) => r.clicks), (await totalsOf(site.id, date)).get("ALL")?.clicks];
    expect(await clicks("2026-10-10")).toEqual([[4], 10]); // hors fenêtre, déjà importé : intact
    expect(await clicks("2026-10-09")).toEqual([[1], 2]); // jamais importé : écrit avec la propriété en vigueur
    expect(await clicks("2026-10-11")).toEqual([[1], 2]);
    expect(await clicks("2026-10-16")).toEqual([[1], 2]); // dans la fenêtre quotidienne : révisé comme d'habitude
    // Le 10 octobre n'a pas reçu les chiffres de la propriété en vigueur : la relecture reste due.
    expect(await catchupOf(site.id)).toBe("2026-10-09");
    expect(logs.join("\n")).toContain("gardée en attente");

    // L'ancienne propriété redevient lisible : la relecture est faite avec les deux propriétés, puis effacée.
    const back = fakeGoogle();
    expect((await importer(back).requestGscSync(site.id)).started).toBe(true);
    await vi.waitFor(async () => expect(await catchupOf(site.id)).toBeNull());
    await vi.waitFor(async () => expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, kind: "DAILY", status: "SUCCESS" } })).toBe(2));
    expect(rangesOf(back)).toEqual([`${NEW} 2026-10-09→${END}`, `${OLD} 2026-10-09→${END}`]);
    expect(await clicks("2026-10-10")).toEqual([[2, 4], 10]);
  });

  it("sans l'ancienne propriété, une relecture dont le jour n'est plus à portée est abandonnée", async () => {
    const site = await makeSite({ gscFormerProperty: OLD, gscCatchupFrom: "2026-08-01" });
    await db.prisma.gscDay.create({ data: { siteId: site.id, date: "2026-10-01", device: "ALL", clicks: 10, impressions: 100, ctr: 0.1, position: 8 } });
    expect(await importer(fakeGoogle({ oldStatus: 403 })).runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    expect(await catchupOf(site.id)).toBeNull();
  });

  it("reste en attente tant que la collecte échoue", async () => {
    const site = await makeSite({ gscFormerProperty: OLD, gscCatchupFrom: "2026-10-09" });
    expect(await importer(fakeGoogle({ oldStatus: 500 })).runGscImports()).toMatchObject({ sites: 1, failures: 1 });
    expect(await catchupOf(site.id)).toBe("2026-10-09");
  });
});

// ── Changement de propriété ──────────────────────────────────

describe("changement de propriété sans perte", () => {
  it("la simulation n'écrit rien", async () => {
    const site = await makeSite({ gscProperty: OLD });
    await seedHistory(site.id);
    const avant = await rowsOf(site.id);
    const bilan = await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: true });
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(false);
    expect(bilan.operations.find((o) => o.cible === "Lignes Search Console")?.lignes).toBe(6);
    expect(await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ gscProperty: OLD, gscFormerProperty: null });
    expect(await rowsOf(site.id)).toEqual(avant);
  });

  it("change la propriété, garde l'historique et le journal, et ramène les pages sous la nouvelle adresse", async () => {
    const site = await makeSite({ gscProperty: OLD });
    const days = await seedHistory(site.id);
    const avant = await rowsOf(site.id);
    const totauxAvant = await db.prisma.gscDay.findMany({ where: { siteId: site.id }, orderBy: { date: "asc" } });

    const bilan = await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false });
    expect(bilan.refus).toEqual([]);
    expect(bilan.ecrit).toBe(true);
    expect(bilan.operations.find((o) => o.cible === "Lignes Search Console")?.lignes).toBe(6);

    expect(await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ gscProperty: NEW, gscFormerProperty: OLD });
    // Aucune ligne perdue, aucun chiffre changé : seul le début de l'adresse a bougé.
    const apres = await rowsOf(site.id);
    expect(apres).toHaveLength(avant.length);
    const cle = (r: { date: string; query: string; clicks: number; impressions: number; position: number }) => [r.date, r.query, r.clicks, r.impressions, r.position].join("|");
    expect(apres.map(cle).sort()).toEqual(avant.map(cle).sort());
    expect([...new Set(apres.map((r) => r.page))].sort()).toEqual(["https://ancien.exemple.autre/tarifs", `${NEW}blog/guide?page=2`, `${NEW}tarifs`]);
    // Totaux par jour et journal des collectes intacts.
    expect(await db.prisma.gscDay.findMany({ where: { siteId: site.id }, orderBy: { date: "asc" } })).toEqual(totauxAvant);
    expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, kind: "BACKFILL", status: "SUCCESS" } })).toBe(1);
    expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, attempts: 0 } })).toBe(0); // aucune purge annoncée
    // Agrégats par page recalculés sous la nouvelle adresse.
    const pages = await db.prisma.gscPageDay.findMany({ where: { siteId: site.id, date: days[0] }, orderBy: { page: "asc" } });
    expect(pages.map((p) => [p.page, p.clicks])).toEqual([
      ["https://ancien.exemple.autre/tarifs", 1],
      [`${NEW}blog/guide?page=2`, 1],
      [`${NEW}tarifs`, 4],
    ]);

    // Relancé : rien à faire.
    const encore = await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false });
    expect(encore).toMatchObject({ refus: [], ecrit: false, operations: [] });
  });

  it("la collecte suivante reste quotidienne, lit les deux propriétés et prolonge l'histoire de chaque page", async () => {
    const site = await makeSite({ gscProperty: OLD });
    await seedHistory(site.id);
    await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false });

    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    expect(await db.prisma.seoSyncRun.count({ where: { siteId: site.id, kind: "BACKFILL" } })).toBe(1); // pas de nouvelle reprise de 16 mois
    expect(new Set(google.calls.map((c) => c.property))).toEqual(new Set([NEW, OLD]));

    // « tarifs » : la même page avant (août, septembre) et après (octobre) le changement.
    const tarifs = await db.prisma.gscPageDay.findMany({ where: { siteId: site.id, page: `${NEW}tarifs` }, orderBy: { date: "asc" } });
    expect(tarifs.map((p) => p.date)).toEqual(["2026-08-01", "2026-08-02", "2026-09-30", ...WINDOW]);
    expect(await db.prisma.gscPageDay.count({ where: { siteId: site.id, page: { startsWith: OLD } } })).toBe(0);
  });

  it("avec --depuis, la collecte suivante relit les deux propriétés depuis la mise en ligne du nouveau domaine", async () => {
    const site = await makeSite({ gscProperty: OLD });
    await seedHistory(site.id);
    const bilan = await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, depuis: "2026-10-05", seche: false });
    expect(bilan.refus).toEqual([]);
    expect(await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ gscProperty: NEW, gscFormerProperty: OLD, gscCatchupFrom: "2026-10-05" });

    const google = fakeGoogle();
    expect(await importer(google).runGscImports()).toMatchObject({ sites: 1, failures: 0 });
    expect([...new Set(google.calls.map((c) => `${c.property} ${c.start}`))]).toEqual([`${NEW} 2026-10-05`, `${OLD} 2026-10-05`]);
    expect((await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).gscCatchupFrom).toBeNull();
    expect(await db.prisma.gscPageDay.count({ where: { siteId: site.id, page: `${NEW}tarifs`, date: { gte: "2026-10-05", lte: END } } })).toBe(14);
    // L'historique plus ancien n'a pas bougé.
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id, date: { lt: "2026-10-05" } } })).toBe(9);
  });

  it("arrêté avant le recalcul des agrégats : relancé, il les remet sous la nouvelle adresse", async () => {
    const site = await makeSite({ gscProperty: OLD });
    const days = await seedHistory(site.id);
    // Le site a changé de propriété et toutes les pages sont réécrites, mais les agrégats n'ont pas été recalculés.
    await db.prisma.site.update({ where: { id: site.id }, data: { gscProperty: NEW, gscFormerProperty: OLD } });
    await chg.reecrirePagesSousPrefixe(db.prisma, site.id, OLD, NEW);
    expect(await db.prisma.gscPageDay.count({ where: { siteId: site.id, page: { startsWith: OLD } } })).toBe(6);

    const simulation = await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: true });
    expect(simulation.operations.map((o) => [o.cible, o.lignes])).toEqual([["Agrégats Search Console", 6]]);

    const bilan = await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false });
    expect(bilan).toMatchObject({ refus: [], ecrit: true });
    expect(await db.prisma.gscPageDay.count({ where: { siteId: site.id, page: { startsWith: OLD } } })).toBe(0);
    const pages = await db.prisma.gscPageDay.findMany({ where: { siteId: site.id, date: days[0] }, orderBy: { page: "asc" } });
    expect(pages.map((p) => [p.page, p.clicks])).toEqual([
      ["https://ancien.exemple.autre/tarifs", 1],
      [`${NEW}blog/guide?page=2`, 1],
      [`${NEW}tarifs`, 4],
    ]);
    expect(await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false })).toMatchObject({ refus: [], ecrit: false, operations: [] });
  });

  it("reprend une réécriture restée en chemin", async () => {
    const site = await makeSite({ gscProperty: OLD });
    await seedHistory(site.id);
    // Le site a déjà changé de propriété, un seul jour a été réécrit.
    await db.prisma.site.update({ where: { id: site.id }, data: { gscProperty: NEW, gscFormerProperty: OLD } });
    await db.prisma.$executeRaw`UPDATE "GscRow" SET "page" = ${NEW} || substr("page", ${OLD.length + 1}) WHERE "siteId" = ${site.id} AND "date" = '2026-08-01' AND "page" LIKE ${`${OLD}%`}`;

    const bilan = await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false });
    expect(bilan.refus).toEqual([]);
    expect(bilan.operations.find((o) => o.cible === "Lignes Search Console")?.lignes).toBe(4);
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id, page: { startsWith: OLD } } })).toBe(0);
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id } })).toBe(9);
  });

  it("ne touche pas aux lignes d'un autre site", async () => {
    const site = await makeSite({ gscProperty: OLD });
    const autre = await makeSite({ gscProperty: OLD, domain: "ancien.exemple" });
    await seedHistory(site.id);
    await seedHistory(autre.id);
    await chg.changerProprieteSearchConsole({ deps: realDeps(), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false });
    expect(await db.prisma.gscRow.count({ where: { siteId: autre.id, page: { startsWith: OLD } } })).toBe(6);
    expect(await db.prisma.site.findUniqueOrThrow({ where: { id: autre.id } })).toMatchObject({ gscProperty: OLD, gscFormerProperty: null });
  });

  it("refuse quand le compte de service ne lit pas la nouvelle propriété, sans rien écrire", async () => {
    const site = await makeSite({ gscProperty: OLD });
    await seedHistory(site.id);
    const bilan = await chg.changerProprieteSearchConsole({ deps: realDeps([OLD]), siteId: site.id, ancienne: OLD, nouvelle: NEW, seche: false });
    expect(bilan.refus.join(" ")).toContain("ne peut pas lire");
    expect(await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ gscProperty: OLD, gscFormerProperty: null });
    expect(await db.prisma.gscRow.count({ where: { siteId: site.id, page: { startsWith: OLD } } })).toBe(6);
  });
});

// ── Écran « Paramètres » ─────────────────────────────────────

describe("propriété changée par l'écran des paramètres", () => {
  it("efface l'ancienne propriété lue en complément et la relecture demandée : les données repartent de zéro", async () => {
    const site = await makeSite({ gscFormerProperty: OLD, gscCatchupFrom: "2026-10-09" });
    const up = await sites.updateSite(site.id, sitePatchSchema.parse({ gscProperty: "sc-domain:nouveau.exemple" }));
    expect(up.gscProperty).toBe("sc-domain:nouveau.exemple");
    expect(await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ gscProperty: "sc-domain:nouveau.exemple", gscFormerProperty: null, gscCatchupFrom: null });
  });

  it("les garde quand autre chose que la propriété change", async () => {
    const site = await makeSite({ gscFormerProperty: OLD, gscCatchupFrom: "2026-10-09" });
    await sites.updateSite(site.id, sitePatchSchema.parse({ name: "Nouveau nom" }));
    expect(await db.prisma.site.findUniqueOrThrow({ where: { id: site.id } })).toMatchObject({ name: "Nouveau nom", gscProperty: NEW, gscFormerProperty: OLD, gscCatchupFrom: "2026-10-09" });
  });
});
