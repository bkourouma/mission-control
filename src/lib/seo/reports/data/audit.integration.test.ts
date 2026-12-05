import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataBlock } from "../types";
import type { ResolveContext, ResolvedBlock } from "./types";

/**
 * Blocs « Audit technique » contre une VRAIE base SQLite temporaire (migrations réelles).
 * Période du rapport : septembre 2026 ; précédente : 2 août → 31 août. Instants à midi (heure locale).
 * Les modules sont importés APRÈS avoir fixé DATABASE_URL (sinon le client Prisma viserait la base locale).
 *
 * Site A : audit 1 (20 août), audit 2 (10 sept.), audit 3 (25 sept.) terminés ; un audit en échec (28 sept.) et un en cours
 * sont ignorés. Problèmes de l'audit 2 : X@P1, X@P3. Audit 3 : X@P1, Z@P1, X@P3, Y@P4 (donc Y@P4 et Z@P1 sont nouveaux).
 */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./audit");
let catalog: typeof import("@/lib/seo/audit/checks-catalog");
let X = "";
let Y = "";
let Z = "";

const PERIOD = { start: "2026-09-01", end: "2026-09-30" };
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12, 0, 0);
const ctxOf = (siteId: string): ResolveContext => ({ siteId, period: PERIOD, now: at(10, 5) });

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rep-audit-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./audit");
  catalog = await import("@/lib/seo/audit/checks-catalog");
  const pageChecks = catalog.AUDIT_CHECKS.filter((c) => c.scope === "page" && !c.informational);
  [X, Y, Z] = [pageChecks[0].id, pageChecks[1].id, pageChecks[2].id];
  for (const id of ["A", "B", "C", "D", "E", "F"]) await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com` } });

  type Audit = { id: string; siteId: string; status?: "SUCCESS" | "FAILED" | "RUNNING"; finishedAt?: Date; health?: number; e: number; w: number; n: number; pages: number; purged?: boolean };
  const audit = (a: Audit) =>
    db.prisma.siteAudit.create({
      data: {
        id: a.id,
        siteId: a.siteId,
        status: a.status ?? "SUCCESS",
        trigger: "SCHEDULED",
        startedAt: a.finishedAt ? new Date(a.finishedAt.getTime() - 3_600_000) : null,
        finishedAt: a.finishedAt ?? null,
        healthScore: a.health ?? null,
        errorCount: a.e,
        warningCount: a.w,
        noticeCount: a.n,
        pagesCrawled: a.pages,
        detailsPurgedAt: a.purged ? at(10, 1) : null,
      },
    });
  const issue = async (auditId: string, checkId: string, severity: string, url: string | null) => {
    let pageId: number | null = null;
    if (url) {
      const page = await db.prisma.auditPage.upsert({ where: { auditId_url: { auditId, url } }, create: { auditId, url }, update: {} });
      pageId = page.id;
    }
    await db.prisma.auditIssue.create({ data: { auditId, checkId, severity, pageId } });
  };

  await audit({ id: "a1", siteId: "A", finishedAt: at(8, 20), health: 70, e: 5, w: 10, n: 20, pages: 100 });
  await audit({ id: "a2", siteId: "A", finishedAt: at(9, 10), health: 80, e: 3, w: 8, n: 15, pages: 120 });
  await audit({ id: "a3", siteId: "A", finishedAt: at(9, 25), health: 85, e: 2, w: 1, n: 1, pages: 130 });
  await audit({ id: "a4", siteId: "A", status: "FAILED", finishedAt: at(9, 28), health: 10, e: 99, w: 99, n: 99, pages: 1 });
  await audit({ id: "a5", siteId: "A", status: "RUNNING", e: 0, w: 0, n: 0, pages: 0 });
  await issue("a1", X, "ERROR", "https://a.com/p1");
  await issue("a2", X, "ERROR", "https://a.com/p1");
  await issue("a2", X, "ERROR", "https://a.com/p3");
  await issue("a3", X, "ERROR", "https://a.com/p1");
  await issue("a3", Z, "NOTICE", "https://a.com/p1");
  await issue("a3", X, "ERROR", "https://a.com/p3");
  await issue("a3", Y, "WARNING", "https://a.com/p4");
  await audit({ id: "b1", siteId: "B", finishedAt: at(9, 26), health: 11, e: 77, w: 0, n: 0, pages: 9 });
  await issue("b1", X, "ERROR", "https://b.com/secret-page");
  await audit({ id: "c1", siteId: "C", finishedAt: at(9, 10), health: 60, e: 4, w: 3, n: 2, pages: 50, purged: true });
  await audit({ id: "f1", siteId: "F", finishedAt: at(10, 5), health: 90, e: 1, w: 2, n: 3, pages: 40 }); // juste après la période
  await issue("f1", X, "ERROR", "https://f.com/p1");
  await audit({ id: "d0", siteId: "D", finishedAt: at(7, 1), health: 55, e: 1, w: 1, n: 1, pages: 10 }); // avant la période
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const metric = (measure: string, compare = true): DataBlock => ({ type: "metric", id: "m", source: "audit", period: "report", measure, compare });
const asType = <T extends ResolvedBlock["type"]>(b: ResolvedBlock, type: T) => {
  expect(b.type).toBe(type);
  return b as Extract<ResolvedBlock, { type: T }>;
};

describe("audit : nombres", () => {
  it("score de santé : audit le plus récent de la période, comparé à celui de la période précédente", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("health_score"), ctxOf("A")), "metric");
    expect([m.value, m.previous, m.change?.abs, m.change?.good]).toEqual([85, 70, 15, true]);
    expect(m.note).toBeNull();
  });

  it("compteurs : erreurs (moins = mieux), total, pages explorées", async () => {
    const errors = asType(await mod.resolveAuditBlock(metric("errors"), ctxOf("A")), "metric");
    expect([errors.value, errors.previous, errors.change?.good]).toEqual([2, 5, true]);
    const issues = asType(await mod.resolveAuditBlock(metric("issues"), ctxOf("A")), "metric");
    expect([issues.value, issues.previous]).toEqual([4, 35]);
    const pages = asType(await mod.resolveAuditBlock(metric("pages_crawled"), ctxOf("A")), "metric");
    expect([pages.value, pages.previous]).toEqual([130, 100]);
  });

  it("nouveaux problèmes : comparés à l'audit précédent, null sans audit précédent", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("new_issues"), ctxOf("A")), "metric");
    expect(m.value).toBe(2); // Y@P4 et Z@P1
    expect(m.previous).toBeNull(); // l'audit du 20 août n'a pas de précédent
    expect(m.change).toBeNull();
  });

  it("les audits en échec ou en cours sont ignorés", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("errors", false), ctxOf("A")), "metric");
    expect(m.value).toBe(2); // pas 99
  });

  it("dernier audit avant la période : valeur reprise avec une note", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("health_score", false), ctxOf("D")), "metric");
    expect(m.value).toBe(55);
    expect(m.note).toBe("Dernier audit : 1 juil. 2026 (hors période)");
  });

  it("audit terminé après la fin de la période : repris, avec la légende « hors période »", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("notices"), ctxOf("F")), "metric");
    expect([m.value, m.previous, m.change]).toEqual([3, null, null]);
    expect(m.note).toBe("Dernier audit : 5 oct. 2026 (hors période)");
    const t = asType(await mod.resolveAuditBlock({ type: "table", id: "t", source: "audit", period: "report", dimension: "severity", measures: ["issues"], sortDir: "desc", limit: 5 }, ctxOf("F")), "table");
    expect(t.rows.map((r) => r.label)).toContain("Remarque");
    expect(t.note).toBe("Dernier audit : 5 oct. 2026 (hors période)");
    const byDate = asType(await mod.resolveAuditBlock({ type: "table", id: "t", source: "audit", period: "report", dimension: "date", measures: ["health_score"], sortDir: "desc", limit: 5 }, ctxOf("F")), "table");
    expect([byDate.rows.length, byDate.note]).toEqual([1, "Dernier audit : 5 oct. 2026 (hors période)"]);
    const line = asType(await mod.resolveAuditBlock({ type: "line", id: "l", source: "audit", period: "report", measures: ["health_score"], compare: false }, ctxOf("F")), "line");
    expect([line.series[0].points.length, line.note]).toEqual([1, "Dernier audit : 5 oct. 2026 (hors période)"]);
  });

  it("l'audit hors période n'est pas pris pour sa propre comparaison", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("health_score"), ctxOf("F")), "metric");
    expect([m.value, m.previous]).toEqual([90, null]);
  });

  it("le libellé de la mesure des remarques est « Remarques »", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("notices"), ctxOf("A")), "metric");
    expect(m.column.label).toBe("Remarques");
  });

  it("aucun audit : null et note standard", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("health_score"), ctxOf("C")), "metric");
    expect(m.value).toBe(60); // C a un audit (purgé) : le compteur reste
    const e = asType(await mod.resolveAuditBlock(metric("health_score"), ctxOf("E")), "metric");
    expect([e.value, e.previous, e.note]).toEqual([null, null, "Aucune donnée d'audit technique sur cette période."]);
  });

  it("isolation par site", async () => {
    const b = asType(await mod.resolveAuditBlock(metric("errors", false), ctxOf("B")), "metric");
    expect(b.value).toBe(77);
    const a = asType(await mod.resolveAuditBlock(metric("errors", false), ctxOf("A")), "metric");
    expect(a.value).toBe(2);
  });
});

describe("audit : courbe et tableaux", () => {
  it("courbe : un point par audit terminé de la période, précédente en regard", async () => {
    const block: DataBlock = { type: "line", id: "l", source: "audit", period: "report", measures: ["health_score", "errors"], compare: true };
    const line = asType(await mod.resolveAuditBlock(block, ctxOf("A")), "line");
    expect(line.series[0].points).toEqual([
      { date: "2026-09-10", value: 80 },
      { date: "2026-09-25", value: 85 },
    ]);
    expect(line.series[1].points.map((p) => p.value)).toEqual([3, 2]);
    expect(line.series[0].previousPoints).toEqual([{ date: "2026-08-20", value: 70 }]);
  });

  it("tableau par audit (date) trié et limité", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "audit", period: "report", dimension: "date", measures: ["health_score", "new_issues"], sortBy: "health_score", sortDir: "desc", limit: 1 };
    const t = asType(await mod.resolveAuditBlock(block, ctxOf("A")), "table");
    expect(t.rows).toEqual([{ label: "25 sept. 2026", values: [85, 2] }]);
  });

  it("tableau par sévérité (compteurs de l'audit retenu)", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "audit", period: "report", dimension: "severity", measures: ["errors", "issues"], sortDir: "desc", limit: 10 };
    const t = asType(await mod.resolveAuditBlock(block, ctxOf("A")), "table");
    expect(t.rows).toEqual([
      { label: "Erreur", values: [2, 2] },
      { label: "Avertissement", values: [0, 1] },
      { label: "Remarque", values: [0, 1] },
    ].sort((a, b) => b.values[0]! - a.values[0]! || a.label.localeCompare(b.label, "fr")));
  });

  it("tableau par contrôle : libellés du catalogue, tri par nombre de problèmes", async () => {
    const block: DataBlock = { type: "table", id: "t", source: "audit", period: "report", dimension: "check", measures: ["issues", "new_issues"], sortDir: "desc", limit: 2 };
    const t = asType(await mod.resolveAuditBlock(block, ctxOf("A")), "table");
    expect(t.rows[0]).toEqual({ label: catalog.getCheck(X)?.label, values: [2, 0] });
    expect(t.rows).toHaveLength(2);
  });

  it("barres par page : les pages avec le plus de problèmes", async () => {
    const block: DataBlock = { type: "bar", id: "b", source: "audit", period: "report", measure: "issues", dimension: "page", limit: 2 };
    const bar = asType(await mod.resolveAuditBlock(block, ctxOf("A")), "bar");
    expect(bar.items).toEqual([
      { label: "https://a.com/p1", value: 2 },
      { label: "https://a.com/p3", value: 1 },
    ]);
    expect(JSON.stringify(bar)).not.toContain("secret-page");
  });

  it("anneau par contrôle avec « Autres »", async () => {
    const block: DataBlock = { type: "donut", id: "d", source: "audit", period: "report", measure: "issues", dimension: "check", limit: 2 };
    const d = asType(await mod.resolveAuditBlock(block, ctxOf("A")), "donut");
    expect(d.items).toEqual([
      { label: catalog.getCheck(X)?.label, value: 2 },
      { label: "Autres", value: 2 },
    ]);
    expect(d.total).toBe(4);
  });

  it("mesure sans sens par groupe : valeurs nulles et note", async () => {
    const block: DataBlock = { type: "donut", id: "d", source: "audit", period: "report", measure: "pages_crawled", dimension: "check", limit: 4 };
    const d = asType(await mod.resolveAuditBlock(block, ctxOf("A")), "donut");
    expect(d.items).toEqual([]);
    expect(d.note).toContain("ne se répartit pas");
  });

  it("audit purgé : compteurs conservés, dimensions détaillées vides avec note", async () => {
    const m = asType(await mod.resolveAuditBlock(metric("errors", false), ctxOf("C")), "metric");
    expect(m.value).toBe(4);
    const table = asType(await mod.resolveAuditBlock({ type: "table", id: "t", source: "audit", period: "report", dimension: "check", measures: ["issues"], sortDir: "desc", limit: 5 }, ctxOf("C")), "table");
    expect(table.rows).toEqual([]);
    expect(table.note).toContain("n'est plus conservé");
    const sev = asType(await mod.resolveAuditBlock({ type: "table", id: "t", source: "audit", period: "report", dimension: "severity", measures: ["issues"], sortDir: "desc", limit: 5 }, ctxOf("C")), "table");
    expect(sev.rows[0]).toEqual({ label: "Erreur", values: [4] });
    const nm = asType(await mod.resolveAuditBlock(metric("new_issues"), ctxOf("C")), "metric");
    expect(nm.value).toBeNull();
  });

  it("sans audit : listes vides et note", async () => {
    const t = asType(await mod.resolveAuditBlock({ type: "table", id: "t", source: "audit", period: "report", dimension: "page", measures: ["issues"], sortDir: "desc", limit: 5 }, ctxOf("E")), "table");
    expect([t.rows, t.note]).toEqual([[], "Aucune donnée d'audit technique sur cette période."]);
    const line = asType(await mod.resolveAuditBlock({ type: "line", id: "l", source: "audit", period: "report", measures: ["health_score"], compare: false }, ctxOf("E")), "line");
    expect([line.series[0].points, line.note]).toEqual([[], "Aucune donnée d'audit technique sur cette période."]);
  });
});

describe("audit : fonctions pures", () => {
  const row = (finishedAt: Date) => ({ id: "x", finishedAt, healthScore: null, errorCount: 1, warningCount: 2, noticeCount: 3, pagesCrawled: 4, detailsPurgedAt: null });

  it("compteurs : score absent = null, total = somme", () => {
    expect(mod.auditCounter(row(at(9, 1)), "health_score")).toBeNull();
    expect(mod.auditCounter(row(at(9, 1)), "issues")).toBe(6);
    expect(mod.auditCounter(row(at(9, 1)), "new_issues")).toBeNull();
  });

  it("libellés : l'heure s'ajoute quand deux audits tombent le même jour", () => {
    const a = new Date(2026, 8, 10, 8, 5);
    const b = new Date(2026, 8, 10, 17, 30);
    expect(mod.auditLabels([row(a), row(b), row(at(9, 12))])).toEqual(["10 sept. 2026 08:05", "10 sept. 2026 17:30", "12 sept. 2026"]);
  });

  it("répartition par sévérité", () => {
    expect(mod.severityValues({ ERROR: 2, NOTICE: 1, AUTRE: 3 })).toEqual({ errors: 2, warnings: 0, notices: 1, issues: 6 });
  });
});
