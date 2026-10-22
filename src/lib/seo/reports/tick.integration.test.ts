import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Tour des rapports contre une VRAIE base SQLite temporaire (migrations réelles) ; `processRun` est simulé. */

const processRun = vi.fn();
vi.mock("./produce", () => ({ processRun: (...args: unknown[]) => processRun(...args) }));

let dir: string;
let db: typeof import("@/lib/db");
let tick: typeof import("./tick");

// Mercredi 14 octobre 2026, 10 h locales : l'échéance quotidienne de 7 h est passée, la période « veille » est le 13 octobre.
const NOW = new Date(2026, 9, 14, 10, 0, 0);
const LONG_AGO = new Date(2026, 0, 1, 12, 0, 0);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-reptick-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  tick = await import("./tick");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  processRun.mockReset();
  processRun.mockResolvedValue("ready");
  await db.prisma.seoReportRun.deleteMany();
  await db.prisma.seoReport.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.account.deleteMany();
});

async function makeSite(id: string, archived = false) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, archivedAt: archived ? new Date() : null } });
}

interface ReportOpts {
  schedule?: string;
  autoSend?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  periodPreset?: string;
  recipients?: string[];
  sender?: boolean;
}

async function makeReport(id: string, siteId: string, o: ReportOpts = {}) {
  let senderAccountId: string | null = null;
  if (o.sender) {
    const acc = await db.prisma.account.create({ data: { label: "x", email: `${id}@exemple.test`, provider: "IMAP", settings: {}, credentialsEnc: "x" } });
    senderAccountId = acc.id;
  }
  await db.prisma.seoReport.create({
    data: {
      id,
      siteId,
      name: id,
      schedule: o.schedule ?? "daily",
      periodPreset: o.periodPreset ?? "last_day",
      autoSend: o.autoSend ?? true,
      recipients: JSON.stringify(o.recipients ?? []),
      senderAccountId,
      createdAt: o.createdAt ?? LONG_AGO,
      updatedAt: o.updatedAt ?? o.createdAt ?? LONG_AGO,
    },
  });
}

async function makeRun(id: string, reportId: string, siteId: string, o: { status?: string; createdAt?: Date; manual?: boolean } = {}) {
  await db.prisma.seoReportRun.create({
    data: {
      id,
      reportId,
      siteId,
      periodStart: "2026-09-01",
      periodEnd: "2026-09-30",
      status: o.status ?? "DRAFT",
      dedupKey: o.manual ? `report:${reportId}:2026-09-01:2026-09-30:manual:${id}` : `report:${reportId}:k:${id}`,
      createdAt: o.createdAt ?? NOW,
    },
  });
}

