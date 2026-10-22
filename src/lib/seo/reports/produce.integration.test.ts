import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";

/**
 * Production, traitement et envoi des rapports contre une VRAIE base SQLite temporaire (migrations réelles).
 * Chromium, l'envoi d'e-mail et l'IA sont simulés ; les PDF vont dans un dossier temporaire.
 */
vi.mock("./pdf/launcher", async (importOriginal) => ({ ...(await importOriginal<typeof import("./pdf/launcher")>()), renderPdf: vi.fn() }));
vi.mock("@/lib/email/send", () => ({ sendFromAccount: vi.fn() }));
vi.mock("./summary", async (importOriginal) => ({ ...(await importOriginal<typeof import("./summary")>()), generateReportSummary: vi.fn() }));

let dir: string;
let db: typeof import("@/lib/db");
let produce: typeof import("./produce");
let launcher: typeof import("./pdf/launcher");
let summaryMod: typeof import("./summary");
let sendMod: typeof import("@/lib/email/send");
let brandingMod: typeof import("./branding");

const renderPdf = () => vi.mocked(launcher.renderPdf);
const generateSummary = () => vi.mocked(summaryMod.generateReportSummary);
const send = () => vi.mocked(sendMod.sendFromAccount);

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const BLOCKS = JSON.stringify([
  { id: "b1", type: "heading", text: "Titre de test", level: 1 },
  { id: "b2", type: "text", text: "Du texte libre." },
]);
const NOW = new Date(2026, 9, 15, 10, 0, 0);
const STAMP = String.raw`\(\d{2}/\d{2}/\d{4} \d{2}:\d{2} UTC\)`;
const RETRY_1_SEND = new RegExp(String.raw`^Essai 1 sur 3 ${STAMP} : Envoi impossible : serveur injoignable\.$`);
const RETRY_2_SEND = new RegExp(String.raw`^Essai 2 sur 3 ${STAMP} : Envoi impossible : serveur injoignable\.$`);
const RETRY_1_PDF = new RegExp(String.raw`^Essai 1 sur 3 ${STAMP} : Le PDF n'a pas pu être produit\.$`);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-produce-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.REPORTS_DIR = join(dir, "reports");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  launcher = await import("./pdf/launcher");
  summaryMod = await import("./summary");
  sendMod = await import("@/lib/email/send");
  brandingMod = await import("./branding");
  produce = await import("./produce");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  renderPdf().mockReset().mockResolvedValue(Buffer.from("%PDF-1.4 faux"));
  generateSummary().mockReset().mockResolvedValue({ summary: "L1\nL2\nL3\nL4\nL5", note: null });
  send().mockReset().mockResolvedValue({ ok: true, simulated: false, savedToSent: false });
  await db.prisma.seoReportRun.deleteMany();
  await db.prisma.seoReport.deleteMany();
});

let seq = 0;
async function makeSite(name = "Site Test") {
  const id = `site${++seq}`;
  await db.prisma.site.create({ data: { id, name, domain: `${id}.com`, scopeValue: `${id}.com` } });
  return id;
}
async function makeAccount() {
  const id = `acc${++seq}`;
  await db.prisma.account.create({ data: { id, label: id, email: `${id}@exemple.test`, provider: "IMAP", settings: {}, credentialsEnc: "x" } });
  return id;
}
async function makeReport(siteId: string, extra: { senderAccountId?: string | null; recipients?: string[]; autoSend?: boolean; name?: string } = {}) {
  return db.prisma.seoReport.create({
    data: {
      siteId,
      name: extra.name ?? "Bilan mensuel",
      blocks: BLOCKS,
      recipients: JSON.stringify(extra.recipients ?? []),
      senderAccountId: extra.senderAccountId ?? null,
      autoSend: extra.autoSend ?? true,
    },
  });
}
async function makeRun(report: { id: string; siteId: string }, data: Record<string, unknown> = {}) {
  return db.prisma.seoReportRun.create({
    data: { reportId: report.id, siteId: report.siteId, periodStart: "2026-09-01", periodEnd: "2026-09-30", dedupKey: `k${++seq}`, ...data },
  });
}
const reload = (id: string) => db.prisma.seoReportRun.findUniqueOrThrow({ where: { id } });

