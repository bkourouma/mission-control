import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openTestDb, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

const fsFlags = vi.hoisted(() => ({ failRm: false }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, rm: (...args: Parameters<typeof actual.rm>) => (fsFlags.failRm ? Promise.reject(new Error("EPERM")) : actual.rm(...args)) };
});

/** Suppression d'un site : le dossier de PDF de rapports part aussi (dossier temporaire, base SQLite temporaire). */
let t: TestDb;
let sites: typeof import("@/lib/seo/sites");
let store: typeof import("@/lib/seo/reports/pdf/store");
const root = mkdtempSync(join(tmpdir(), "mc-site-reports-"));

beforeAll(async () => {
  t = await openTestDb("mc-site-reports-db-");
  process.env.REPORTS_DIR = join(root, "reports");
  sites = await import("@/lib/seo/sites");
  store = await import("@/lib/seo/reports/pdf/store");
}, 60_000);
afterAll(async () => {
  delete process.env.REPORTS_DIR;
  await t?.close();
  rmSync(root, { recursive: true, force: true });
});
afterEach(() => vi.restoreAllMocks());

const pdf = Buffer.from("%PDF-1.4 test");

describe("deleteSite et PDF de rapports", () => {
  it("supprime data/reports/<siteId> sans toucher aux autres sites", async () => {
    const a = await seedSite(t);
    const b = await seedSite(t, { domain: "autre.com", scopeValue: "autre.com" });
    const pa = (await store.writeReportPdf(a.id, "run1", pdf)).path;
    const pb = (await store.writeReportPdf(b.id, "run1", pdf)).path;
    await sites.deleteSite(a.id, { pauseMs: 0 });
    expect(existsSync(join(root, "reports", a.id))).toBe(false);
    expect(existsSync(pa)).toBe(false);
    expect(existsSync(pb)).toBe(true);
    expect(await t.db.prisma.site.findUnique({ where: { id: a.id } })).toBeNull();
  });

  it("un site sans dossier de PDF se supprime normalement", async () => {
    const a = await seedSite(t);
    await expect(sites.deleteSite(a.id, { pauseMs: 0 })).resolves.toBeUndefined();
  });

  it("une erreur disque sur le dossier ne fait pas échouer la suppression du site", async () => {
    const a = await seedSite(t);
    await store.writeReportPdf(a.id, "run1", pdf);
    fsFlags.failRm = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(store.deleteSiteReportsDir(a.id)).rejects.toThrow("EPERM");
      await expect(sites.deleteSite(a.id, { pauseMs: 0 })).resolves.toBeUndefined();
    } finally {
      fsFlags.failRm = false;
    }
    expect(await t.db.prisma.site.findUnique({ where: { id: a.id } })).toBeNull();
    expect(err).toHaveBeenCalled();
  });

  it("refuse un identifiant qui tente de sortir du dossier", async () => {
    const outside = join(root, "reports", "..", "secret");
    await expect(store.deleteSiteReportsDir("../secret")).rejects.toThrow(/invalide/);
    await expect(store.deleteSiteReportsDir("a/b")).rejects.toThrow(/invalide/);
    expect(existsSync(outside)).toBe(false);
  });
});