describe("tour des rapports : échéances", () => {
  it("une échéance due crée un rapport produit (veille) et le traite", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { autoSend: true });
    expect(await tick.seoReportsTick(NOW)).toBe(1);
    const runs = await db.prisma.seoReportRun.findMany();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ reportId: "r1", siteId: "s1", status: "DRAFT", periodStart: "2026-10-13", periodEnd: "2026-10-13", dedupKey: "report:r1:2026-10-13:2026-10-13" });
    expect(processRun).toHaveBeenCalledTimes(1);
    expect(processRun).toHaveBeenCalledWith(runs[0].id, { now: NOW, deliver: true });
  });

  it("transmet deliver=false quand l'envoi automatique est désactivé", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { autoSend: false });
    await tick.seoReportsTick(NOW);
    expect(processRun.mock.calls[0][1]).toMatchObject({ deliver: false });
  });

  it("est idempotent : un second passage ne crée aucun rapport de plus, même après un redémarrage simulé", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1");
    await tick.seoReportsTick(NOW);
    vi.resetModules();
    const again = await import("./tick");
    await again.seoReportsTick(new Date(NOW.getTime() + 5 * 60_000));
    expect(await db.prisma.seoReportRun.count()).toBe(1);
  });

  it("une échéance déjà produite n'est pas recréée", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1");
    await db.prisma.seoReportRun.create({
      data: { reportId: "r1", siteId: "s1", periodStart: "2026-10-13", periodEnd: "2026-10-13", status: "SENT", dedupKey: "report:r1:2026-10-13:2026-10-13" },
    });
    await expect(tick.seoReportsTick(NOW)).resolves.toBe(0);
    expect(await db.prisma.seoReportRun.count()).toBe(1);
  });

  it("ne produit jamais un rapport sans rythme", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { schedule: "none" });
    expect(await tick.seoReportsTick(NOW)).toBe(0);
    expect(await db.prisma.seoReportRun.count()).toBe(0);
    expect(processRun).not.toHaveBeenCalled();
  });

  it("passer de « aucune » à « mensuel » récemment ne produit pas tout de suite la dernière échéance", async () => {
    await makeSite("s1");
    // Échéance mensuelle du 2 octobre à 7 h passée ; le rythme a été changé le 10 octobre.
    await makeReport("r1", "s1", { schedule: "monthly", periodPreset: "last_month", createdAt: LONG_AGO, updatedAt: new Date(2026, 9, 10, 9, 0, 0) });
    expect(await tick.seoReportsTick(NOW)).toBe(0);
    expect(await db.prisma.seoReportRun.count()).toBe(0);
  });

  it("après un arrêt de plusieurs semaines, une seule période (la dernière) est produite", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { schedule: "weekly", periodPreset: "last_week" });
    await tick.seoReportsTick(NOW);
    const runs = await db.prisma.seoReportRun.findMany();
    expect(runs).toHaveLength(1);
    // Lundi 12 octobre 2026 : semaine écoulée du 5 au 11 octobre.
    expect(runs[0]).toMatchObject({ periodStart: "2026-10-05", periodEnd: "2026-10-11" });
  });

  it("ignore les rapports d'un site archivé", async () => {
    await makeSite("s1", true);
    await makeReport("r1", "s1");
    await makeRun("old", "r1", "s1");
    expect(await tick.seoReportsTick(NOW)).toBe(0);
    expect(await db.prisma.seoReportRun.count()).toBe(1);
    expect(processRun).not.toHaveBeenCalled();
  });
});