describe("produceReportRun", () => {
  it("crée le rapport READY, écrit le PDF et enregistre le chemin et le résumé", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    const dto = await produce.produceReportRun(siteId, report.id, { now: NOW });
    expect(dto.status).toBe("READY");
    expect(dto.hasPdf).toBe(true);
    expect(dto.summary).toBe("L1\nL2\nL3\nL4\nL5");
    expect(dto.periodStart).toBe("2026-09-01");
    expect(dto.periodEnd).toBe("2026-09-30");
    expect(JSON.stringify(dto)).not.toContain("pdfPath");
    const row = await reload(dto.id);
    expect(row.pdfPath).toBeTruthy();
    expect(existsSync(row.pdfPath!)).toBe(true);
    expect(row.pdfBytes).toBe(Buffer.from("%PDF-1.4 faux").length);
    expect(row.dedupKey).toContain(":manual:");
    expect(send()).not.toHaveBeenCalled();
  });

  it("période fournie : utilisée telle quelle ; deux productions de la même période coexistent", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    const period = { start: "2026-08-01", end: "2026-08-31" };
    const a = await produce.produceReportRun(siteId, report.id, { period, now: NOW });
    const b = await produce.produceReportRun(siteId, report.id, { period, now: NOW });
    expect(a.id).not.toBe(b.id);
    expect(a.periodStart).toBe("2026-08-01");
  });

  it("sans Chromium : 503 avec le message, aucun rapport laissé", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    renderPdf().mockRejectedValue(new launcher.ReportPdfError(launcher.PDF_CHROMIUM_MISSING_MESSAGE));
    await expect(produce.produceReportRun(siteId, report.id, { now: NOW })).rejects.toMatchObject({ status: 503, message: launcher.PDF_CHROMIUM_MISSING_MESSAGE });
    expect(await db.prisma.seoReportRun.count({ where: { reportId: report.id } })).toBe(0);
  });

  it("autre échec de PDF : 502 et aucun rapport laissé", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    renderPdf().mockRejectedValue(new launcher.ReportPdfError(launcher.PDF_FAILED_MESSAGE));
    await expect(produce.produceReportRun(siteId, report.id, { now: NOW })).rejects.toMatchObject({ status: 502, message: "Le PDF n'a pas pu être produit." });
    expect(await db.prisma.seoReportRun.count({ where: { reportId: report.id } })).toBe(0);
  });

  it("isolation : rapport d'un autre site → 404", async () => {
    const siteA = await makeSite();
    const siteB = await makeSite();
    const report = await makeReport(siteA);
    await expect(produce.produceReportRun(siteB, report.id)).rejects.toMatchObject({ status: 404 });
    await expect(produce.previewReportHtml(siteB, report.id)).rejects.toMatchObject({ status: 404 });
  });

  it("le HTML envoyé au PDF contient le logo du branding quand il existe", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    await brandingMod.saveBranding({ name: "Studio", primaryColor: "#112233", accentColor: "#445566", logo: { mime: "image/png", data: PNG } });
    try {
      await produce.produceReportRun(siteId, report.id, { now: NOW });
      const html = renderPdf().mock.calls[0][0];
      expect(html).toContain(`data:image/png;base64,${PNG}`);
      expect(html).toContain("Titre de test");
    } finally {
      await db.prisma.seoBranding.deleteMany();
    }
  });
});

describe("previewReportHtml", () => {
  it("aperçu sans résumé IA, sans PDF, sans envoi", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    const html = await produce.previewReportHtml(siteId, report.id, undefined, NOW);
    expect(html).toContain("Titre de test");
    expect(html).not.toContain("<script");
    expect(generateSummary()).not.toHaveBeenCalled();
    expect(renderPdf()).not.toHaveBeenCalled();
    expect(send()).not.toHaveBeenCalled();
  });
});

