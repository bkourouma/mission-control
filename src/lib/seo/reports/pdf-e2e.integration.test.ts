import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * De bout en bout, avec un VRAI Chromium (test sauté s'il est absent) : un rapport « mensuel » sur une base temporaire
 * contenant quelques données, produit à la demande, puis contrôle du fichier PDF et de l'aperçu HTML.
 * Variable facultative REPORT_E2E_OUT : dossier où copier le PDF et le HTML pour les regarder.
 * Ni e-mail ni IA : sans clé OPENROUTER_API_KEY, le rapport part avec la mention « Résumé automatique indisponible… ».
 */
const CANDIDATES = [
  process.env.AUDIT_CHROMIUM_PATH,
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

function isUsable(p: string | undefined): p is string {
  if (!p || !existsSync(p)) return false;
  try {
    const res = spawnSync(p, ["--headless", "--no-sandbox", "--disable-gpu", "--dump-dom", "about:blank"], {
      timeout: 5000,
      stdio: "ignore",
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

const executablePath = CANDIDATES.find(isUsable) ?? null;

let dir: string;
let db: typeof import("@/lib/db");
let produce: typeof import("./produce");
let service: typeof import("./service");
let siteId: string;

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };

function days(start: string, count: number): string[] {
  const t0 = Date.parse(`${start}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => new Date(t0 + i * 86_400_000).toISOString().slice(0, 10));
}

describe.skipIf(!executablePath)("PDF de bout en bout (vrai Chromium)", () => {
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "mc-pdfe2e-"));
    const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
    process.env.DATABASE_URL = url;
    process.env.REPORTS_DIR = join(dir, "reports");
    process.env.AUDIT_CHROMIUM_PATH = executablePath ?? "";
    delete process.env.OPENROUTER_API_KEY;
    execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    db = await import("@/lib/db");
    produce = await import("./produce");
    service = await import("./service");

    siteId = (await db.prisma.site.create({ data: { name: "Exemple & Cie <test>", domain: "exemple.com", scopeValue: "exemple.com" } })).id;
    // Search Console : août (période précédente) et septembre, quelques requêtes, pages et pays.
    const all = [...days("2026-08-02", 30), ...days("2026-09-01", 30)];
    await db.prisma.gscDay.createMany({
      data: all.map((date, i) => ({ siteId, date, device: "ALL", clicks: 40 + (i % 7) * 3 + (date >= "2026-09-01" ? 15 : 0), impressions: 1200 + i * 10, ctr: 0.035, position: 11.2 - (date >= "2026-09-01" ? 1.4 : 0) })),
    });
    const queries = ["agence seo abidjan", "audit seo", "référencement <script>alert(1)</script>", "mission control", "rapport seo"];
    await db.prisma.gscQueryDay.createMany({
      data: days("2026-09-01", 30).flatMap((date, i) => queries.map((query, q) => ({ siteId, date, query, clicks: 10 - q + (i % 3), impressions: 300 - q * 20, positionSum: (300 - q * 20) * (4 + q * 2.5) }))),
    });
    await db.prisma.gscPageDay.createMany({
      data: days("2026-09-01", 30).flatMap((date) => ["https://exemple.com/", "https://exemple.com/tarifs", "https://exemple.com/blog/seo"].map((page, p) => ({ siteId, date, page, clicks: 20 - p * 6, impressions: 500 - p * 100, positionSum: (500 - p * 100) * (5 + p * 3) }))),
    });
    await db.prisma.gscCountryDay.createMany({
      data: days("2026-09-01", 30).flatMap((date) => ["civ", "fra", "sen", "mar"].map((country, c) => ({ siteId, date, country, clicks: 30 - c * 7, impressions: 700 - c * 150, positionSum: (700 - c * 150) * 9 }))),
    });
    await db.prisma.gscRow.createMany({
      data: days("2026-09-01", 30).flatMap((date) => ["DESKTOP", "MOBILE", "TABLET"].map((device, d) => ({ siteId, date, query: "audit seo", page: "https://exemple.com/", country: "civ", device, clicks: 12 - d * 4, impressions: 300 - d * 90, ctr: 0.04, position: 6 + d }))),
    });
    // Tâches et alertes.
    await db.prisma.seoTask.createMany({
      data: [
        { siteId, title: "Corriger les titres", status: "DONE", completedAt: new Date(2026, 8, 12, 10), type: "technical", createdAt: new Date(2026, 8, 3, 10) },
        { siteId, title: "Écrire un article", status: "TODO", dueDate: "2026-09-20", type: "content", createdAt: new Date(2026, 8, 5, 10) },
      ],
    });
    await db.prisma.seoAlert.create({ data: { siteId, kind: "page_error", dedupKey: `seo:page_error:${siteId}:x:2026-09-10`, subject: "/tarifs", title: "Page en erreur", severity: "critical", status: "OPEN", firstSeenAt: new Date(2026, 8, 10, 9), lastSeenAt: new Date(2026, 8, 12, 9) } });
    // Un audit terminé.
    await db.prisma.siteAudit.create({ data: { siteId, status: "SUCCESS", trigger: "MANUAL", startedAt: new Date(2026, 8, 20, 8), finishedAt: new Date(2026, 8, 20, 8, 30), pagesCrawled: 120, errorCount: 4, warningCount: 18, noticeCount: 40, healthScore: 81.5 } });
  }, 90_000);

  afterAll(async () => {
    await db?.prisma.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  });

  it("produit un PDF A4 lisible pour le modèle mensuel, avec un aperçu HTML sans ressource externe", async () => {
    const report = await service.createReport(siteId, { name: "Bilan <mensuel> & suivi", template: "monthly", autoSend: true, recipients: [], senderAccountId: null });
    expect(report.blocks.length).toBeGreaterThan(10);

    const preview = await produce.previewReportHtml(siteId, report.id, PERIOD, new Date(2026, 9, 2, 8));
    expect(preview).toContain("Aperçu");
    expect(preview).not.toMatch(/<script|<link|@import|(?:src|href)="https?:|url\(https?:/i);

    // Une requête hostile venue de Search Console est échappée dans le tableau.
    const hostile = await service.createReport(siteId, {
      name: "Requêtes",
      template: "custom",
      blocks: [{ id: "q", type: "table", source: "gsc", dimension: "query", measures: ["clicks"], sortBy: "clicks", sortDir: "desc", limit: 10, period: "report" }],
      autoSend: false,
      recipients: [],
    });
    const hostileHtml = await produce.previewReportHtml(siteId, hostile.id, PERIOD, new Date(2026, 9, 2, 8));
    expect(hostileHtml).not.toContain("<script>alert(1)</script>");
    expect(hostileHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");

    const t0 = Date.now();
    const run = await produce.produceReportRun(siteId, report.id, { period: PERIOD, now: new Date(2026, 9, 2, 8) });
    const duration = Date.now() - t0;
    expect(run).toMatchObject({ status: "READY", hasPdf: true, periodStart: PERIOD.start, periodEnd: PERIOD.end });
    expect(JSON.stringify(run)).not.toContain(dir.replace(/\\/g, "/"));
    expect(run.pdfBytes).toBeGreaterThan(5_000);
    expect(run.pdfBytes).toBeLessThan(2_000_000);

    const { data, filename } = await produce.readRunPdf(siteId, report.id, run.id);
    expect(filename).toBe("rapport-bilan-mensuel-suivi-2026-09-01_2026-09-30.pdf");
    expect(data.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(data.length).toBe(run.pdfBytes);
    const text = data.toString("latin1");
    const box = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text); // A4 = 595 x 842 pt
    expect(box).not.toBeNull();
    expect(Math.round(Number(box![1]))).toBe(595);
    expect(Math.round(Number(box![2]))).toBe(842);

    const out = process.env.REPORT_E2E_OUT;
    if (out) {
      writeFileSync(join(out, "rapport-e2e.pdf"), data);
      writeFileSync(join(out, "rapport-e2e-apercu.html"), preview);
      writeFileSync(join(out, "rapport-e2e.txt"), `durée de production : ${duration} ms\noctets : ${data.length}\npages : ${(text.match(/\/Type\s*\/Page[^s]/g) ?? []).length}\n`);
    }
    expect(readFileSync(join(dir, "test.db")).length).toBeGreaterThan(0);
  }, 120_000);
});
