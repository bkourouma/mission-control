/**
 * Aides de test à base SQLite temporaire pour le moteur de contrôles (jamais importé hors des fichiers de test).
 * Même méthode que checks-run.integration.test.ts : migrations réelles dans un dossier temporaire.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeAuditPage } from "./checks-logic-codec";
import { makePage } from "./checks-logic-testkit";
import type { PageRow } from "./checks-logic-types";
import type { AuditLinkData, AuditSiteFacts } from "./types";

export type TestDb = {
  db: typeof import("@/lib/db");
  dir: string;
  close: () => Promise<void>;
};

/** Crée la base temporaire (à appeler dans beforeAll avec un délai de 60 s) ; `close` à appeler dans afterAll. */
export async function openTestDb(prefix = "mc-audit-"): Promise<TestDb> {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const url = "file:" + join(dir, "test.db").split(String.fromCharCode(92)).join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  const db = await import("@/lib/db");
  return {
    db,
    dir,
    close: async () => {
      await db.prisma.$disconnect();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export async function seedSite(t: TestDb, over: Record<string, unknown> = {}) {
  return t.db.prisma.site.create({ data: { name: "Test", domain: "exemple.com", scopeValue: "exemple.com", ...over } });
}

export async function seedAudit(t: TestDb, siteId: string, over: Record<string, unknown> = {}) {
  return t.db.prisma.siteAudit.create({
    data: { siteId, trigger: "MANUAL", status: "RUNNING", startedAt: new Date(), ...over },
  });
}

/** Écrit les facts du site (AuditSiteFacts) dans l'audit ; les dates sont sérialisées en ISO. */
export async function seedSiteFacts(t: TestDb, auditId: string, facts: AuditSiteFacts) {
  await t.db.prisma.siteAudit.update({ where: { id: auditId }, data: { siteFacts: JSON.stringify(facts) } });
}

/**
 * Insère des pages (cas sain de makePage + surcharges) et renvoie la table url -> id.
 * Si `url` manque, il vaut https://exemple.com/p<i>. `contentHash` et `canonical` suivent l'URL sauf surcharge.
 */
export async function seedPages(t: TestDb, auditId: string, pages: Partial<PageRow>[]): Promise<Map<string, number>> {
  const rows = pages.map((p, i) => {
    const url = p.url ?? `https://exemple.com/p${i}`;
    const full = makePage({ ...p, url, canonical: p.canonical === undefined ? url : p.canonical, contentHash: p.contentHash === undefined ? `hash-${url}` : p.contentHash });
    return encodeAuditPage(auditId, full);
  });
  for (let i = 0; i < rows.length; i += 500) await t.db.prisma.auditPage.createMany({ data: rows.slice(i, i + 500) });
  const found = await t.db.prisma.auditPage.findMany({ where: { auditId }, select: { id: true, url: true } });
  return new Map(found.map((r) => [r.url, r.id]));
}

/** Insère des liens (les pages sont désignées par URL ; `toPageUrl` renseigne toPageId). */
export async function seedLinks(t: TestDb, auditId: string, ids: Map<string, number>, links: Partial<AuditLinkData>[]): Promise<void> {
  const rows = links.map((l) => {
    const fromPageId = ids.get(l.fromUrl ?? "");
    if (fromPageId == null) throw new Error(`Page source inconnue : ${l.fromUrl}`);
    const toUrl = l.toUrl ?? l.toPageUrl ?? "";
    const toPageId = l.toPageUrl ? (ids.get(l.toPageUrl) ?? null) : null;
    return { auditId, fromPageId, toUrl, toPageId, isInternal: l.isInternal ?? true, nofollow: l.nofollow ?? false, anchor: l.anchor === undefined ? "ancre" : l.anchor, toStatus: l.toStatus === undefined ? 200 : l.toStatus };
  });
  for (let i = 0; i < rows.length; i += 500) await t.db.prisma.auditLink.createMany({ data: rows.slice(i, i + 500) });
}

/** Vide toutes les tables d'audit et les sites (entre deux tests). */
export async function resetAuditTables(t: TestDb): Promise<void> {
  const p = t.db.prisma;
  await p.auditIssue.deleteMany();
  await p.auditLink.deleteMany();
  await p.auditPage.deleteMany();
  await p.pageSpeedMeasure.deleteMany();
  await p.siteCustomCheck.deleteMany();
  await p.siteCheckOverride.deleteMany();
  await p.siteAudit.deleteMany();
  await p.site.deleteMany();
}