describe("processRun", () => {
  it("deliver=true : PDF puis envoi, SENT, pièce jointe et destinataires", async () => {
    const siteId = await makeSite("Mon Site");
    const accountId = await makeAccount();
    const report = await makeReport(siteId, { senderAccountId: accountId, recipients: ["a@exemple.test", "b@exemple.test"] });
    const run = await makeRun(report);
    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("sent");
    const row = await reload(run.id);
    expect(row.status).toBe("SENT");
    expect(row.sentAt).not.toBeNull();
    expect(row.error).toBeNull();
    expect(row.summary).toBe("L1\nL2\nL3\nL4\nL5");
    expect(row.pdfPath && existsSync(row.pdfPath)).toBe(true);
    expect(send()).toHaveBeenCalledTimes(1);
    const arg = send().mock.calls[0][0];
    expect(arg.accountId).toBe(accountId);
    expect(arg.to).toEqual(["a@exemple.test", "b@exemple.test"]);
    expect(arg.subject).toContain("Rapport SEO — Bilan mensuel — Mon Site");
    expect(arg.attachments?.[0]).toMatchObject({ filename: "rapport-bilan-mensuel-2026-09-01_2026-09-30.pdf", contentType: "application/pdf" });
    expect(arg.attachments?.[0].content.toString()).toBe("%PDF-1.4 faux");
  });

  it("sans compte expéditeur ou sans destinataire : READY, aucun envoi, aucune erreur", async () => {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const noAccount = await makeRun(await makeReport(siteId, { recipients: ["a@exemple.test"] }));
    const noRecipient = await makeRun(await makeReport(siteId, { senderAccountId: accountId }));
    expect(await produce.processRun(noAccount.id, { now: NOW, deliver: true })).toBe("ready");
    expect(await produce.processRun(noRecipient.id, { now: NOW, deliver: true })).toBe("ready");
    for (const id of [noAccount.id, noRecipient.id]) {
      const row = await reload(id);
      expect(row.status).toBe("READY");
      expect(row.error).toBeNull();
      expect(row.pdfPath).toBeTruthy();
    }
    expect(send()).not.toHaveBeenCalled();
  });

  it("deliver=false : READY sans envoi", async () => {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const run = await makeRun(await makeReport(siteId, { senderAccountId: accountId, recipients: ["a@exemple.test"] }));
    expect(await produce.processRun(run.id, { now: NOW, deliver: false })).toBe("ready");
    expect(send()).not.toHaveBeenCalled();
  });

  it("échec d'envoi ×3 : retry, retry, failed ; le PDF n'est pas régénéré", async () => {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const run = await makeRun(await makeReport(siteId, { senderAccountId: accountId, recipients: ["a@exemple.test"] }));
    send().mockRejectedValue(new HttpError(502, "Envoi impossible : serveur injoignable."));

    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("retry");
    let row = await reload(run.id);
    expect(row.status).toBe("READY");
    expect(row.error).toMatch(RETRY_1_SEND);

    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("retry");
    row = await reload(run.id);
    expect(row.error).toMatch(RETRY_2_SEND);

    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("failed");
    row = await reload(run.id);
    expect(row.status).toBe("FAILED");
    expect(row.error).toBe("Échec après 3 essais : Envoi impossible : serveur injoignable.");

    expect(renderPdf()).toHaveBeenCalledTimes(1);
    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("skipped");
    expect(send()).toHaveBeenCalledTimes(3);
  });

  it("PDF qui échoue puis réussit : DRAFT avec essai noté, puis READY et erreur effacée", async () => {
    const siteId = await makeSite();
    const run = await makeRun(await makeReport(siteId));
    renderPdf().mockRejectedValueOnce(new launcher.ReportPdfError(launcher.PDF_FAILED_MESSAGE));
    expect(await produce.processRun(run.id, { now: NOW, deliver: false })).toBe("retry");
    let row = await reload(run.id);
    expect(row.status).toBe("DRAFT");
    expect(row.error).toMatch(RETRY_1_PDF);
    expect(await produce.processRun(run.id, { now: NOW, deliver: false })).toBe("ready");
    row = await reload(run.id);
    expect(row.status).toBe("READY");
    expect(row.error).toBeNull();
  });

  it("PDF refait à la main sur un brouillon : le passage suivant le passe READY, efface l'erreur et l'envoie", async () => {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const report = await makeReport(siteId, { senderAccountId: accountId, recipients: ["client@exemple.test"] });
    const run = await makeRun(report);
    renderPdf().mockRejectedValueOnce(new launcher.ReportPdfError(launcher.PDF_FAILED_MESSAGE));
    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("retry");
    expect((await reload(run.id)).status).toBe("DRAFT");
    await produce.regenerateRunPdf(siteId, report.id, run.id);
    let row = await reload(run.id);
    expect(row.status).toBe("DRAFT");
    expect(row.pdfPath).toBeTruthy();
    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("sent");
    row = await reload(run.id);
    expect(row.status).toBe("SENT");
    expect(row.error).toBeNull();
    expect(send()).toHaveBeenCalledTimes(1);
  });

  it("3 échecs de PDF : FAILED", async () => {
    const siteId = await makeSite();
    const run = await makeRun(await makeReport(siteId));
    renderPdf().mockRejectedValue(new launcher.ReportPdfError(launcher.PDF_FAILED_MESSAGE));
    const outcomes = [];
    for (let i = 0; i < 3; i++) outcomes.push(await produce.processRun(run.id, { now: NOW }));
    expect(outcomes).toEqual(["retry", "retry", "failed"]);
    expect((await reload(run.id)).status).toBe("FAILED");
  });

  it("fichier PDF disparu : régénéré", async () => {
    const siteId = await makeSite();
    const run = await makeRun(await makeReport(siteId));
    await produce.processRun(run.id, { now: NOW });
    const path = (await reload(run.id)).pdfPath!;
    rmSync(path);
    renderPdf().mockClear();
    await produce.processRun(run.id, { now: NOW });
    expect(renderPdf()).toHaveBeenCalledTimes(1);
    expect(existsSync(path)).toBe(true);
  });

  it("déjà SENT ou introuvable : skipped, aucun second envoi", async () => {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const run = await makeRun(await makeReport(siteId, { senderAccountId: accountId, recipients: ["a@exemple.test"] }), { status: "SENT", sentAt: NOW });
    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("skipped");
    expect(await produce.processRun("inconnu", { now: NOW, deliver: true })).toBe("skipped");
    expect(send()).not.toHaveBeenCalled();
    expect(renderPdf()).not.toHaveBeenCalled();
  });

  it("résumé IA indisponible : la mention part dans l'e-mail ; un résumé existant n'est pas réécrit", async () => {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const report = await makeReport(siteId, { senderAccountId: accountId, recipients: ["a@exemple.test"] });
    generateSummary().mockResolvedValue({ summary: null, note: "Résumé automatique indisponible : l'IA n'est pas configurée." });
    const run = await makeRun(report);
    await produce.processRun(run.id, { now: NOW, deliver: true });
    expect(send().mock.calls[0][0].text).toContain("Résumé automatique indisponible : l'IA n'est pas configurée.");
    expect((await reload(run.id)).summary).toBeNull();

    generateSummary().mockClear();
    const edited = await makeRun(report, { summary: "Mon résumé" });
    await produce.processRun(edited.id, { now: NOW, deliver: true });
    expect(generateSummary()).not.toHaveBeenCalled();
    expect(send().mock.calls[1][0].text).toContain("Mon résumé");
  });

  it("ne lève jamais, même si la base échoue", async () => {
    const spy = vi.spyOn(db.prisma.seoReportRun, "findUnique").mockRejectedValue(new Error("base indisponible"));
    await expect(produce.processRun("x", { now: NOW })).resolves.toBe("retry");
    spy.mockRestore();
  });
});

