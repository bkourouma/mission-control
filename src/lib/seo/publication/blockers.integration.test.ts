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
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

/** Horloge des tests : tous les audits semés par défaut ont moins de 14 jours. */
const NOW = new Date("2026-12-31T12:00:00.000Z");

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
      finishedAt: (over.status ?? "SUCCESS") === "SUCCESS" ? (over.startedAt ?? new Date("2026-12-30T10:05:00.000Z")) : null,
      detailsPurgedAt: over.detailsPurgedAt ?? null,
    },
  });

function greenPreflight(url = "https://exemple.test/tarifs"): PreflightReport {
  return {
    url,
    checkedAt: "2026-12-31T10:00:00.000Z",
    passed: true,
    inconclusive: false,
    httpStatus: 200,
    checks: [
      { id: "http_status", status: "pass", message: "La page répond HTTP 200." },
      { id: "noindex_meta", status: "pass", message: "OK" },
      { id: "noindex_header", status: "pass", message: "OK" },
      { id: "robots_txt", status: "pass", message: "OK", details: { blocksAll: false } },
      { id: "canonical", status: "pass", message: "OK" },
      { id: "sitemap", status: "pass", message: "OK" },
      { id: "internal_links", status: "pass", message: "OK" },
      { id: "hreflang", status: "skipped", message: "Aucune balise hreflang." },
    ],
    summary: { errors: 0, warnings: 0, passed: 7 },
  };
}

