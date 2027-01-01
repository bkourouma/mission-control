import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import type { PreflightReport } from "./types";

/**
 * Tests d'intégration SQLite de `evaluatePublicationBlockers` (lecture seule Prisma, zéro appel réseau/DataForSEO).
 */

let dir: string;
let db: typeof import("@/lib/db");
let blockersMod: typeof import("./blockers");

beforeAll(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Appel réseau interdit dans blockers.integration.test.ts"); }));
  dir = mkdtempSync(join(tmpdir(), "mc-pub-blockers-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(
    process.execPath,
    [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  db = await import("@/lib/db");
  blockersMod = await import("./blockers");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.auditStructuredIssue.deleteMany();
  await db.prisma.auditIssue.deleteMany();
  await db.prisma.auditPage.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.test") =>
  db.prisma.site.create({ data: { name: "Exemple", domain, scopeValue: domain } });

const mkAudit = (
  siteId: string,
  over: { status?: "SUCCESS" | "FAILED" | "RUNNING"; startedAt?: Date; detailsPurgedAt?: Date | null } = {},
) =>
  db.prisma.siteAudit.create({
    data: {
      siteId,
      status: over.status ?? "SUCCESS",
      trigger: "MANUAL",
      startedAt: over.startedAt ?? new Date("2026-12-30T10:00:00.000Z"),
      finishedAt: (over.status ?? "SUCCESS") === "SUCCESS" ? new Date("2026-12-30T10:05:00.000Z") : null,
      detailsPurgedAt: over.detailsPurgedAt ?? null,
    },
  });

function greenPreflight(url = "https://exemple.test/tarifs"): PreflightReport {
  return {
    url,
    checkedAt: "2026-12-31T10:00:00.000Z",
    passed: true,
    httpStatus: 200,
    checks: [
      { id: "http_status", status: "pass", message: "La page répond HTTP 200." },
      { id: "noindex_meta", status: "pass", message: "OK" },
      { id: "noindex_header", status: "pass", message: "OK" },
      { id: "canonical", status: "pass", message: "OK" },
      { id: "sitemap", status: "pass", message: "OK" },
      { id: "internal_links", status: "pass", message: "OK" },
      { id: "hreflang", status: "skipped", message: "Aucune balise hreflang." },
    ],
    summary: { errors: 0, warnings: 0, passed: 6 },
  };
}

function redPreflight(url = "https://exemple.test/tarifs"): PreflightReport {
  return {
    url,
    checkedAt: "2026-12-31T10:00:00.000Z",
    passed: false,
    httpStatus: 200,
    checks: [
      { id: "http_status", status: "pass", message: "La page répond HTTP 200." },
      { id: "noindex_meta", status: "error", message: "La balise meta robots interdit l'indexation." },
      { id: "noindex_header", status: "pass", message: "OK" },
      { id: "canonical", status: "warn", message: "Canonique différente." },
      { id: "sitemap", status: "pass", message: "OK" },
      { id: "internal_links", status: "pass", message: "OK" },
      { id: "hreflang", status: "skipped", message: "Aucune balise hreflang." },
    ],
    summary: { errors: 1, warnings: 1, passed: 4 },
  };
}

describe("evaluatePublicationBlockers (SQLite)", () => {
  it("lève 404 pour un site inconnu et renvoie un rapport vide si aucun problème ouvert", async () => {
    await expect(blockersMod.evaluatePublicationBlockers("inconnu", "https://exemple.test/tarifs")).rejects.toThrow(HttpError);
    const site = await mkSite();
    const res = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs");
    expect(res).toEqual({ blocked: false, blockers: [], warnings: [], resolvedByPr: [] });
  });

  it("bloque sur AuditIssue ERROR du dernier audit SUCCESS non purgé (page + scope site) et ignore anciens audits / FAILED / purgés", async () => {
    const site = await mkSite();

    // Ancien audit SUCCESS avec erreur (doit être ignoré car un plus récent existe)
    const oldAudit = await mkAudit(site.id, { startedAt: new Date("2026-12-20T10:00:00.000Z") });
    const oldPage = await db.prisma.auditPage.create({ data: { auditId: oldAudit.id, url: "https://exemple.test/tarifs", statusCode: 404 } });
    await db.prisma.auditIssue.create({ data: { auditId: oldAudit.id, pageId: oldPage.id, checkId: "page-http-4xx", severity: "ERROR" } });

    // Dernier audit SUCCESS non purgé : erreur sur /tarifs (variante www + slash) + erreur site robots-blocks-all + warning
    const latestSuccess = await mkAudit(site.id, { startedAt: new Date("2026-12-28T10:00:00.000Z") });
    const pageTarifs = await db.prisma.auditPage.create({ data: { auditId: latestSuccess.id, url: "https://www.exemple.test/tarifs/", statusCode: 200 } });
    const pageAutre = await db.prisma.auditPage.create({ data: { auditId: latestSuccess.id, url: "https://exemple.test/autre", statusCode: 500 } });
    await db.prisma.auditIssue.createMany({
      data: [
        { auditId: latestSuccess.id, pageId: pageTarifs.id, checkId: "canonical-to-noindex", severity: "ERROR" },
        { auditId: latestSuccess.id, pageId: pageTarifs.id, checkId: "description-missing", severity: "WARNING" },
        { auditId: latestSuccess.id, pageId: pageAutre.id, checkId: "page-http-5xx", severity: "ERROR" },
        { auditId: latestSuccess.id, pageId: null, checkId: "robots-blocks-all", severity: "ERROR" },
      ],
    });

    // Audit plus récent mais FAILED -> doit être ignoré
    const failedAudit = await mkAudit(site.id, { status: "FAILED", startedAt: new Date("2026-12-29T10:00:00.000Z") });
    const failedPage = await db.prisma.auditPage.create({ data: { auditId: failedAudit.id, url: "https://exemple.test/tarifs", statusCode: 500 } });
    await db.prisma.auditIssue.create({ data: { auditId: failedAudit.id, pageId: failedPage.id, checkId: "page-http-5xx", severity: "ERROR" } });

    // Audit encore plus récent mais purgé -> doit être ignoré
    await mkAudit(site.id, {
      status: "SUCCESS",
      startedAt: new Date("2026-12-30T10:00:00.000Z"),
      detailsPurgedAt: new Date("2026-12-30T12:00:00.000Z"),
    });

    const report = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs");
    expect(report.blocked).toBe(true);
    expect(report.blockers.map((b) => [b.source, b.code])).toEqual([
      ["audit_issue", "canonical-to-noindex"],
      ["audit_issue", "robots-blocks-all"],
    ]);
    expect(report.warnings.map((w) => [w.source, w.code])).toEqual([["audit_issue", "description-missing"]]);
    expect(report.resolvedByPr).toEqual([]);
  });

  it("bloque sur AuditStructuredIssue error sur targetUrl et place warning dans warnings", async () => {
    const site = await mkSite();
    const audit = await mkAudit(site.id);
    const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://exemple.test/produit", statusCode: 200 } });
    await db.prisma.auditStructuredIssue.createMany({
      data: [
        {
          auditId: audit.id,
          pageId: page.id,
          type: "Product",
          property: "offers",
          severity: "error",
          code: "required-missing",
          syntax: "jsonld",
          message: "La propriété requise « offers » est absente sur Product.",
        },
        {
          auditId: audit.id,
          pageId: page.id,
          type: "Product",
          property: "brand",
          severity: "warning",
          code: "recommended-missing",
          syntax: "jsonld",
          message: "La propriété recommandée « brand » est absente.",
        },
      ],
    });

    const report = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/produit/");
    expect(report.blocked).toBe(true);
    expect(report.blockers).toEqual([
      {
        source: "structured_issue",
        severity: "error",
        code: "required-missing",
        message: "La propriété requise « offers » est absente sur Product.",
        pageUrl: "https://exemple.test/produit",
      },
    ]);
    expect(report.warnings).toHaveLength(1);
    expect(report.warnings[0]).toMatchObject({ source: "structured_issue", severity: "warning", code: "recommended-missing" });
  });

  it("bloque sur SeoAlert OPEN/SEEN (page_error, new_blocking_issue) et ignore RESOLVED, position_drop et autres pages", async () => {
    const site = await mkSite();
    const otherSite = await mkSite("autre.test");

    await db.prisma.seoAlert.createMany({
      data: [
        {
          siteId: site.id,
          kind: "page_error",
          dedupKey: "k-page-error-open",
          subject: "https://exemple.test/tarifs",
          title: "Page en erreur : /tarifs (HTTP 500)",
          detail: JSON.stringify({ page: "https://exemple.test/tarifs", after: 500 }),
          severity: "critical",
          status: "OPEN",
        },
        {
          siteId: site.id,
          kind: "new_blocking_issue",
          dedupKey: "k-blocking-seen",
          subject: "internal-link-broken",
          title: "Nouveau problème bloquant : Liens internes cassés (1 page touchée)",
          detail: JSON.stringify({ items: [{ label: "https://www.exemple.test/tarifs/" }] }),
          severity: "warning",
          status: "SEEN",
        },
        {
          siteId: site.id,
          kind: "new_blocking_issue",
          dedupKey: "k-site-wide",
          subject: "robots-blocks-all",
          title: "Nouveau problème bloquant : Robots.txt bloque tout le site",
          detail: JSON.stringify({ note: "Problème touchant l'ensemble du site." }),
          severity: "critical",
          status: "OPEN",
        },
        // Doivent être ignorées :
        {
          siteId: site.id,
          kind: "page_error",
          dedupKey: "k-resolved",
          subject: "https://exemple.test/tarifs",
          title: "Ancienne erreur résolue",
          detail: JSON.stringify({ page: "https://exemple.test/tarifs" }),
          status: "RESOLVED",
        },
        {
          siteId: site.id,
          kind: "position_drop",
          dedupKey: "k-pos-drop",
          subject: "logiciel clinique",
          title: "Chute de position",
          detail: JSON.stringify({ page: "https://exemple.test/tarifs" }),
          status: "OPEN",
        },
        {
          siteId: site.id,
          kind: "page_error",
          dedupKey: "k-other-page",
          subject: "https://exemple.test/autre-page",
          title: "Autre page en erreur",
          detail: JSON.stringify({ page: "https://exemple.test/autre-page" }),
          status: "OPEN",
        },
        {
          siteId: otherSite.id,
          kind: "new_blocking_issue",
          dedupKey: "k-other-site",
          subject: "robots-blocks-all",
          title: "Autre site bloqué",
          detail: "{}",
          status: "OPEN",
        },
      ],
    });

    const report = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs");
    expect(report.blocked).toBe(true);
    expect(report.blockers.map((b) => [b.source, b.code])).toEqual([
      ["seo_alert", "page_error"],
      ["seo_alert", "new_blocking_issue:internal-link-broken"],
      ["seo_alert", "new_blocking_issue:robots-blocks-all"],
    ]);
  });

  it("gère l'exception PR correctrice (fixesCheckIds -> resolvedByPr, décision sur preflight vert vs rouge)", async () => {
    const site = await mkSite();
    const audit = await mkAudit(site.id);
    const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://exemple.test/tarifs", statusCode: 200 } });
    await db.prisma.auditIssue.create({
      data: { auditId: audit.id, pageId: page.id, checkId: "canonical-to-noindex", severity: "ERROR" },
    });
    await db.prisma.seoAlert.create({
      data: {
        siteId: site.id,
        kind: "new_blocking_issue",
        dedupKey: "k-canon-alert",
        subject: "canonical-to-noindex",
        title: "Nouveau problème bloquant : Canoniques vers une page en noindex",
        detail: JSON.stringify({ items: [{ label: "https://exemple.test/tarifs" }] }),
        status: "OPEN",
      },
    });

    // 1. PR correctrice avec fixesCheckIds + preflight vert => débloqué, constats prod dans resolvedByPr
    const green = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", {
      fixesCheckIds: ["canonical-to-noindex"],
      preflight: greenPreflight(),
    });
    expect(green.blocked).toBe(false);
    expect(green.blockers).toEqual([]);
    expect(green.resolvedByPr).toHaveLength(2);
    expect(green.resolvedByPr.every((i) => i.ignoredByFix === true)).toBe(true);

    // 2. Même PR correctrice mais preflight rouge => toujours bloqué par le preflight
    const red = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", {
      fixesCheckIds: ["canonical-to-noindex"],
      preflight: redPreflight(),
    });
    expect(red.blocked).toBe(true);
    expect(red.resolvedByPr).toHaveLength(2);
    expect(red.blockers).toEqual([
      {
        source: "preflight",
        severity: "error",
        code: "noindex_meta",
        message: "La balise meta robots interdit l'indexation.",
        pageUrl: "https://exemple.test/tarifs",
      },
    ]);
    expect(red.warnings).toEqual([
      {
        source: "preflight",
        severity: "warning",
        code: "canonical",
        message: "Canonique différente.",
        pageUrl: "https://exemple.test/tarifs",
      },
    ]);

    // 3. Un autre AuditIssue non ciblé par fixesCheckIds reste bloquant
    await db.prisma.auditIssue.create({
      data: { auditId: audit.id, pageId: page.id, checkId: "title-missing", severity: "ERROR" },
    });
    const partialFix = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", {
      fixesCheckIds: ["canonical-to-noindex"],
      preflight: greenPreflight(),
    });
    expect(partialFix.blocked).toBe(true);
    expect(partialFix.blockers.map((b) => b.code)).toEqual(["title-missing"]);

    // 4. recommendationSource === "AUDIT" + preflight vert résout les vieux constats d'audit de la page
    const auditSource = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", {
      recommendationSource: "AUDIT",
      preflight: greenPreflight(),
    });
    expect(auditSource.blocked).toBe(false);
    expect(auditSource.resolvedByPr.length).toBeGreaterThanOrEqual(2);

    // Invariance : lecture seule stricte (0 écriture DataForSeoSpend)
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });
});