describe("sendReportRun", () => {
  async function setup(extra: Parameters<typeof makeReport>[1] = {}, runData: Record<string, unknown> = {}) {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const report = await makeReport(siteId, { senderAccountId: accountId, recipients: ["a@exemple.test"], ...extra });
    const run = await makeRun(report, { status: "READY", ...runData });
    return { siteId, report, run };
  }

  it("envoie, régénère le PDF, conserve le résumé modifié à la main et passe en SENT", async () => {
    const { siteId, report, run } = await setup({}, { summary: "Résumé corrigé à la main" });
    const dto = await produce.sendReportRun(siteId, report.id, run.id, NOW);
    expect(dto.status).toBe("SENT");
    expect(dto.sentAt).not.toBeNull();
    expect(generateSummary()).not.toHaveBeenCalled();
    expect(renderPdf().mock.calls[0][0]).toContain("Résumé corrigé à la main");
    expect(send().mock.calls[0][0].text).toContain("Résumé corrigé à la main");
    expect((await reload(run.id)).summary).toBe("Résumé corrigé à la main");
  });

  it("409 si déjà SENT, et rien n'est renvoyé", async () => {
    const { siteId, report, run } = await setup();
    await produce.sendReportRun(siteId, report.id, run.id, NOW);
    await expect(produce.sendReportRun(siteId, report.id, run.id, NOW)).rejects.toMatchObject({ status: 409 });
    expect(send()).toHaveBeenCalledTimes(1);
  });

  it("400 sans destinataire ou sans compte", async () => {
    const a = await setup({ recipients: [] });
    await expect(produce.sendReportRun(a.siteId, a.report.id, a.run.id)).rejects.toMatchObject({
      status: 400,
      message: "Choisissez un compte expéditeur et au moins un destinataire dans les réglages du rapport.",
    });
    const b = await setup({ senderAccountId: null });
    await expect(produce.sendReportRun(b.siteId, b.report.id, b.run.id)).rejects.toMatchObject({ status: 400 });
    expect(send()).not.toHaveBeenCalled();
  });

  it("échec d'envoi : 502 avec le message, statut non FAILED, erreur renseignée, nouvel essai possible", async () => {
    const { siteId, report, run } = await setup();
    send().mockRejectedValueOnce(new HttpError(502, "Envoi impossible : serveur injoignable."));
    await expect(produce.sendReportRun(siteId, report.id, run.id, NOW)).rejects.toMatchObject({ status: 502, message: "Envoi impossible : serveur injoignable." });
    const row = await reload(run.id);
    expect(row.status).toBe("READY");
    expect(row.error).toBe("Envoi impossible : serveur injoignable.");
    const dto = await produce.sendReportRun(siteId, report.id, run.id, NOW);
    expect(dto.status).toBe("SENT");
    expect(dto.error).toBeNull();
  });

  it("isolation : run d'un autre site ou d'un autre rapport → 404", async () => {
    const a = await setup();
    const siteB = await makeSite();
    const reportB = await makeReport(siteB);
    await expect(produce.sendReportRun(siteB, a.report.id, a.run.id)).rejects.toMatchObject({ status: 404 });
    await expect(produce.sendReportRun(siteB, reportB.id, a.run.id)).rejects.toMatchObject({ status: 404 });
    await expect(produce.sendReportRun(a.siteId, reportB.id, a.run.id)).rejects.toMatchObject({ status: 404 });
    expect(send()).not.toHaveBeenCalled();
  });
});

