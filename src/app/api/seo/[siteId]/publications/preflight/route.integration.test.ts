import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchRequest, FetchResponse, FollowResult, GuardedFetcher } from "@/lib/seo/audit/crawl-types";
import type { PreflightReport, PublicationBlockersReport } from "@/lib/seo/publication/types";
import { proxy } from "@/proxy";
import { newClaims, SESSION_COOKIE, sessionSecret, signSession } from "@/lib/session";

/**
 * Tests d'intégration de POST /api/seo/[siteId]/publications/preflight contre une vraie base SQLite temporaire.
 * `createGuardedFetcher` est simulé (zéro socket réseau) et `globalThis.fetch` est interdit (0 appel DataForSEO).
 */

type MockPageSpec = { status?: number; headers?: Record<string, string>; body?: string };
let mockPages: Record<string, MockPageSpec> = {};

vi.mock("@/lib/seo/audit/fetch-guard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/seo/audit/fetch-guard")>();
  const makeMockFetcher = (): GuardedFetcher => ({
    async fetchOnce(req: FetchRequest): Promise<FetchResponse> {
      const spec = mockPages[req.url] ?? { status: 404, body: "Not found" };
      const buf = Buffer.from(spec.body ?? "", "utf8");
      return {
        url: req.url,
        status: spec.status ?? 200,
        headers: { "content-type": "text/html; charset=utf-8", ...(spec.headers ?? {}) },
        body: buf,
        bodyBytes: buf.length,
        contentLength: buf.length,
        truncated: false,
        elapsedMs: 4,
        ttfbMs: 2,
      };
    },
    async fetchFollow(req: FetchRequest): Promise<FollowResult> {
      const response = await this.fetchOnce(req);
      return {
        response,
        chain: [],
        finalUrl: req.url,
        loop: false,
        tooManyRedirects: false,
        leftDomain: null,
      };
    },
    async assertAllowed() {},
  });
  return {
    ...actual,
    createGuardedFetcher: vi.fn(() => makeMockFetcher()),
  };
});

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let fetchSpy: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  fetchSpy = vi.fn(async () => {
    throw new Error("Appel réseau global (dont DataForSEO) strictement interdit dans ce test.");
  });
  vi.stubGlobal("fetch", fetchSpy);
  dir = mkdtempSync(join(tmpdir(), "mc-preflight-route-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(
    process.execPath,
    [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"],
    { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
  );
  db = await import("@/lib/db");
  route = await import("./route");
}, 180_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  fetchSpy.mockClear();
  mockPages = {};
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.auditStructuredIssue.deleteMany();
  await db.prisma.auditIssue.deleteMany();
  await db.prisma.auditPage.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.dataForSeoSpend.deleteMany();
  await db.prisma.site.deleteMany();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const mkSite = (domain = "exemple.test") =>
  db.prisma.site.create({ data: { name: "Exemple", domain, scopeValue: domain } });

const post = (siteId: string, payload?: unknown) =>
  route.POST(
    new Request(`http://localhost/api/seo/${siteId}/publications/preflight`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload === undefined ? undefined : typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
    { params: Promise.resolve({ siteId }) } as never,
  );

describe("Authentification proxy — POST /api/seo/[siteId]/publications/preflight", () => {
  const secret = sessionSecret({ DASHBOARD_PASSWORD: "mot-de-passe", ENCRYPTION_KEY: "cle" })!;
  const cookie = `${SESSION_COOKIE}=${signSession(newClaims(true), secret)}`;

  it("refuse 401 sans session, 403 en cross-origin CSRF, et laisse passer avec session MFA même origine", async () => {
    vi.stubEnv("DASHBOARD_PASSWORD", "mot-de-passe");
    vi.stubEnv("ENCRYPTION_KEY", "cle");

    const unauth = proxy(
      new NextRequest("http://dashboard.test/api/seo/s1/publications/preflight", {
        method: "POST",
        headers: { host: "dashboard.test", origin: "http://dashboard.test" },
      }),
    );
    expect(unauth.status).toBe(401);
    expect(await unauth.json()).toEqual({ error: "Non authentifié." });

    const csrf = proxy(
      new NextRequest("http://dashboard.test/api/seo/s1/publications/preflight", {
        method: "POST",
        headers: { host: "dashboard.test", origin: "https://evil.example", cookie },
      }),
    );
    expect(csrf.status).toBe(403);

    const ok = proxy(
      new NextRequest("http://dashboard.test/api/seo/s1/publications/preflight", {
        method: "POST",
        headers: { host: "dashboard.test", origin: "http://dashboard.test", cookie },
      }),
    );
    expect(ok.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("POST /api/seo/[siteId]/publications/preflight", () => {
  it("renvoie 404 pour un site inconnu", async () => {
    const res = await post("site-inconnu", { url: "https://exemple.test/tarifs" });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Site introuvable." });
  });

  it("renvoie 400 pour une URL hors domaine, invalide, port non standard, IP privée ou corps invalide", async () => {
    const site = await mkSite("exemple.test");

    const invalidPayloads: unknown[] = [
      "{pas du json",
      {},
      { url: "" },
      { url: "pas une url" },
      { url: "https://autre.org/page" },
      { url: "ftp://exemple.test/page" },
      { url: "https://exemple.test:8080/page" },
      { url: "http://127.0.0.1/page" },
      { url: "https://user:pass@exemple.test/page" },
      { url: "https://exemple.test/page", inconnu: true },
      { url: "https://exemple.test/page", includeBlockers: "oui" },
    ];

    for (const payload of invalidPayloads) {
      const res = await post(site.id, payload);
      expect(res.status, JSON.stringify(payload)).toBe(400);
    }
  });

  it("accepte un alias officiel du domaine du site et renvoie 200 avec preflight + blockers et 0 appel DataForSEO", async () => {
    const site = await mkSite("cliniquepro.cloud");
    const targetUrl = "https://cliniquepro-web.allianceconsultants.net/guides/dossier";

    mockPages = {
      [targetUrl]: {
        status: 200,
        body: `<!doctype html><html lang="fr"><head><title>Guide</title><link rel="canonical" href="${targetUrl}" /></head><body><h1>Guide</h1><a href="/guides/autre">Autre</a></body></html>`,
      },
      "https://cliniquepro-web.allianceconsultants.net/guides/autre": { status: 200 },
      "https://cliniquepro-web.allianceconsultants.net/robots.txt": { status: 404, headers: { "content-type": "text/plain" }, body: "" },
      "https://cliniquepro-web.allianceconsultants.net/sitemap.xml": {
        status: 200,
        headers: { "content-type": "application/xml" },
        body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${targetUrl}</loc></url></urlset>`,
      },
    };

    // Un AuditIssue pré-existant en base sur cette page
    const audit = await db.prisma.siteAudit.create({
      data: {
        siteId: site.id,
        status: "SUCCESS",
        trigger: "MANUAL",
        startedAt: new Date("2026-12-30T10:00:00.000Z"),
        finishedAt: new Date("2026-12-30T10:05:00.000Z"),
      },
    });
    const page = await db.prisma.auditPage.create({
      data: { auditId: audit.id, url: "https://cliniquepro.cloud/guides/dossier", statusCode: 200 },
    });
    await db.prisma.auditIssue.create({
      data: { auditId: audit.id, pageId: page.id, checkId: "canonical-to-noindex", severity: "ERROR" },
    });

    const spendBefore = await db.prisma.dataForSeoSpend.count();
    const res = await post(site.id, { url: targetUrl, includeBlockers: true });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const data = (await res.json()) as { preflight: PreflightReport; blockers: PublicationBlockersReport | null };
    expect(data.preflight.passed).toBe(true);
    expect(data.preflight.httpStatus).toBe(200);
    expect(data.blockers?.blocked).toBe(true);
    expect(data.blockers?.blockers).toEqual([
      expect.objectContaining({ source: "audit_issue", code: "canonical-to-noindex" }),
    ]);

    // Avec fixesCheckIds -> débloqué et déplacé dans resolvedByPr
    const resFix = await post(site.id, {
      url: targetUrl,
      includeBlockers: true,
      fixesCheckIds: ["canonical-to-noindex"],
    });
    expect(resFix.status).toBe(200);
    const dataFix = (await resFix.json()) as { preflight: PreflightReport; blockers: PublicationBlockersReport | null };
    expect(dataFix.blockers?.blocked).toBe(false);
    expect(dataFix.blockers?.resolvedByPr).toEqual([
      expect.objectContaining({ source: "audit_issue", code: "canonical-to-noindex", ignoredByFix: true }),
    ]);

    // Avec includeBlockers: false -> blockers est null
    const resNoBlockers = await post(site.id, { url: targetUrl, includeBlockers: false });
    expect(resNoBlockers.status).toBe(200);
    const dataNoBlockers = (await resNoBlockers.json()) as { preflight: PreflightReport; blockers: PublicationBlockersReport | null };
    expect(dataNoBlockers.preflight.passed).toBe(true);
    expect(dataNoBlockers.blockers).toBeNull();

    // Invariance stricte : 0 appel DataForSEO / global fetch, 0 écriture DataForSeoSpend
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(spendBefore).toBe(0);
    expect(await db.prisma.dataForSeoSpend.count()).toBe(0);
    expect(await db.prisma.auditIssue.count()).toBe(1);
    expect(await db.prisma.siteAudit.count()).toBe(1);
    expect(await db.prisma.seoAlert.count()).toBe(0);
  });
});