function redPreflight(url = "https://exemple.test/tarifs"): PreflightReport {
  return {
    url,
    checkedAt: "2026-12-31T10:00:00.000Z",
    passed: false,
    inconclusive: false,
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
    const res = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", { now: NOW });
    expect(res).toEqual({ blocked: false, inconclusive: false, blockers: [], warnings: [], resolvedByPr: [] });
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

    const report = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", { now: NOW });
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

    const report = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/produit/", { now: NOW });
    expect(report.blocked).toBe(true);
    expect(report.blockers).toEqual([
      {
        source: "structured_issue",
        severity: "error",
        code: "required-missing",
        message: "La propriété requise « offers » est absente sur Product.",
        pageUrl: "https://exemple.test/produit",
        observedAt: "2026-12-30T10:05:00.000Z",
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

    const report = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", { now: NOW });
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
      now: NOW,
      fixesCheckIds: ["canonical-to-noindex"],
      preflight: greenPreflight(),
    });
    expect(green.blocked).toBe(false);
    expect(green.blockers).toEqual([]);
    expect(green.resolvedByPr).toHaveLength(2);
    expect(green.resolvedByPr.every((i) => i.ignoredByFix === true)).toBe(true);

    // 2. Même PR correctrice mais preflight rouge => toujours bloqué par le preflight
    const red = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", {
      now: NOW,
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
      now: NOW,
      fixesCheckIds: ["canonical-to-noindex"],
      preflight: greenPreflight(),
    });
    expect(partialFix.blocked).toBe(true);
    expect(partialFix.blockers.map((b) => b.code)).toEqual(["title-missing"]);

    // 4. recommendationSource === "AUDIT" sans fixesCheckIds : seul le constat réellement refait par le preflight est levé
    const auditSource = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", {
      now: NOW,
      recommendationSource: "AUDIT",
      preflight: greenPreflight(),
    });
    expect(auditSource.blocked).toBe(true);
    expect(auditSource.blockers.map((b) => b.code)).toEqual(["title-missing"]);
    expect(auditSource.resolvedByPr.map((b) => b.code)).toEqual(["canonical-to-noindex", "new_blocking_issue:canonical-to-noindex"]);

    // 5. Sans rapport preflight, rien n'est levé
    const withoutPreflight = await blockersMod.evaluatePublicationBlockers(site.id, "https://exemple.test/tarifs", {
      now: NOW,
      recommendationSource: "AUDIT",
    });
    expect(withoutPreflight.blockers).toHaveLength(3);

    // Invariance : lecture seule stricte (0 écriture DataForSeoSpend)
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
  });

  const TARGET = "https://exemple.test/tarifs";
  const evaluate = (siteId: string, opts: Parameters<typeof blockersMod.evaluatePublicationBlockers>[2] = {}) =>
    blockersMod.evaluatePublicationBlockers(siteId, TARGET, { now: NOW, ...opts });
  async function seedIssues(siteId: string, checkIds: string[], startedAt?: Date) {
    const audit = await mkAudit(siteId, { startedAt });
    const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: TARGET, statusCode: 200 } });
    await db.prisma.auditIssue.createMany({
      data: checkIds.map((checkId) => ({
        auditId: audit.id,
        pageId: checkId === "robots-blocks-all" ? null : page.id,
        checkId,
        severity: "ERROR" as const,
      })),
    });
    return { audit, page };
  }

  it("constat d'audit que le preflight vient de refaire : avertissement si bon, blocage si le contrôle est incomplet, absent ou d'une autre page", async () => {
    const site = await mkSite();
    await seedIssues(site.id, ["internal-link-broken", "robots-blocks-all", "mixed-content"]);

    const green = await evaluate(site.id, { preflight: greenPreflight() });
    expect(green.blockers.map((b) => b.code)).toEqual(["mixed-content"]); // jamais refait par le preflight
    expect(green.warnings.map((w) => w.code).sort()).toEqual(["internal-link-broken", "robots-blocks-all"]);
    expect(green.resolvedByPr).toEqual([]);

    const partial = greenPreflight();
    partial.checks = partial.checks.map((c) =>
      c.id === "internal_links" ? { ...c, details: { truncated: true } } : c.id === "robots_txt" ? { ...c, details: { blocksAll: true } } : c,
    );
    expect((await evaluate(site.id, { preflight: partial })).blockers).toHaveLength(3);

    const otherPage = await evaluate(site.id, { preflight: greenPreflight("https://exemple.test/contact") });
    expect(otherPage.blockers).toHaveLength(3);
  });

  it("audit de plus de 14 jours : date exposée, ses constats et alertes avertissent sans bloquer ; à 14 jours, ils bloquent encore", async () => {
    const site = await mkSite();
    const { audit, page } = await seedIssues(site.id, ["title-missing"], new Date("2026-12-16T12:00:00.000Z"));
    await db.prisma.auditStructuredIssue.create({
      data: { auditId: audit.id, pageId: page.id, type: "Product", severity: "error", code: "required-missing:Product.name", message: "Nom absent." },
    });
    await db.prisma.seoAlert.create({
      data: {
        siteId: site.id,
        kind: "new_blocking_issue",
        dedupKey: "k-stale",
        subject: "title-missing",
        title: "Nouveau problème bloquant : Titres absents",
        detail: JSON.stringify({ items: [{ label: TARGET }] }),
        lastSeenAt: NOW, // rafraîchie par le moteur d'alertes, alors que l'audit, lui, a vieilli
      },
    });

    const limit = await evaluate(site.id); // 15 jours
    expect(limit.audit).toEqual({ date: "2026-12-16T12:00:00.000Z", ageDays: 15, stale: true });
    expect(limit.blocked).toBe(false);
    expect(limit.warnings).toHaveLength(3);
    for (const w of limit.warnings) {
      expect(w).toMatchObject({ severity: "warning", observedAt: "2026-12-16T12:00:00.000Z" });
      expect(w.message).toMatch(/relevé le 16\/12\/2026, il y a plus de 14 jours, à revérifier/);
    }

    const fresh = await evaluate(site.id, { now: new Date("2026-12-30T12:00:00.000Z") }); // 14 jours juste
    expect(fresh.audit?.stale).toBe(false);
    expect(fresh.blockers).toHaveLength(3);
  });

  it("page_error : levée seulement si la PR la déclare ET qu'un contrôle le confirme", async () => {
    const site = await mkSite();
    await seedIssues(site.id, ["page-http-4xx"]);
    await db.prisma.seoAlert.create({
      data: {
        siteId: site.id,
        kind: "page_error",
        dedupKey: "k-404",
        subject: TARGET,
        title: "Page en erreur : /tarifs (HTTP 404)",
        detail: JSON.stringify({ page: TARGET, after: 404 }),
      },
    });
    const notFound = greenPreflight();
    notFound.checks = notFound.checks.map((c) => (c.id === "http_status" ? { ...c, status: "error" } : c));
    const codes = (r: { blockers: Array<{ code: string }> }) => r.blockers.map((b) => b.code);

    // Non déclarée : l'alerte bloque, même si la page répond à cet instant.
    expect(codes(await evaluate(site.id, { preflight: greenPreflight(), previewValidated: true }))).toContain("page_error");
    // Déclarée, sans contrôle, ou contrôlée en production où la page est encore cassée : elle bloque.
    expect(codes(await evaluate(site.id, { fixesCheckIds: ["page_error"] }))).toEqual(["page-http-4xx", "page_error"]);
    expect(codes(await evaluate(site.id, { fixesCheckIds: ["page_error"], preflight: notFound }))).toContain("page_error");

    // Déclarée et confirmée : par un contrôle vert, par la préversion déjà testée, ou sous l'identifiant du contrôle d'audit.
    for (const opts of [
      { fixesCheckIds: ["page_error"], preflight: greenPreflight() },
      { fixesCheckIds: ["page_error"], previewValidated: true },
      { fixesCheckIds: ["page-http-4xx"], previewValidated: true },
    ]) {
      const res = await evaluate(site.id, opts);
      expect(res.blocked, JSON.stringify(opts.fixesCheckIds)).toBe(false);
      expect(res.resolvedByPr.map((b) => b.code)).toEqual(["page-http-4xx", "page_error"]);
    }

    // Contrôle sur la préversion, rouge : l'alerte est écartée, mais le défaut de la préversion bloque.
    const preview = { ...notFound, url: "http://localhost:3000/tarifs", publicUrl: TARGET };
    const red = await evaluate(site.id, { fixesCheckIds: ["page_error"], preflight: preview });
    expect(red.blockers.map((b) => [b.source, b.code])).toEqual([["preflight", "http_status"]]);
    expect(red.inconclusive).toBe(false);
  });

  it("données structurées : la PR peut déclarer le contrôle du catalogue", async () => {
    const site = await mkSite();
    const { audit, page } = await seedIssues(site.id, []);
    await db.prisma.auditStructuredIssue.create({
      data: { auditId: audit.id, pageId: page.id, type: "Product", severity: "error", code: "required-missing:Product.name", message: "Nom absent." },
    });
    expect((await evaluate(site.id)).blocked).toBe(true);
    expect((await evaluate(site.id, { fixesCheckIds: ["schema-required-missing"] })).blocked).toBe(false);
  });

  it("site injoignable : toujours bloqué, mais signalé non conclu ; un vrai défaut en plus l'emporte", async () => {
    const site = await mkSite();
    const down = greenPreflight();
    down.checks = down.checks.map((c) => (c.id === "http_status" ? { ...c, status: "error", inconclusive: true } : c));
    expect(await evaluate(site.id, { preflight: down })).toMatchObject({ blocked: true, inconclusive: true });
    await seedIssues(site.id, ["title-missing"]);
    expect(await evaluate(site.id, { preflight: down })).toMatchObject({ blocked: true, inconclusive: false });
  });

  it("reconnaît la page malgré des paramètres de suivi, et une préversion par son adresse de production", async () => {
    const site = await mkSite();
    await seedIssues(site.id, ["title-missing"]);
    const tracked = await blockersMod.evaluatePublicationBlockers(site.id, `${TARGET}?utm_source=x`, { now: NOW });
    expect(tracked.blocked).toBe(true);
    const preview = await blockersMod.evaluatePublicationBlockers(site.id, "http://localhost:3000/tarifs", { now: NOW, publicUrl: TARGET });
    expect(preview.blocked).toBe(true);
  });

  it("originalité faible ou périmée : avertissement, jamais blocage ; bon relevé, autre page ou autre site : rien", async () => {
    const { contentHashOfHtml } = await import("@/lib/seo/originality/fingerprint");
    const site = await mkSite();
    const mkDoc = (data: { sourceUrl?: string; slug?: string; siteId?: string }, level: string, content = "<p>Texte</p>") =>
      db.prisma.seoWritingDocument.create({
        data: {
          siteId: site.id,
          siteDomain: "exemple.test",
          keyword: "tarifs",
          title: "Nos tarifs",
          content,
          ...data,
          seoOriginalityRuns: { create: { contentHash: contentHashOfHtml("<p>Texte</p>"), score: 35, level, report: "{}" } },
        },
      });
    const warningsOf = async () => {
      const res = await evaluate(site.id);
      expect(res.blocked).toBe(false);
      return res.warnings.map((w) => w.code);
    };
    const reset = () => db.prisma.seoWritingDocument.deleteMany();

    await mkDoc({ sourceUrl: "https://www.exemple.test/tarifs/" }, "low");
    expect(await warningsOf()).toEqual(["originality_low"]);
    await reset();
    await mkDoc({ slug: "tarifs" }, "good", "<p>Texte modifié</p>");
    expect(await warningsOf()).toEqual(["originality_stale"]);
    await reset();
    const other = await mkSite("autre.test");
    await mkDoc({ sourceUrl: TARGET }, "good");
    await mkDoc({ sourceUrl: "https://exemple.test/contact" }, "low");
    await mkDoc({ sourceUrl: TARGET, siteId: other.id }, "low");
    expect(await warningsOf()).toEqual([]);
  });

  it("problème de portée site : avertissement (audit et alerte), sauf robots-blocks-all qui bloque tant que la PR ne le corrige pas", async () => {
    const site = await mkSite();
    const { audit } = await seedIssues(site.id, []);
    const siteWide = async (checkId: string) => {
      await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: null, checkId, severity: "ERROR" } });
      await db.prisma.seoAlert.create({
        data: { siteId: site.id, kind: "new_blocking_issue", dedupKey: checkId, subject: checkId, title: `Nouveau problème : ${checkId}`, detail: JSON.stringify({ note: "Tout le site." }) },
      });
    };
    await siteWide("http-no-redirect-to-https");
    const https = await evaluate(site.id);
    expect(https.blocked).toBe(false);
    expect(https.warnings.map((w) => [w.code, w.severity])).toEqual([
      ["http-no-redirect-to-https", "warning"],
      ["new_blocking_issue:http-no-redirect-to-https", "warning"],
    ]);

    await siteWide("robots-blocks-all");
    await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: (await db.prisma.auditPage.findFirstOrThrow()).id, checkId: "title-missing", severity: "ERROR" } });
    const fix = (checkId: string) => evaluate(site.id, { recommendationSource: "AUDIT", fixesCheckIds: [checkId], previewValidated: true });
    expect((await evaluate(site.id)).blockers.map((b) => b.code)).toEqual(["robots-blocks-all", "title-missing", "new_blocking_issue:robots-blocks-all"]);
    expect((await fix("title-missing")).blockers.map((b) => b.code)).toEqual(["robots-blocks-all", "new_blocking_issue:robots-blocks-all"]);
    expect((await fix("robots-blocks-all")).blocked).toBe(false);
  });

  it("plusieurs PR d'un même site : le dernier audit n'est lu et parcouru qu'une fois, avec le même résultat que page par page", async () => {
    const { evaluatePublicationGates, evaluateRecommendationPublicationGate } = await import("./recommendation-gate");
    const site = await mkSite();
    const { audit } = await seedIssues(site.id, ["title-missing"]);
    await db.prisma.auditPage.createMany({ data: Array.from({ length: 300 }, (_, i) => ({ auditId: audit.id, url: `https://exemple.test/p/${i}`, statusCode: 200 })) });
    const home = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://exemple.test/", statusCode: 200 } });
    await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: home.id, checkId: "h1-missing", severity: "WARNING" } });
    const paths = ["/tarifs", "https://www.exemple.test/tarifs/", "https://exemple.test/", "https://exemple.test/p/7", "https://exemple.test/absente"];
    const recs = Array.from({ length: 50 }, (_, i) => ({
      id: `r${i}`, siteId: site.id, kind: "CODE" as const, status: "READY_TO_MERGE" as const, source: "IDEA" as const,
      sourceRef: null, pageUrl: paths[i % paths.length], integrationState: null, integrationSha: null, lastError: null,
    }));
    const audits = vi.spyOn(db.prisma.siteAudit, "findFirst");
    const scans = vi.spyOn(db.prisma, "$queryRaw");
    const gates = await evaluatePublicationGates(recs, { now: NOW });
    expect(audits).toHaveBeenCalledTimes(1);
    expect(scans).toHaveBeenCalledTimes(1);
    audits.mockRestore();
    scans.mockRestore();

    expect(gates.size).toBe(50);
    for (const rec of recs.slice(0, paths.length)) expect(gates.get(rec.id)).toEqual(await evaluateRecommendationPublicationGate(rec, { now: NOW }));
    expect(recs.slice(0, 5).map((r) => gates.get(r.id)?.blocked)).toEqual([true, true, false, false, false]);
    expect(gates.get("r2")?.warnings.map((w) => w.code)).toEqual(["h1-missing"]);
  });

  it("page sans réponse prouvée pendant l'audit (403, 429, 503, aucune réponse) : avertissement à recontrôler ; 404 et 500 bloquent", async () => {
    const cases = [
      ["page-http-4xx", 403, false],
      ["page-http-4xx", 429, false],
      ["page-http-5xx", 503, false],
      ["page-no-response", null, false],
      ["sitemap-url-error", 403, false],
      ["page-http-4xx", 404, true],
      ["page-http-5xx", 500, true],
    ] as const;
    for (const [i, [checkId, statusCode, blocked]] of cases.entries()) {
      const label = `${checkId} ${statusCode}`;
      const site = await mkSite(`cas-${i}.test`);
      const url = `https://cas-${i}.test/tarifs`;
      const audit = await mkAudit(site.id);
      const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url, statusCode } });
      await db.prisma.auditIssue.create({ data: { auditId: audit.id, pageId: page.id, checkId, severity: "ERROR" } });
      await db.prisma.seoAlert.create({
        data: { siteId: site.id, kind: "new_blocking_issue", dedupKey: `k-${i}`, subject: checkId, title: `Nouveau problème : ${checkId}`, detail: JSON.stringify({ items: [{ label: url }] }) },
      });
      const report = await blockersMod.evaluatePublicationBlockers(site.id, url, { now: NOW });
      expect(report.blocked, label).toBe(blocked);
      const items = blocked ? report.blockers : report.warnings;
      expect(items.map((x) => x.code), label).toEqual([checkId, `new_blocking_issue:${checkId}`]);
      for (const x of items) {
        expect(x.inconclusive, label).toBe(blocked ? undefined : true);
        if (!blocked) expect(x.message, label).toMatch(/à recontrôler/);
      }
    }
  });

  it("alerte « page en erreur » fondée sur un 403, 429 ou 503 : avertissement à recontrôler ; 404 et 500 bloquent", async () => {
    for (const [status, blocked] of [[403, false], [429, false], [503, false], [404, true], [500, true]] as const) {
      const site = await mkSite(`alerte-${status}.test`);
      const url = `https://alerte-${status}.test/tarifs`;
      await db.prisma.seoAlert.create({
        data: { siteId: site.id, kind: "page_error", dedupKey: `k-${status}`, subject: url, title: `Page en erreur : /tarifs (HTTP ${status})`, detail: JSON.stringify({ before: 200, after: status, unit: "HTTP", page: url }) },
      });
      const report = await blockersMod.evaluatePublicationBlockers(site.id, url, { now: NOW });
      expect(report.blocked, String(status)).toBe(blocked);
      const [item, ...others] = blocked ? report.blockers : report.warnings;
      expect(others).toEqual([]);
      expect(item, String(status)).toMatchObject({ code: "page_error", ...(blocked ? {} : { inconclusive: true, message: expect.stringMatching(/à recontrôler/) }) });
    }
  });
});
