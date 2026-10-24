import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { contentHashOfHtml } from "@/lib/seo/originality/fingerprint";

/** Route du PDF d'originalité contre une VRAIE base SQLite temporaire ; le rendu PDF (Chromium) est simulé, `fetch` interdit. */

const h = vi.hoisted(() => ({ renderImpl: null as null | ((html: string) => Promise<Buffer>), htmls: [] as string[] }));

vi.mock("@/lib/seo/reports/pdf/launcher", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/seo/reports/pdf/launcher")>();
  return {
    ...actual,
    renderPdf: async (html: string) => {
      h.htmls.push(html);
      if (!h.renderImpl) throw new Error("renderPdf non configuré");
      return h.renderImpl(html);
    },
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let launcher: typeof import("@/lib/seo/reports/pdf/launcher");

const fetchSpy = vi.fn(async () => {
  throw new Error("Appel réseau interdit dans ce test.");
});

beforeAll(async () => {
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-originalite-pdf-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
  launcher = await import("@/lib/seo/reports/pdf/launcher");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  h.renderImpl = async () => Buffer.from("%PDF-1.4 faux pdf");
  h.htmls.length = 0;
  fetchSpy.mockClear();
  await db.prisma.seoOriginalityRun.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

const CONTENT = "<p>Intro du texte. La laine de verre reste le choix courant. Fin.</p>";
const REPORT = {
  score: 72,
  level: "watch",
  wordCount: 12,
  copiedWordCount: 6,
  sources: [{ id: "s1", kind: "COMPETITOR", label: "Concurrent <b>", url: "https://exemple.fr/a", documentId: null, position: 1, wordCount: 100 }],
  sourcesCompared: 4,
  passages: [{ start: 16, end: 57, wordCount: 6, sourceId: "s1", excerpt: "La laine de verre" }],
  repeats: [],
  failures: [],
};

const mkSite = (data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com", ...data } });
const mkDoc = (siteId: string, data: Record<string, unknown> = {}) =>
  db.prisma.seoWritingDocument.create({ data: { siteId, siteDomain: "exemple.com", keyword: "logiciel immo", locationCode: 2250, languageCode: "fr", title: "Guide d'isolation", content: CONTENT, ...data } });
const mkRun = (documentId: string, data: Record<string, unknown> = {}) =>
  db.prisma.seoOriginalityRun.create({ data: { documentId, contentHash: contentHashOfHtml(CONTENT), score: 72, level: "watch", report: JSON.stringify(REPORT), ...data } });

const get = (siteId: string, docId: string) =>
  route.GET(new Request(`http://localhost/api/seo/${siteId}/redaction/documents/${docId}/originalite/rapport-pdf`) as never, { params: Promise.resolve({ siteId, docId }) } as never);

describe("GET .../originalite/rapport-pdf", () => {
  it("200 : application/pdf, octets du PDF simulé, nom sûr, no-store", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    await mkRun(doc.id);
    const res = await get(site.id, doc.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="rapport-originalite-guide-d-isolation-\d{4}-\d{2}-\d{2}\.pdf"$/);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("%PDF-1.4 faux pdf");
    expect(h.htmls).toHaveLength(1);
    expect(h.htmls[0]).toContain("Concurrent &lt;b&gt;");
    expect(h.htmls[0]).toContain("La laine de verre reste le choix courant.");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("utilise le dernier relevé et signale un texte modifié", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    await mkRun(doc.id, { score: 10, level: "low", report: JSON.stringify({ ...REPORT, score: 10, level: "low" }), createdAt: new Date("2026-01-01T00:00:00Z") });
    await mkRun(doc.id, { contentHash: "ancien" });
    const res = await get(site.id, doc.id);
    expect(res.status).toBe(200);
    expect(h.htmls[0]).toContain(">72<");
    expect(h.htmls[0]).toContain("Le texte a changé depuis ce relevé");
  });

  it("404 : site inconnu, document inconnu, document d'un autre site, document sans relevé", async () => {
    const site = await mkSite();
    const other = await mkSite({ name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    const doc = await mkDoc(site.id);
    const withoutRun = await get(site.id, doc.id);
    expect(withoutRun.status).toBe(404);
    expect((await withoutRun.json()).error).toMatch(/Aucun relevé d'originalité/);
    await mkRun(doc.id);
    expect((await get("inconnu", doc.id)).status).toBe(404);
    expect((await get(site.id, "inconnu")).status).toBe(404);
    expect((await get(other.id, doc.id)).status).toBe(404);
    expect(h.htmls).toHaveLength(0);
  });

  it("503 pdf_unavailable quand Chromium est introuvable", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    await mkRun(doc.id);
    h.renderImpl = async () => {
      throw new launcher.ReportPdfError(launcher.PDF_CHROMIUM_MISSING_MESSAGE);
    };
    const res = await get(site.id, doc.id);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "pdf_unavailable", error: launcher.PDF_CHROMIUM_MISSING_MESSAGE });
  });

  it("500 propre pour tout autre échec", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    await mkRun(doc.id);
    h.renderImpl = async () => {
      throw new launcher.ReportPdfError(launcher.PDF_FAILED_MESSAGE);
    };
    const res = await get(site.id, doc.id);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe(launcher.PDF_FAILED_MESSAGE);

    h.renderImpl = async () => {
      throw new Error("détail interne /chemin/secret");
    };
    const res2 = await get(site.id, doc.id);
    expect(res2.status).toBe(500);
    expect(JSON.stringify(await res2.json())).not.toContain("secret");
  });
});
