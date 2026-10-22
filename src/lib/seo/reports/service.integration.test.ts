import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Service des rapports contre une VRAIE base SQLite temporaire (migrations réelles) et un dossier de PDF temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("./service");
let types: typeof import("./types");
let store: typeof import("./pdf/store");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-reports-svc-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.REPORTS_DIR = join(dir, "reports");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  svc = await import("./service");
  types = await import("./types");
  store = await import("./pdf/store");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const makeSite = (id: string) => db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });
const makeAccount = (id: string) =>
  db.prisma.account.create({ data: { id, label: id, email: `${id}@exemple.test`, provider: "IMAP", settings: {}, credentialsEnc: "x" } });
const create = (siteId: string, over: Record<string, unknown> = {}) =>
  svc.createReport(siteId, types.reportCreateSchema.parse({ name: "Rapport", ...over }));
let counter = 0;
const makeRun = (siteId: string, reportId: string, over: Record<string, unknown> = {}) =>
  db.prisma.seoReportRun.create({
    data: { siteId, reportId, periodStart: "2026-09-01", periodEnd: "2026-09-30", dedupKey: `k-${counter++}`, ...over },
  });

describe("création", () => {
  it("depuis chaque modèle : blocs, rythme et période du modèle", async () => {
    await makeSite("tpl");
    for (const id of types.READY_TEMPLATE_IDS) {
      const def = types.REPORT_TEMPLATES[id];
      const report = await create("tpl", { template: id, name: def.name });
      expect(report.blocks).toEqual(def.blocks);
      expect(report.schedule).toBe(def.schedule);
      expect(report.periodPreset).toBe(def.periodPreset);
      expect(report.template).toBe(id);
    }
  });

  it("« custom » : aucun bloc, pas de planification", async () => {
    await makeSite("cus");
    const report = await create("cus");
    expect(report.template).toBe("custom");
    expect(report.blocks).toEqual([]);
    expect(report.schedule).toBe("none");
    expect(report.recipients).toEqual([]);
    expect(report.senderAccountId).toBeNull();
    expect(JSON.stringify(report)).not.toContain("pdfPath");
  });

  it("enregistre blocs et destinataires en JSON et les relit", async () => {
    await makeSite("rec");
    const report = await create("rec", { recipients: ["A@Exemple.test", "a@exemple.test", "b@exemple.test"], template: "gsc" });
    expect(report.recipients).toEqual(["a@exemple.test", "b@exemple.test"]);
    const row = await db.prisma.seoReport.findUniqueOrThrow({ where: { id: report.id } });
    expect(typeof row.blocks).toBe("string");
    expect(JSON.parse(row.recipients)).toEqual(["a@exemple.test", "b@exemple.test"]);
    expect(await svc.getReport("rec", report.id)).toEqual(report);
  });

  it("limite de 20 rapports par site (409), mais un autre site reste libre", async () => {
    await makeSite("lim");
    await makeSite("lim2");
    for (let i = 0; i < types.MAX_REPORTS_PER_SITE; i++) await create("lim", { name: `R${i}` });
    await expect(create("lim")).rejects.toMatchObject({ status: 409, message: "Vous avez atteint la limite de 20 rapports par site." });
    await expect(create("lim2")).resolves.toBeDefined();
  });

  it("site inconnu : 404", async () => {
    await expect(create("nexiste-pas")).rejects.toMatchObject({ status: 404 });
  });

  it("compte expéditeur inconnu : 400 ; connu : accepté", async () => {
    await makeSite("snd");
    await expect(create("snd", { senderAccountId: "inconnu" })).rejects.toMatchObject({ status: 400, message: "Ce compte e-mail n'existe pas." });
    await makeAccount("acc-snd");
    const report = await create("snd", { senderAccountId: "acc-snd" });
    expect(report.senderAccountId).toBe("acc-snd");
  });
});