describe("réservation de l'envoi (un seul envoi, même en concurrence)", () => {
  async function setup(runData: Record<string, unknown> = {}) {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const report = await makeReport(siteId, { senderAccountId: accountId, recipients: ["a@exemple.test"] });
    const run = await makeRun(report, { status: "READY", ...runData });
    return { siteId, report, run };
  }
  /** Envoi lent : laisse le temps à la seconde demande de se présenter pendant que la première est en cours. */
  const slowSend = () =>
    send().mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { ok: true, simulated: false, savedToSent: false };
    });

  it("deux envois manuels simultanés : un seul e-mail, l'autre reçoit 409", async () => {
    const { siteId, report, run } = await setup();
    slowSend();
    const results = await Promise.allSettled([produce.sendReportRun(siteId, report.id, run.id, NOW), produce.sendReportRun(siteId, report.id, run.id, NOW)]);
    expect(send()).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409 });
    expect((await reload(run.id)).status).toBe("SENT");
  });

  it("tick et envoi manuel simultanés : un seul e-mail", async () => {
    const { siteId, report, run } = await setup();
    slowSend();
    const [outcome, manual] = await Promise.allSettled([produce.processRun(run.id, { now: NOW, deliver: true }), produce.sendReportRun(siteId, report.id, run.id, NOW)]);
    expect(send()).toHaveBeenCalledTimes(1);
    // Un des deux a envoyé, l'autre a renoncé (« skipped » pour le tick, 409 pour l'envoi manuel).
    const sentByTick = outcome.status === "fulfilled" && outcome.value === "sent";
    const sentByManual = manual.status === "fulfilled";
    expect(sentByTick !== sentByManual).toBe(true);
    expect((await reload(run.id)).status).toBe("SENT");
  });

  it("deux passages du tick simultanés : un seul e-mail", async () => {
    const { run } = await setup();
    slowSend();
    const outcomes = await Promise.all([produce.processRun(run.id, { now: NOW, deliver: true }), produce.processRun(run.id, { now: NOW, deliver: true })]);
    expect(send()).toHaveBeenCalledTimes(1);
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
  });

  it("une réservation récente bloque (409), une réservation de plus de 10 minutes est libérée", async () => {
    const recent = await setup({ sentAt: new Date(NOW.getTime() - 2 * 60_000) });
    await expect(produce.sendReportRun(recent.siteId, recent.report.id, recent.run.id, NOW)).rejects.toMatchObject({ status: 409, message: "Un envoi de ce rapport est déjà en cours." });
    expect(await produce.processRun(recent.run.id, { now: NOW, deliver: true })).toBe("skipped");
    expect(send()).not.toHaveBeenCalled();

    const stale = await setup({ sentAt: new Date(NOW.getTime() - 11 * 60_000) });
    const dto = await produce.sendReportRun(stale.siteId, stale.report.id, stale.run.id, NOW);
    expect(dto.status).toBe("SENT");
    expect(send()).toHaveBeenCalledTimes(1);
  });

  it("un envoi échoué rend la réservation ; le DTO n'expose pas la réservation", async () => {
    const { siteId, report, run } = await setup();
    send().mockRejectedValueOnce(new HttpError(502, "Envoi impossible : serveur injoignable."));
    await expect(produce.sendReportRun(siteId, report.id, run.id, NOW)).rejects.toMatchObject({ status: 502 });
    expect((await reload(run.id)).sentAt).toBeNull();

    const reserved = await setup({ sentAt: NOW });
    const { toRunDto } = await import("./dto");
    expect(toRunDto(await reload(reserved.run.id)).sentAt).toBeNull();
  });

  it("un rapport en échec définitif reste FAILED après un envoi manuel raté, puis passe SENT s'il réussit ; le tick ne le reprend pas", async () => {
    const { siteId, report, run } = await setup({ status: "FAILED", error: "Échec après 3 essais : panne" });
    send().mockRejectedValueOnce(new HttpError(502, "Envoi impossible : serveur injoignable."));
    await expect(produce.sendReportRun(siteId, report.id, run.id, NOW)).rejects.toMatchObject({ status: 502 });
    let row = await reload(run.id);
    expect(row.status).toBe("FAILED");
    expect(row.sentAt).toBeNull();
    expect(await produce.processRun(run.id, { now: NOW, deliver: true })).toBe("skipped");

    const dto = await produce.sendReportRun(siteId, report.id, run.id, NOW);
    expect(dto.status).toBe("SENT");
    row = await reload(run.id);
    expect(row.error).toBeNull();
  });
});

