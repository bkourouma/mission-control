import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Routes des rapports contre le VRAI service et la VRAIE production, sur une base SQLite temporaire (migrations réelles).
 * Seuls le lanceur PDF, l'IA et l'envoi d'e-mail sont simulés.
 */

const sendMock = vi.hoisted(() => vi.fn(async () => ({ simulated: true }) as never));

vi.mock("@/lib/seo/reports/pdf/launcher", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/seo/reports/pdf/launcher")>();
  return { ...original, renderPdf: vi.fn(async () => Buffer.from("%PDF-1.4 faux pdf de test")) };
});
vi.mock("@/lib/seo/reports/summary", () => ({
  generateReportSummary: vi.fn(async () => ({ summary: "Ligne 1\nLigne 2\nLigne 3\nLigne 4\nLigne 5", note: null })),
}));
vi.mock("@/lib/email/send", () => ({ sendFromAccount: sendMock }));

let dir: string;
let db: typeof import("@/lib/db");
let listRoute: typeof import("./route");
let reportRoute: typeof import("./[reportId]/route");
let previewRoute: typeof import("./[reportId]/apercu/route");
let runsRoute: typeof import("./[reportId]/runs/route");
let runRoute: typeof import("./[reportId]/runs/[runId]/route");
let pdfRoute: typeof import("./[reportId]/runs/[runId]/pdf/route");
let sendRoute: typeof import("./[reportId]/runs/[runId]/envoi/route");
let siteA: string;
let siteB: string;
let accountId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-reportroutes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.REPORTS_DIR = join(dir, "pdf");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listRoute = await import("./route");
  reportRoute = await import("./[reportId]/route");
  previewRoute = await import("./[reportId]/apercu/route");
  runsRoute = await import("./[reportId]/runs/route");
  runRoute = await import("./[reportId]/runs/[runId]/route");
  pdfRoute = await import("./[reportId]/runs/[runId]/pdf/route");
  sendRoute = await import("./[reportId]/runs/[runId]/envoi/route");
  siteA = (await db.prisma.site.create({ data: { name: "Site A", domain: "a.example.com", scopeValue: "a.example.com" } })).id;
  siteB = (await db.prisma.site.create({ data: { name: "Site B", domain: "b.example.com", scopeValue: "b.example.com" } })).id;
  const account = await db.prisma.account.findFirst({ select: { id: true } });
  accountId = account?.id ?? "";
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = (siteId: string, reportId?: string, runId?: string) =>
  ({ params: Promise.resolve({ siteId, ...(reportId ? { reportId } : {}), ...(runId ? { runId } : {}) }) }) as never;
const req = (method: string, body?: unknown, query = "") =>
  new Request(`http://localhost/api/seo/x/rapports${query}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

describe("routes des rapports (intégration)", () => {
  it("crée depuis un modèle, produit, modifie le résumé, télécharge, envoie et supprime", async () => {
    const created = await listRoute.POST(req("POST", { name: "Mensuel", template: "monthly", recipients: ["client@example.com"] }), ctx(siteA));
    expect(created.status).toBe(201);
    const report = (await created.json()).report as { id: string; blocks: unknown[]; schedule: string };
    expect(report.blocks.length).toBeGreaterThan(0);

    const preview = await previewRoute.GET(req("GET", undefined, "?debut=2026-09-01&fin=2026-09-30"), ctx(siteA, report.id));
    expect(preview.status).toBe(200);
    const html = await preview.text();
    expect(html).toContain("<html");
    expect(html).not.toContain("<script");

    const run = await runsRoute.POST(req("POST", { debut: "2026-09-01", fin: "2026-09-30" }), ctx(siteA, report.id));
    expect(run.status).toBe(201);
    const runText = await run.text();
    expect(runText).not.toContain("pdfPath");
    const runDto = JSON.parse(runText).run as { id: string; status: string; hasPdf: boolean };
    expect(runDto).toMatchObject({ status: "READY", hasPdf: true });

    const list = await runsRoute.GET(req("GET"), ctx(siteA, report.id));
    expect((await list.json()).runs.map((r: { id: string }) => r.id)).toEqual([runDto.id]);
    const all = await listRoute.GET(req("GET"), ctx(siteA));
    expect((await all.json()).reports[0].lastRun.id).toBe(runDto.id);

    const patch = await runRoute.PATCH(req("PATCH", { summary: "Résumé corrigé à la main" }), ctx(siteA, report.id, runDto.id));
    expect((await patch.json()).run.summary).toBe("Résumé corrigé à la main");

    const pdf = await pdfRoute.GET(req("GET"), ctx(siteA, report.id, runDto.id));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");

    // Autre site : tout est introuvable.
    for (const call of [
      reportRoute.GET(req("GET"), ctx(siteB, report.id)),
      runRoute.GET(req("GET"), ctx(siteB, report.id, runDto.id)),
      pdfRoute.GET(req("GET"), ctx(siteB, report.id, runDto.id)),
      sendRoute.POST(req("POST"), ctx(siteB, report.id, runDto.id)),
    ]) {
      expect((await call).status).toBe(404);
    }

    // Envoi manuel : sans compte expéditeur, refusé (400) ; avec compte, SENT puis 409.
    expect((await sendRoute.POST(req("POST"), ctx(siteA, report.id, runDto.id))).status).toBe(400);
    if (accountId) {
      await reportRoute.PATCH(req("PATCH", { senderAccountId: accountId }), ctx(siteA, report.id));
      const sent = await sendRoute.POST(req("POST"), ctx(siteA, report.id, runDto.id));
      expect(sent.status).toBe(200);
      expect((await sent.json()).run.status).toBe("SENT");
      expect((await sendRoute.POST(req("POST"), ctx(siteA, report.id, runDto.id))).status).toBe(409);
      expect((await runRoute.PATCH(req("PATCH", { summary: "Trop tard" }), ctx(siteA, report.id, runDto.id))).status).toBe(409);
    }

    const del = await reportRoute.DELETE(req("DELETE"), ctx(siteA, report.id));
    expect(await del.json()).toEqual({ ok: true });
    expect((await runRoute.GET(req("GET"), ctx(siteA, report.id, runDto.id))).status).toBe(404);
  });
});