describe("mise à jour", () => {
  it("partielle : seuls les champs fournis changent ; le rythme seul ne touche pas à la période", async () => {
    await makeSite("upd");
    const report = await create("upd", { template: "monthly", periodPreset: "last_28_days" });
    const renamed = await svc.updateReport("upd", report.id, { name: "Nouveau nom" });
    expect(renamed.name).toBe("Nouveau nom");
    expect(renamed.blocks).toEqual(report.blocks);
    expect(renamed.schedule).toBe(report.schedule);

    const weekly = await svc.updateReport("upd", report.id, { schedule: "weekly" });
    expect(weekly.schedule).toBe("weekly");
    expect(weekly.periodPreset).toBe("last_28_days");

    const preset = await svc.updateReport("upd", report.id, { schedule: "daily", periodPreset: "last_day" });
    expect(preset.periodPreset).toBe("last_day");

    const cleared = await svc.updateReport("upd", report.id, { recipients: ["x@exemple.test"], autoSend: false, blocks: [] });
    expect(cleared.recipients).toEqual(["x@exemple.test"]);
    expect(cleared.autoSend).toBe(false);
    expect(cleared.blocks).toEqual([]);
  });

  it("compte expéditeur : inconnu refusé, retrait (null) accepté", async () => {
    await makeSite("upd2");
    await makeAccount("acc-upd2");
    const report = await create("upd2");
    await expect(svc.updateReport("upd2", report.id, { senderAccountId: "inconnu" })).rejects.toMatchObject({ status: 400 });
    expect((await svc.updateReport("upd2", report.id, { senderAccountId: "acc-upd2" })).senderAccountId).toBe("acc-upd2");
    expect((await svc.updateReport("upd2", report.id, { senderAccountId: null })).senderAccountId).toBeNull();
  });
});

describe("lecture, tri, derniers rapports produits", () => {
  it("listReports : plus récent d'abord, avec le dernier rapport produit", async () => {
    await makeSite("lst");
    const a = await create("lst", { name: "A" });
    await new Promise((r) => setTimeout(r, 15));
    const b = await create("lst", { name: "B" });
    await makeRun("lst", a.id, { createdAt: new Date("2026-10-01T10:00:00Z") });
    const lastA = await makeRun("lst", a.id, { createdAt: new Date("2026-10-02T10:00:00Z"), status: "READY", pdfPath: "secret/chemin.pdf" });
    const list = await svc.listReports("lst");
    expect(list.map((x) => x.report.name)).toEqual(["B", "A"]);
    expect(list[0].report.id).toBe(b.id);
    expect(list[0].lastRun).toBeNull();
    expect(list[1].lastRun?.id).toBe(lastA.id);
    expect(list[1].lastRun?.hasPdf).toBe(true);
    expect(JSON.stringify(list)).not.toContain("secret/chemin.pdf");
    expect(JSON.stringify(list)).not.toContain("pdfPath");
    expect(await svc.listReports("site-vide")).toEqual([]);
  });

  it("listRuns : plus récents d'abord, 50 par défaut, 200 au plus", async () => {
    await makeSite("runs");
    const report = await create("runs");
    const base = Date.parse("2026-01-01T00:00:00Z");
    await db.prisma.seoReportRun.createMany({
      data: Array.from({ length: 210 }, (_, i) => ({
        siteId: "runs",
        reportId: report.id,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        dedupKey: `runs-${i}`,
        createdAt: new Date(base + i * 60_000),
      })),
    });
    const def = await svc.listRuns("runs", report.id);
    expect(def).toHaveLength(50);
    expect(def[0].createdAt).toBe(new Date(base + 209 * 60_000).toISOString());
    expect(new Date(def[0].createdAt).getTime()).toBeGreaterThan(new Date(def[49].createdAt).getTime());
    expect(await svc.listRuns("runs", report.id, { limit: 5 })).toHaveLength(5);
    expect(await svc.listRuns("runs", report.id, { limit: 9999 })).toHaveLength(200);
    expect(await svc.listRuns("runs", report.id, { limit: 0 })).toHaveLength(1);
  });
});