describe("tour des rapports : espacement des nouveaux essais", () => {
  const stamp = (d: Date) =>
    `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;

  it("un rapport en échec attend 5 minutes (1er échec) puis 30 minutes (2e échec) avant d'être repris", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { schedule: "none" });
    await makeRun("d1", "r1", "s1", { status: "DRAFT" });
    const failedAt = new Date(NOW.getTime() - 2 * 60_000);
    await db.prisma.seoReportRun.update({ where: { id: "d1" }, data: { error: `Essai 1 sur 3 (${stamp(failedAt)}) : panne` } });
    expect(await tick.seoReportsTick(NOW)).toBe(0); // 2 minutes seulement
    expect(processRun).not.toHaveBeenCalled();

    expect(await tick.seoReportsTick(new Date(NOW.getTime() + 4 * 60_000))).toBe(1); // 6 minutes
    expect(processRun).toHaveBeenCalledTimes(1);

    processRun.mockClear();
    await db.prisma.seoReportRun.update({ where: { id: "d1" }, data: { error: `Essai 2 sur 3 (${stamp(failedAt)}) : panne` } });
    expect(await tick.seoReportsTick(new Date(NOW.getTime() + 20 * 60_000))).toBe(0); // 22 minutes
    expect(await tick.seoReportsTick(new Date(NOW.getTime() + 29 * 60_000))).toBe(1); // 31 minutes
  });
});

describe("tour des rapports : reprise", () => {
  it("reprend un rapport produit en brouillon (avec une erreur d'essai) sans en créer un autre", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { schedule: "none" });
    await makeRun("d1", "r1", "s1", { status: "DRAFT" });
    await db.prisma.seoReportRun.update({ where: { id: "d1" }, data: { error: "Essai 1 sur 3 : panne" } });
    expect(await tick.seoReportsTick(NOW)).toBe(1);
    expect(processRun).toHaveBeenCalledWith("d1", { now: NOW, deliver: true });
    expect(await db.prisma.seoReportRun.count()).toBe(1);
  });

  it("reprend un rapport prêt dont l'envoi automatique n'a pas abouti, mais pas celui qui attend la personne", async () => {
    await makeSite("s1");
    await makeReport("auto", "s1", { schedule: "none", autoSend: true, sender: true, recipients: ["a@exemple.test"] });
    await makeReport("manuel", "s1", { schedule: "none", autoSend: false, sender: true, recipients: ["a@exemple.test"] });
    await makeReport("sansdest", "s1", { schedule: "none", autoSend: true, sender: true, recipients: [] });
    await makeRun("ra", "auto", "s1", { status: "READY" });
    await makeRun("rm", "manuel", "s1", { status: "READY" });
    await makeRun("rs", "sansdest", "s1", { status: "READY" });
    expect(await tick.seoReportsTick(NOW)).toBe(1);
    expect(processRun).toHaveBeenCalledTimes(1);
    expect(processRun.mock.calls[0][0]).toBe("ra");
  });

  it("ne touche jamais un rapport produit à la demande, ni un rapport envoyé ou en échec", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { schedule: "none" });
    await makeRun("man", "r1", "s1", { status: "DRAFT", manual: true, createdAt: new Date(2026, 0, 1) });
    await makeRun("sent", "r1", "s1", { status: "SENT" });
    await makeRun("fail", "r1", "s1", { status: "FAILED" });
    expect(await tick.seoReportsTick(NOW)).toBe(0);
    expect(processRun).not.toHaveBeenCalled();
    expect((await db.prisma.seoReportRun.findUnique({ where: { id: "man" } }))?.status).toBe("DRAFT");
  });

  it("abandonne après 3 jours les rapports encore en brouillon ou prêts à partir", async () => {
    await makeSite("s1");
    await makeReport("auto", "s1", { schedule: "none", sender: true, recipients: ["a@exemple.test"] });
    const old = new Date(NOW.getTime() - 3 * 24 * 3_600_000 - 60_000);
    await makeRun("old-draft", "auto", "s1", { status: "DRAFT", createdAt: old });
    await makeRun("old-ready", "auto", "s1", { status: "READY", createdAt: old });
    expect(await tick.seoReportsTick(NOW)).toBe(0);
    for (const id of ["old-draft", "old-ready"]) {
      const r = await db.prisma.seoReportRun.findUnique({ where: { id } });
      expect(r).toMatchObject({ status: "FAILED", error: "Échec : le rapport n'a pas pu être produit dans le délai." });
    }
    expect(processRun).not.toHaveBeenCalled();
  });

  it("n'abandonne pas un rapport prêt qui attend la personne, même ancien", async () => {
    await makeSite("s1");
    await makeReport("manuel", "s1", { schedule: "none", autoSend: false });
    await makeRun("rm", "manuel", "s1", { status: "READY", createdAt: new Date(2026, 0, 1) });
    await tick.seoReportsTick(NOW);
    expect((await db.prisma.seoReportRun.findUnique({ where: { id: "rm" } }))?.status).toBe("READY");
  });

  it("traite au plus 5 rapports par passage, les plus anciens d'abord", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { schedule: "none" });
    for (let i = 0; i < 7; i++) {
      await makeRun(`run${i}`, "r1", "s1", { createdAt: new Date(NOW.getTime() - (10 - i) * 3_600_000) });
    }
    expect(await tick.seoReportsTick(NOW)).toBe(5);
    expect(processRun.mock.calls.map((c) => c[0])).toEqual(["run0", "run1", "run2", "run3", "run4"]);
  });

  it("une erreur de processRun n'empêche pas les suivants et ne fait pas lever le tour", async () => {
    await makeSite("s1");
    await makeReport("r1", "s1", { schedule: "none" });
    for (let i = 0; i < 3; i++) {
      await makeRun(`run${i}`, "r1", "s1", { createdAt: new Date(NOW.getTime() - (10 - i) * 3_600_000) });
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    processRun.mockRejectedValueOnce(new Error("panne"));
    await expect(tick.seoReportsTick(NOW)).resolves.toBe(3);
    expect(processRun).toHaveBeenCalledTimes(3);
    spy.mockRestore();
  });

  it("sans argument, utilise l'heure courante et ne lève pas", async () => {
    await expect(tick.seoReportsTick()).resolves.toBeTypeOf("number");
  });
});