describe("regenerateRunPdf et readRunPdf", () => {
  it("regenerateRunPdf refait le PDF avec le résumé courant sans changer le statut ; ne lève jamais", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    const run = await makeRun(report, { status: "READY", summary: "Nouveau résumé" });
    await produce.regenerateRunPdf(siteId, report.id, run.id);
    const row = await reload(run.id);
    expect(row.status).toBe("READY");
    expect(row.pdfPath && existsSync(row.pdfPath)).toBe(true);
    expect(renderPdf().mock.calls[0][0]).toContain("Nouveau résumé");

    renderPdf().mockRejectedValue(new Error("boom"));
    await expect(produce.regenerateRunPdf(siteId, report.id, run.id)).resolves.toBeUndefined();
    await expect(produce.regenerateRunPdf("autre", report.id, run.id)).resolves.toBeUndefined();
  });

  it("readRunPdf : contenu et nom ; 404 sans PDF ; 404 pour un autre site", async () => {
    const siteId = await makeSite();
    const report = await makeReport(siteId);
    const dto = await produce.produceReportRun(siteId, report.id, { period: { start: "2026-09-01", end: "2026-09-30" }, now: NOW });
    const pdf = await produce.readRunPdf(siteId, report.id, dto.id);
    expect(pdf.data.toString()).toBe("%PDF-1.4 faux");
    expect(pdf.filename).toBe("rapport-bilan-mensuel-2026-09-01_2026-09-30.pdf");

    const empty = await makeRun(report);
    await expect(produce.readRunPdf(siteId, report.id, empty.id)).rejects.toMatchObject({ status: 404, message: "Ce rapport n'a pas de PDF." });
    const other = await makeSite();
    await expect(produce.readRunPdf(other, report.id, dto.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("journaux", () => {
  it("ni HTML ni adresse e-mail dans les journaux lors d'un échec d'envoi", async () => {
    const siteId = await makeSite();
    const accountId = await makeAccount();
    const run = await makeRun(await makeReport(siteId, { senderAccountId: accountId, recipients: ["secret@exemple.test"] }));
    send().mockRejectedValue(new HttpError(502, "Envoi impossible : refusé."));
    await produce.processRun(run.id, { now: NOW, deliver: true });
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toContain("secret@exemple.test");
    expect(logged).not.toContain("<html");
  });
});