describe("isolation entre sites", () => {
  it("un rapport ou un rapport produit d'un autre site est introuvable partout", async () => {
    await makeSite("own");
    await makeSite("oth");
    const report = await create("own");
    const run = await makeRun("own", report.id);
    // Rapport produit au mauvais siteId (la base ne le contraint pas).
    const foreign = await makeRun("oth", report.id);

    await expect(svc.getReport("oth", report.id)).rejects.toMatchObject({ status: 404, message: "Rapport introuvable." });
    await expect(svc.updateReport("oth", report.id, { name: "x" })).rejects.toMatchObject({ status: 404 });
    await expect(svc.deleteReport("oth", report.id)).rejects.toMatchObject({ status: 404 });
    await expect(svc.listRuns("oth", report.id)).rejects.toMatchObject({ status: 404 });
    await expect(svc.getRun("oth", report.id, run.id)).rejects.toMatchObject({ status: 404 });
    await expect(svc.findOwnedRun("oth", report.id, foreign.id)).rejects.toMatchObject({ status: 404 });
    await expect(svc.updateRunSummary("oth", report.id, run.id, "x")).rejects.toMatchObject({ status: 404 });
    expect((await svc.listReports("oth")).map((x) => x.report.id)).not.toContain(report.id);

    await expect(svc.getRun("own", report.id, foreign.id)).rejects.toMatchObject({ status: 404 });
    const other = await create("own", { name: "Autre" });
    await expect(svc.getRun("own", other.id, run.id)).rejects.toMatchObject({ status: 404 });
    expect((await svc.listRuns("own", report.id)).map((r) => r.id)).toEqual([run.id]);

    expect((await svc.getRun("own", report.id, run.id)).id).toBe(run.id);
    expect((await svc.findOwnedRun("own", report.id, run.id)).id).toBe(run.id);
    expect((await svc.getReport("own", report.id)).name).toBe("Rapport");
  });
});

describe("suppression", () => {
  it("efface les fichiers PDF (erreurs ignorées) puis la ligne et ses rapports produits", async () => {
    await makeSite("del");
    const report = await create("del");
    const r1 = await makeRun("del", report.id);
    const r2 = await makeRun("del", report.id);
    await makeRun("del", report.id); // sans PDF
    const r4 = await makeRun("del", report.id);
    const w1 = await store.writeReportPdf("del", r1.id, Buffer.from("%PDF-1"));
    const w2 = await store.writeReportPdf("del", r2.id, Buffer.from("%PDF-2"));
    await db.prisma.seoReportRun.update({ where: { id: r1.id }, data: { pdfPath: w1.path } });
    await db.prisma.seoReportRun.update({ where: { id: r2.id }, data: { pdfPath: w2.path } });
    // Chemin hors du dossier de base : la suppression d'un fichier lève, le rapport doit quand même partir.
    await db.prisma.seoReportRun.update({ where: { id: r4.id }, data: { pdfPath: join(dir, "hors-dossier.pdf") } });
    expect(existsSync(w1.path)).toBe(true);

    await svc.deleteReport("del", report.id);
    expect(existsSync(w1.path)).toBe(false);
    expect(existsSync(w2.path)).toBe(false);
    expect(await db.prisma.seoReport.findUnique({ where: { id: report.id } })).toBeNull();
    expect(await db.prisma.seoReportRun.count({ where: { reportId: report.id } })).toBe(0);
    await expect(svc.getReport("del", report.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("résumé", () => {
  it("modifiable avant l'envoi, refusé une fois SENT", async () => {
    await makeSite("sum");
    const report = await create("sum");
    const run = await makeRun("sum", report.id, { status: "READY", pdfPath: "x.pdf" });
    const before = Date.now();
    const updated = await svc.updateRunSummary("sum", report.id, run.id, "Nouveau résumé");
    expect(updated.summary).toBe("Nouveau résumé");
    expect(updated.summaryEditedAt).not.toBeNull();
    expect(new Date(updated.summaryEditedAt as string).getTime()).toBeGreaterThanOrEqual(before - 1000);

    const sent = await makeRun("sum", report.id, { status: "SENT", summary: "Ancien", sentAt: new Date() });
    await expect(svc.updateRunSummary("sum", report.id, sent.id, "Autre")).rejects.toMatchObject({
      status: 409,
      message: "Ce rapport a déjà été envoyé : son résumé n'est plus modifiable.",
    });
    expect((await svc.getRun("sum", report.id, sent.id)).summary).toBe("Ancien");
  });

  it("les DTO ne contiennent jamais le chemin du PDF", async () => {
    await makeSite("dto");
    const report = await create("dto");
    const run = await makeRun("dto", report.id, { pdfPath: "/chemin/secret.pdf", pdfBytes: 12 });
    const dto = await svc.getRun("dto", report.id, run.id);
    expect(dto.hasPdf).toBe(true);
    expect(dto.pdfBytes).toBe(12);
    expect(JSON.stringify(dto)).not.toContain("secret.pdf");
    expect(Object.keys(dto)).not.toContain("pdfPath");
  });
});
