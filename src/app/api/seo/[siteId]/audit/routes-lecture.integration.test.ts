import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { shiftDay } from "@/lib/seo/audit/gsc-impact";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

/**
 * Routes /api/seo/[siteId]/audit/{issues,checks,custom-checks,pages,compare}/** contre une VRAIE base SQLite
 * temporaire. La demande de réévaluation (checks-logic-recalc.ts) est RÉELLE (simplement espionnée) ; le moteur
 * (checks-run.ts) est remplacé par un espion qui doit rester muet : le processus web ne calcule jamais, il pose une
 * demande en base (reevaluateRequestedAt) que le worker traite.
 */

type Recalc = { auditId: string | null; recalculating: boolean };
const requestReevaluation = vi.hoisted(() => vi.fn<(siteId: string) => Promise<Recalc>>());
const reevaluateAudit = vi.hoisted(() => vi.fn<(auditId: string) => Promise<void>>(async () => undefined));
vi.mock("@/lib/seo/audit/checks-run", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/seo/audit/checks-run")>()), reevaluateAudit }));
vi.mock("@/lib/seo/audit/checks-logic-recalc", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/seo/audit/checks-logic-recalc")>();
  return { ...real, requestReevaluation: (siteId: string) => requestReevaluation(siteId) };
});
let realRequest: (siteId: string) => Promise<Recalc>;

let t: TestDb;
type Handler = (req: NextRequest, ctx: never) => Promise<Response> | Response;
const m: Record<string, Record<string, Handler | string>> = {};

beforeAll(async () => {
  t = await openTestDb("mc-audit-routes-");
  realRequest = (await vi.importActual<typeof import("@/lib/seo/audit/checks-logic-recalc")>("@/lib/seo/audit/checks-logic-recalc")).requestReevaluation;
  m.issues = await import("./issues/route") as never;
  m.top = await import("./issues/top/route") as never;
  m.issuePages = await import("./issues/pages/route") as never;
  m.rapports = await import("./issues/rapports/route") as never;
  m.repartitions = await import("./issues/repartitions/route") as never;
  m.checks = await import("./checks/route") as never;
  m.check = await import("./checks/[checkId]/route") as never;
  m.customs = await import("./custom-checks/route") as never;
  m.apercu = await import("./custom-checks/apercu/route") as never;
  m.custom = await import("./custom-checks/[checkId]/route") as never;
  m.pages = await import("./pages/route") as never;
  m.colonnes = await import("./pages/colonnes/route") as never;
  m.compare = await import("./compare/route") as never;
  m.historique = await import("./compare/historique/route") as never;
  m.evolution = await import("./compare/evolution/route") as never;
  m.comparePages = await import("./compare/pages/route") as never;
  m.compareIssues = await import("./compare/problemes/route") as never;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  requestReevaluation.mockReset();
  reevaluateAudit.mockClear();
  // Par défaut : la vraie demande (colonne posée en base), simplement espionnée.
  requestReevaluation.mockImplementation((siteId) => realRequest(siteId));
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const u = (n: string) => `https://exemple.com/${n}`;

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo/${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });

/** Appelle `m[mod][verb]` sur `/api/seo/<siteId>/audit/<suffix>`. */
async function call(mod: string, verb: string, siteId: string, suffix: string, opts: { body?: unknown; params?: Record<string, string> } = {}) {
  const ctx = { params: Promise.resolve({ siteId, ...opts.params }) } as never;
  return (m[mod][verb] as Handler)(req(verb, `${siteId}/audit/${suffix}`, opts.body), ctx);
}
const json = async <T = Record<string, any>>(res: Response) => (await res.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

const slow = { combinator: "and", children: [{ field: "responseMs", op: "gt", value: 1000 }] };

/** Site avec deux audits terminés : A1 (il y a 10 jours) puis A2 (il y a 1 jour). */
async function seedTwoAudits() {
  const site = await seedSite(t);
  const a1 = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(10), finishedAt: ago(10), pagesCrawled: 2, healthScore: 70, errorCount: 0, warningCount: 1, noticeCount: 0 });
  const a2 = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), finishedAt: ago(1), pagesCrawled: 3, healthScore: 80, errorCount: 1, warningCount: 1, noticeCount: 1 });
  const ids1 = await seedPages(t, a1.id, [{ url: u("p0") }, { url: u("p1") }]);
  const ids2 = await seedPages(t, a2.id, [{ url: u("p0"), statusCode: 404 }, { url: u("p1") }, { url: u("p2"), responseMs: 3000 }]);
  await t.db.prisma.auditIssue.createMany({
    data: [
      { auditId: a1.id, checkId: "page-http-4xx", pageId: ids1.get(u("p1")) as number, severity: "ERROR" },
      { auditId: a2.id, checkId: "page-http-4xx", pageId: ids2.get(u("p0")) as number, severity: "ERROR", detail: JSON.stringify({ statusCode: 404 }) },
      { auditId: a2.id, checkId: "url-uppercase", pageId: ids2.get(u("p1")) as number, severity: "NOTICE" },
      { auditId: a2.id, checkId: "sitemap-missing", pageId: null, severity: "WARNING" },
    ],
  });
  return { site, a1, a2 };
}

describe("issues", () => {
  it("liste les problèmes du dernier audit, filtrés par niveau et par rapport", async () => {
    const { site, a2 } = await seedTwoAudits();
    const res = await call("issues", "GET", site.id, "issues");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json(res);
    expect(body.audit.id).toBe(a2.id);
    expect(typeof body.audit.startedAt).toBe("string");
    expect(body.issues.map((i: { checkId: string }) => i.checkId).sort()).toEqual(["page-http-4xx", "sitemap-missing", "url-uppercase"]);
    expect(body.totals).toMatchObject({ checks: 3, occurrences: 3, error: 1, warning: 1, notice: 1 });

    const errors = await json(await call("issues", "GET", site.id, "issues?niveau=ERROR&rapport=exploration"));
    expect(errors.issues.map((i: { checkId: string }) => i.checkId)).toEqual(["page-http-4xx"]);
  });

  it("sans audit : réponse vide cohérente", async () => {
    const site = await seedSite(t);
    expect(await json(await call("issues", "GET", site.id, "issues"))).toMatchObject({ audit: null, issues: [] });
  });

  it("404 site inconnu, 404 audit d'un autre site, 400 paramètre invalide, 409 non terminé ou purgé", async () => {
    const { site, a1 } = await seedTwoAudits();
    expect((await call("issues", "GET", "inconnu", "issues")).status).toBe(404);
    const other = await seedSite(t, { domain: "autre.com", scopeValue: "autre.com" });
    expect((await call("issues", "GET", other.id, `issues?audit=${a1.id}`)).status).toBe(404);
    expect((await call("issues", "GET", site.id, "issues?audit=nexistepas")).status).toBe(404);
    const bad = await call("issues", "GET", site.id, "issues?niveau=GRAVE");
    expect(bad.status).toBe(400);
    expect((await json<{ error: string }>(bad)).error).toContain("niveau");
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    expect((await call("issues", "GET", site.id, `issues?audit=${running.id}`)).status).toBe(409);
    await t.db.prisma.siteAudit.update({ where: { id: a1.id }, data: { detailsPurgedAt: new Date() } });
    expect((await call("issues", "GET", site.id, `issues?audit=${a1.id}`)).status).toBe(409);
  });

  it("top : limite bornée", async () => {
    const { site } = await seedTwoAudits();
    const body = await json(await call("top", "GET", site.id, "issues/top?limite=1"));
    expect(body.issues).toHaveLength(1);
    expect(body.issues[0].checkId).toBe("page-http-4xx");
    expect((await call("top", "GET", site.id, "issues/top?limite=0")).status).toBe(400);
    expect((await call("top", "GET", site.id, "issues/top?limite=abc")).status).toBe(400);
    expect((await call("top", "GET", "inconnu", "issues/top")).status).toBe(404);
  });

  it("pages d'un problème : nominal, problème de site, paramètres invalides, 404", async () => {
    const { site } = await seedTwoAudits();
    const body = await json(await call("issuePages", "GET", site.id, "issues/pages?controle=page-http-4xx"));
    expect(body).toMatchObject({ total: 1, page: 1, siteLevel: false });
    expect(body.rows[0]).toMatchObject({ url: u("p0"), severity: "ERROR", detail: { statusCode: 404 } });
    const siteLevel = await json(await call("issuePages", "GET", site.id, "issues/pages?controle=sitemap-missing"));
    expect(siteLevel).toMatchObject({ siteLevel: true, total: 1 });
    expect((await call("issuePages", "GET", site.id, "issues/pages")).status).toBe(400);
    expect((await call("issuePages", "GET", site.id, "issues/pages?controle=page-http-4xx&taille=500")).status).toBe(400);
    expect((await call("issuePages", "GET", site.id, "issues/pages?controle=inexistant")).status).toBe(404);
    expect((await call("issuePages", "GET", "inconnu", "issues/pages?controle=page-http-4xx")).status).toBe(404);
  });

  it("rapports : compteurs par rapport", async () => {
    const { site } = await seedTwoAudits();
    const body = await json(await call("rapports", "GET", site.id, "issues/rapports"));
    const expl = body.reports.find((r: { report: string }) => r.report === "exploration");
    expect(expl).toMatchObject({ error: 1, warning: 1, notice: 1, total: 3 });
    expect((await call("rapports", "GET", "inconnu", "issues/rapports")).status).toBe(404);
    expect((await call("rapports", "GET", site.id, "issues/rapports?audit=zzz")).status).toBe(404);
  });

  it("répartitions : temps de réponse et données structurées", async () => {
    const { site, a2 } = await seedTwoAudits();
    const body = await json(await call("repartitions", "GET", site.id, "issues/repartitions"));
    expect(body.audit).toBe(a2.id);
    expect(body.tempsReponse).toHaveLength(4);
    // La page en 404 (p0) n'est pas une page HTML lue en 2xx : elle ne compte pas dans les tranches.
    expect(body.tempsReponse.reduce((n: number, b: { count: number }) => n + b.count, 0)).toBe(2);
    expect(Array.isArray(body.donneesStructurees)).toBe(true);
    expect((await call("repartitions", "GET", "inconnu", "issues/repartitions")).status).toBe(404);
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    expect((await call("repartitions", "GET", site.id, `issues/repartitions?audit=${running.id}`)).status).toBe(409);
  });
});

describe("checks", () => {
  it("liste les contrôles puis PATCH : surcharge, 202 et réévaluation demandée", async () => {
    const { site } = await seedTwoAudits();
    const list = await json<{ id: string; enabled: boolean }[]>(await call("checks", "GET", site.id, "checks"));
    expect(list.length).toBeGreaterThan(100);
    const res = await call("check", "PATCH", site.id, "checks/url-uppercase", { body: { enabled: false, severity: "WARNING" }, params: { checkId: "url-uppercase" } });
    expect(res.status).toBe(202);
    const body = await json(res);
    expect(body.check).toMatchObject({ id: "url-uppercase", enabled: false, severity: "WARNING", overridden: true });
    expect(body.recalculating).toBe(true);
    expect(requestReevaluation).toHaveBeenCalledWith(site.id);
  });

  it("PATCH sans audit lisible : 200 recalculating faux ; 400, 404", async () => {
    const site = await seedSite(t);
    const ok = await call("check", "PATCH", site.id, "checks/url-uppercase", { body: { enabled: false }, params: { checkId: "url-uppercase" } });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ recalculating: false });
    requestReevaluation.mockClear();
    expect((await call("check", "PATCH", site.id, "checks/url-uppercase", { body: { severity: "GRAVE" }, params: { checkId: "url-uppercase" } })).status).toBe(400);
    expect((await call("check", "PATCH", site.id, "checks/x", { body: "pas du json", params: { checkId: "x" } })).status).toBe(400);
    expect((await call("check", "PATCH", site.id, "checks/inconnu", { body: { enabled: false }, params: { checkId: "inconnu" } })).status).toBe(404);
    expect((await call("check", "PATCH", "inconnu", "checks/url-uppercase", { body: { enabled: false }, params: { checkId: "url-uppercase" } })).status).toBe(404);
    expect((await call("checks", "GET", "inconnu", "checks")).status).toBe(404);
    expect(requestReevaluation).not.toHaveBeenCalled();
  });

  it("PATCH : si la demande de réévaluation échoue, le réglage reste enregistré et la réponse est 500", async () => {
    const { site } = await seedTwoAudits();
    requestReevaluation.mockRejectedValueOnce(new Error("boum"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call("check", "PATCH", site.id, "checks/url-uppercase", { body: { enabled: false }, params: { checkId: "url-uppercase" } });
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    const list = await json<{ id: string; enabled: boolean }[]>(await call("checks", "GET", site.id, "checks"));
    expect(list.find((c) => c.id === "url-uppercase")?.enabled).toBe(false);
  });
});

describe("custom-checks", () => {
  const valid = { name: "Pages lentes", severity: "WARNING", report: "performance", filter: slow };

  it("POST (202 + réévaluation), GET liste et détail, PATCH, DELETE", async () => {
    const { site } = await seedTwoAudits();
    const created = await call("customs", "POST", site.id, "custom-checks", { body: valid });
    expect(created.status).toBe(202);
    const { check, recalculating } = await json(created);
    expect(recalculating).toBe(true);
    expect(check).toMatchObject({ name: "Pages lentes", severity: "WARNING", enabled: true });
    expect(typeof check.createdAt).toBe("string");
    expect(requestReevaluation).toHaveBeenCalledTimes(1);

    const list = await json<{ id: string }[]>(await call("customs", "GET", site.id, "custom-checks"));
    expect(list.map((c) => c.id)).toEqual([check.id]);
    const one = await call("custom", "GET", site.id, `custom-checks/${check.id}`, { params: { checkId: check.id } });
    expect((await json(one)).name).toBe("Pages lentes");

    const patched = await call("custom", "PATCH", site.id, `custom-checks/${check.id}`, { body: { enabled: false, name: "Lentes" }, params: { checkId: check.id } });
    expect(patched.status).toBe(202);
    expect(await json(patched)).toMatchObject({ check: { name: "Lentes", enabled: false }, recalculating: true });
    expect(requestReevaluation).toHaveBeenCalledTimes(2);

    const del = await call("custom", "DELETE", site.id, `custom-checks/${check.id}`, { params: { checkId: check.id } });
    expect(del.status).toBe(202);
    expect(await json(del)).toEqual({ ok: true, recalculating: true });
    expect(requestReevaluation).toHaveBeenCalledTimes(3);
    expect((await call("custom", "GET", site.id, `custom-checks/${check.id}`, { params: { checkId: check.id } })).status).toBe(404);
  });

  it("sans audit lisible : 201, 200 et 200 avec recalculating faux", async () => {
    const site = await seedSite(t);
    const created = await call("customs", "POST", site.id, "custom-checks", { body: valid });
    expect(created.status).toBe(201);
    const { check, recalculating } = await json(created);
    expect(recalculating).toBe(false);
    const patched = await call("custom", "PATCH", site.id, `custom-checks/${check.id}`, { body: { enabled: false }, params: { checkId: check.id } });
    expect(patched.status).toBe(200);
    expect(await json(patched)).toMatchObject({ recalculating: false });
    const del = await call("custom", "DELETE", site.id, `custom-checks/${check.id}`, { params: { checkId: check.id } });
    expect(del.status).toBe(200);
    expect(await json(del)).toEqual({ ok: true, recalculating: false });
  });

  it("si la demande de réévaluation échoue, le contrôle reste enregistré et la réponse est 500", async () => {
    const { site } = await seedTwoAudits();
    requestReevaluation.mockRejectedValueOnce(new Error("boum"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call("customs", "POST", site.id, "custom-checks", { body: valid });
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect(await t.db.prisma.siteCustomCheck.count({ where: { siteId: site.id } })).toBe(1);
  });

  it("400 si le filtre ou le corps est démesuré (POST et PATCH, aperçu), avant toute validation", async () => {
    const { site } = await seedTwoAudits();
    const huge = { combinator: "and", children: [{ field: "title", op: "eq", value: "x".repeat(20_001) }] };
    const post = await call("customs", "POST", site.id, "custom-checks", { body: { ...valid, filter: huge } });
    expect(post.status).toBe(400);
    expect((await json<{ error: string }>(post)).error).toContain("trop volumineux");
    const created = await json(await call("customs", "POST", site.id, "custom-checks", { body: valid }));
    const id = created.check.id as string;
    const patch = await call("custom", "PATCH", site.id, `custom-checks/${id}`, { body: { filter: huge }, params: { checkId: id } });
    expect(patch.status).toBe(400);
    const bigBody = await call("customs", "POST", site.id, "custom-checks", { body: JSON.stringify({ ...valid, name: "y".repeat(65_000) }) });
    expect(bigBody.status).toBe(400);
    expect((await json<{ error: string }>(bigBody)).error).toContain("corps");
    const bigPatch = await call("custom", "PATCH", site.id, `custom-checks/${id}`, { body: JSON.stringify({ name: "y".repeat(65_000) }), params: { checkId: id } });
    expect(bigPatch.status).toBe(400);
    expect((await call("apercu", "POST", site.id, "custom-checks/apercu", { body: { filter: huge } })).status).toBe(400);
    expect((await call("apercu", "POST", site.id, "custom-checks/apercu", { body: JSON.stringify({ filter: slow, pad: "y".repeat(65_000) }) })).status).toBe(400);
  });

  it("400 (corps ou filtre invalide), 404 (site, contrôle, contrôle d'un autre site)", async () => {
    const site = await seedSite(t);
    expect((await call("customs", "POST", site.id, "custom-checks", { body: "pas du json" })).status).toBe(400);
    expect((await call("customs", "POST", site.id, "custom-checks", { body: { ...valid, name: "" } })).status).toBe(400);
    expect((await call("customs", "POST", site.id, "custom-checks", { body: { ...valid, filter: { combinator: "and", children: [{ field: "nope", op: "eq", value: 1 }] } } })).status).toBe(400);
    expect(requestReevaluation).not.toHaveBeenCalled();
    expect((await call("customs", "POST", "inconnu", "custom-checks", { body: valid })).status).toBe(404);
    expect((await call("customs", "GET", "inconnu", "custom-checks")).status).toBe(404);
    expect((await call("custom", "GET", site.id, "custom-checks/x", { params: { checkId: "x" } })).status).toBe(404);
    expect((await call("custom", "PATCH", site.id, "custom-checks/x", { body: { enabled: false }, params: { checkId: "x" } })).status).toBe(404);
    expect((await call("custom", "DELETE", site.id, "custom-checks/x", { params: { checkId: "x" } })).status).toBe(404);

    const created = await json(await call("customs", "POST", site.id, "custom-checks", { body: valid }));
    const other = await seedSite(t, { domain: "autre.com", scopeValue: "autre.com" });
    const id = created.check.id as string;
    expect((await call("custom", "GET", other.id, `custom-checks/${id}`, { params: { checkId: id } })).status).toBe(404);
    expect((await call("custom", "PATCH", site.id, `custom-checks/${id}`, { body: { severity: "GRAVE" }, params: { checkId: id } })).status).toBe(400);
  });

  it("aperçu : compte les pages de l'audit lisible, sans rien enregistrer", async () => {
    const { site, a1, a2 } = await seedTwoAudits();
    const ok = await call("apercu", "POST", site.id, "custom-checks/apercu", { body: { filter: slow } });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toEqual({ audit: a2.id, matchCount: 1 });
    const older = await call("apercu", "POST", site.id, `custom-checks/apercu?audit=${a1.id}`, { body: { filter: slow } });
    expect(await json(older)).toEqual({ audit: a1.id, matchCount: 0 });
    expect(await t.db.prisma.siteCustomCheck.count()).toBe(0);
    expect(requestReevaluation).not.toHaveBeenCalled();
  });

  it("aperçu : filtre vide ou invalide 400, site inconnu 404, audit non terminé 409", async () => {
    const { site } = await seedTwoAudits();
    expect((await call("apercu", "POST", site.id, "custom-checks/apercu", { body: {} })).status).toBe(400);
    expect((await call("apercu", "POST", site.id, "custom-checks/apercu", { body: { filter: null } })).status).toBe(400);
    expect((await call("apercu", "POST", site.id, "custom-checks/apercu", { body: { filter: { combinator: "and", children: [] } } })).status).toBe(400);
    expect((await call("apercu", "POST", site.id, "custom-checks/apercu", { body: { filter: { combinator: "et", children: [] } } })).status).toBe(400);
    expect((await call("apercu", "POST", site.id, "custom-checks/apercu", { body: "{" })).status).toBe(400);
    expect((await call("apercu", "POST", "inconnu", "custom-checks/apercu", { body: { filter: slow } })).status).toBe(404);
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    expect((await call("apercu", "POST", site.id, `custom-checks/apercu?audit=${running.id}`, { body: { filter: slow } })).status).toBe(409);
  });
});

describe("pages", () => {
  it("GET : filtre encodé, colonnes, tri, pagination", async () => {
    const { site, a2 } = await seedTwoAudits();
    const filtre = encodeURIComponent(JSON.stringify({ combinator: "and", children: [{ field: "statusCode", op: "eq", value: 200 }] }));
    const res = await call("pages", "GET", site.id, `pages?filtre=${filtre}&colonnes=url,statusCode&tri=url:desc&taille=1&page=1`);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await json(res);
    expect(body).toMatchObject({ audit: a2.id, total: 2, page: 1, pageSize: 1, columns: ["url", "statusCode"] });
    expect(body.rows).toHaveLength(1);
    expect(body.rows[0]).toMatchObject({ url: u("p2"), statusCode: 200 });
    const all = await json(await call("pages", "GET", site.id, "pages"));
    expect(all.total).toBe(3);
  });

  it("POST : même contenu en corps JSON, audit explicite", async () => {
    const { site, a1 } = await seedTwoAudits();
    const res = await call("pages", "POST", site.id, "pages", { body: { audit: a1.id, filter: { combinator: "and", children: [{ field: "url", op: "endsWith", value: "p1" }] }, columns: ["url"], sort: { field: "url", dir: "asc" }, page: 1, pageSize: 10 } });
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body).toMatchObject({ audit: a1.id, total: 1, pageSize: 10, columns: ["url"] });
    expect(body.rows[0].url).toBe(u("p1"));
  });

  it("sans audit : liste vide ; 404, 400 et 409", async () => {
    const empty = await seedSite(t);
    expect(await json(await call("pages", "GET", empty.id, "pages"))).toMatchObject({ audit: null, total: 0, rows: [] });
    const { site, a1 } = await seedTwoAudits();
    expect((await call("pages", "GET", "inconnu", "pages")).status).toBe(404);
    expect((await call("pages", "POST", "inconnu", "pages", { body: {} })).status).toBe(404);
    expect((await call("pages", "GET", site.id, "pages?audit=zzz")).status).toBe(404);
    expect((await call("pages", "GET", site.id, "pages?colonnes=url,nope")).status).toBe(400);
    expect((await call("pages", "GET", site.id, "pages?tri=nope:asc")).status).toBe(400);
    expect((await call("pages", "GET", site.id, "pages?tri=url:up")).status).toBe(400);
    expect((await call("pages", "GET", site.id, "pages?filtre=%7Bpas")).status).toBe(400);
    expect((await call("pages", "GET", site.id, "pages?taille=9999")).status).toBe(400);
    expect((await call("pages", "GET", site.id, "pages?page=0")).status).toBe(400);
    expect((await call("pages", "POST", site.id, "pages", { body: { page: "deux" } })).status).toBe(400);
    expect((await call("pages", "POST", site.id, "pages", { body: [] })).status).toBe(400);
    expect((await call("pages", "POST", site.id, "pages", { body: "pas du json" })).status).toBe(400);
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    expect((await call("pages", "GET", site.id, `pages?audit=${running.id}`)).status).toBe(409);
    await t.db.prisma.siteAudit.update({ where: { id: a1.id }, data: { detailsPurgedAt: new Date() } });
    expect((await call("pages", "POST", site.id, "pages", { body: { audit: a1.id } })).status).toBe(409);
  });

  it("filtre démesuré ou corps trop gros : 400 en français (GET et POST)", async () => {
    const { site } = await seedTwoAudits();
    const huge = { combinator: "and", children: [{ field: "title", op: "eq", value: "x".repeat(20_001) }] };
    const get = await call("pages", "GET", site.id, `pages?filtre=${encodeURIComponent(JSON.stringify(huge))}`);
    expect(get.status).toBe(400);
    expect((await json<{ error: string }>(get)).error).toContain("trop volumineux");
    expect((await call("pages", "POST", site.id, "pages", { body: { filter: huge } })).status).toBe(400);
    expect((await call("pages", "POST", site.id, "pages", { body: JSON.stringify({ pad: "y".repeat(65_000) }) })).status).toBe(400);
  });

  it("colonnes : libellés français et opérateurs permis, sans base", async () => {
    const res = await call("colonnes", "GET", "peu-importe", "pages/colonnes");
    expect(res.status).toBe(200);
    const body = await json(res);
    const url = body.columns.find((c: { key: string }) => c.key === "url");
    expect(url).toMatchObject({ label: "URL", type: "text", default: true });
    expect(url.operators.map((o: { id: string }) => o.id)).toContain("contains");
    expect(url.operators.every((o: { label: string }) => o.label.length > 0)).toBe(true);
  });
});

describe("compare", () => {
  it("compare le dernier audit au précédent, ou deux audits explicites", async () => {
    const { site, a1, a2 } = await seedTwoAudits();
    const body = await json(await call("compare", "GET", site.id, "compare"));
    expect(body.to.id).toBe(a2.id);
    expect(body.from.id).toBe(a1.id);
    expect(body.score).toEqual({ from: 70, to: 80, delta: 10 });
    expect(body.pages).toEqual({ added: 1, removed: 0 });
    const explicit = await json(await call("compare", "GET", site.id, `compare?vers=${a2.id}&depuis=${a1.id}`));
    expect(explicit.to.id).toBe(a2.id);
  });

  it("erreurs : 404 site/audit, 400 identiques, 409 non terminé ou purgé", async () => {
    const { site, a1, a2 } = await seedTwoAudits();
    expect((await call("compare", "GET", "inconnu", "compare")).status).toBe(404);
    expect((await call("compare", "GET", site.id, "compare?vers=zzz")).status).toBe(404);
    expect((await call("compare", "GET", site.id, `compare?vers=${a2.id}&depuis=${a2.id}`)).status).toBe(400);
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    expect((await call("compare", "GET", site.id, `compare?vers=${running.id}&depuis=${a1.id}`)).status).toBe(409);
    await t.db.prisma.siteAudit.update({ where: { id: a1.id }, data: { detailsPurgedAt: new Date() } });
    expect((await call("compare", "GET", site.id, `compare?vers=${a2.id}&depuis=${a1.id}`)).status).toBe(409);
  });

  it("historique et évolution", async () => {
    const { site, a1, a2 } = await seedTwoAudits();
    const hist = await json<{ id: string; startedAt: string }[]>(await call("historique", "GET", site.id, "compare/historique?limite=1"));
    expect(hist.map((h) => h.id)).toEqual([a2.id]);
    expect(typeof hist[0].startedAt).toBe("string");
    const all = await json<{ id: string }[]>(await call("historique", "GET", site.id, "compare/historique"));
    expect(all.map((h) => h.id)).toEqual([a2.id, a1.id]);
    const evo = await json<{ auditId: string; date: string }[]>(await call("evolution", "GET", site.id, "compare/evolution?jours=30"));
    expect(evo.map((p) => p.auditId)).toEqual([a1.id, a2.id]);
    expect(evo[0].date).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(await json(await call("evolution", "GET", site.id, "compare/evolution?jours=5"))).toHaveLength(1);
    expect((await call("historique", "GET", site.id, "compare/historique?limite=0")).status).toBe(400);
    expect((await call("evolution", "GET", site.id, "compare/evolution?jours=x")).status).toBe(400);
    expect((await call("historique", "GET", "inconnu", "compare/historique")).status).toBe(404);
    expect((await call("evolution", "GET", "inconnu", "compare/evolution")).status).toBe(404);
  });

  it("pages ajoutées ou disparues", async () => {
    const { site } = await seedTwoAudits();
    const added = await json(await call("comparePages", "GET", site.id, "compare/pages?type=ajoutees"));
    expect(added).toMatchObject({ total: 1, urls: [u("p2")] });
    const removed = await json(await call("comparePages", "GET", site.id, "compare/pages?type=disparues"));
    expect(removed).toMatchObject({ total: 0, urls: [] });
    expect((await call("comparePages", "GET", site.id, "compare/pages")).status).toBe(400);
    expect((await call("comparePages", "GET", site.id, "compare/pages?type=autre")).status).toBe(400);
    expect((await call("comparePages", "GET", "inconnu", "compare/pages?type=ajoutees")).status).toBe(404);
  });

  it("pages concernées par un contrôle : nouveaux et corrigés", async () => {
    const { site } = await seedTwoAudits();
    const fresh = await json(await call("compareIssues", "GET", site.id, "compare/problemes?controle=page-http-4xx&type=nouveaux"));
    expect(fresh).toMatchObject({ total: 1, urls: [u("p0")] });
    const fixed = await json(await call("compareIssues", "GET", site.id, "compare/problemes?controle=page-http-4xx&type=corriges"));
    expect(fixed).toMatchObject({ total: 1, urls: [u("p1")] });
    expect((await call("compareIssues", "GET", site.id, "compare/problemes?type=nouveaux")).status).toBe(400);
    expect((await call("compareIssues", "GET", site.id, "compare/problemes?controle=page-http-4xx")).status).toBe(400);
    expect((await call("compareIssues", "GET", site.id, "compare/problemes?controle=inconnu&type=nouveaux")).status).toBe(404);
    expect((await call("compareIssues", "GET", "inconnu", "compare/problemes?controle=page-http-4xx&type=nouveaux")).status).toBe(404);
  });
});

describe("authentification et origine (proxy)", () => {
  beforeEach(() => {
    vi.stubEnv("DASHBOARD_PASSWORD", "mot-de-passe");
    vi.stubEnv("ENCRYPTION_KEY", "cle");
  });
  afterEach(() => vi.unstubAllEnvs());

  const viaProxy = async (method: string, path: string, headers: Record<string, string> = {}) => {
    const { proxy } = await import("@/proxy");
    return proxy(new NextRequest(`http://dashboard.test/api/seo/site-1/audit/${path}`, { method, headers }));
  };

  it.each(["issues", "checks", "custom-checks", "pages", "compare"])("401 sans session sur /audit/%s", async (path) => {
    const res = await viaProxy("GET", path);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Non authentifié." });
  });

  it.each([
    ["POST", "custom-checks"],
    ["PATCH", "checks/url-uppercase"],
    ["DELETE", "custom-checks/abc"],
    ["POST", "pages"],
  ])("403 pour une écriture %s d'une autre origine sur /audit/%s", async (method, path) => {
    const res = await viaProxy(method, path, { origin: "https://evil.example", host: "dashboard.test" });
    expect(res.status).toBe(403);
  });
});

describe("le processus web ne calcule plus", () => {
  const valid = { name: "Pages lentes", severity: "WARNING", report: "performance", filter: slow };
  const requestedAt = async (auditId: string) => (await t.db.prisma.siteAudit.findUniqueOrThrow({ where: { id: auditId }, select: { reevaluateRequestedAt: true } })).reevaluateRequestedAt;

  it("PATCH checks/[checkId], POST/PATCH/DELETE custom-checks : 202 recalculating, demande posée en base, reevaluateAudit jamais appelé", async () => {
    const { site, a2: last } = await seedTwoAudits();
    expect(await requestedAt(last.id)).toBeNull();
    const before = Date.now();

    const patched = await call("check", "PATCH", site.id, "checks/url-uppercase", { body: { enabled: false }, params: { checkId: "url-uppercase" } });
    expect(patched.status).toBe(202);
    expect(await json(patched)).toMatchObject({ recalculating: true });
    const first = await requestedAt(last.id);
    expect(first).not.toBeNull();
    expect(first!.getTime()).toBeGreaterThanOrEqual(before - 1000);

    await new Promise((r) => setTimeout(r, 5));
    const created = await call("customs", "POST", site.id, "custom-checks", { body: valid });
    expect(created.status).toBe(202);
    const createdBody = await json(created);
    expect(createdBody).toMatchObject({ recalculating: true });
    const second = await requestedAt(last.id);
    expect(second!.getTime()).toBeGreaterThan(first!.getTime());
    const { check } = createdBody;

    const cp = await call("custom", "PATCH", site.id, `custom-checks/${check.id}`, { body: { enabled: false }, params: { checkId: check.id } });
    expect(cp.status).toBe(202);
    expect(await json(cp)).toMatchObject({ recalculating: true });
    const del = await call("custom", "DELETE", site.id, `custom-checks/${check.id}`, { params: { checkId: check.id } });
    expect(del.status).toBe(202);
    expect(await json(del)).toEqual({ ok: true, recalculating: true });

    expect(await requestedAt(last.id)).not.toBeNull();
    // Preuve : aucun calcul dans le processus web.
    expect(reevaluateAudit).not.toHaveBeenCalled();
    // Seul le dernier audit lisible est demandé.
    const others = await t.db.prisma.siteAudit.findMany({ where: { siteId: site.id, id: { not: last.id } }, select: { reevaluateRequestedAt: true } });
    expect(others.every((o) => o.reevaluateRequestedAt === null)).toBe(true);
  });

  it("sans audit lisible : pas de 202, rien en base, reevaluateAudit jamais appelé", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, { status: "RUNNING" });
    const patched = await call("check", "PATCH", site.id, "checks/url-uppercase", { body: { enabled: false }, params: { checkId: "url-uppercase" } });
    expect(patched.status).toBe(200);
    const created = await call("customs", "POST", site.id, "custom-checks", { body: valid });
    expect(created.status).toBe(201);
    expect(await t.db.prisma.siteAudit.count({ where: { reevaluateRequestedAt: { not: null } } })).toBe(0);
    expect(reevaluateAudit).not.toHaveBeenCalled();
  });
});

describe("impact Search Console, score d'optimisation", () => {
  // Dernier jour Search Console = avant-hier (l'audit le plus récent date d'hier) : jamais périmé, quelle que soit la date du jour.
  const lastDay = ago(2).toISOString().slice(0, 10);
  const gscRow = (siteId: string, page: string, impressions: number, clicks: number, date = lastDay) => ({ siteId, date, page, impressions, clicks, positionSum: 0 });
  async function seedGsc(siteId: string) {
    await t.db.prisma.gscPageDay.createMany({ data: [gscRow(siteId, u("p0"), 100, 10), gscRow(siteId, "https://www.exemple.com/p1/", 500, 20)] });
  }

  it("issues : tri par impact par défaut avec données, ?tri=gravite et ?tri=impact explicites, valeur inconnue 400", async () => {
    const { site } = await seedTwoAudits();
    await seedGsc(site.id);
    const body = await json(await call("issues", "GET", site.id, "issues"));
    expect(body.sort).toBe("impact");
    expect(body.impact).toEqual({ hasGscData: true, windowStart: shiftDay(lastDay, -27), windowEnd: lastDay, staleLastDay: null });
    expect(body.issues.map((i: { checkId: string }) => i.checkId)).toEqual(["url-uppercase", "page-http-4xx", "sitemap-missing"]);
    expect(body.issues[0]).toMatchObject({ impressions: 500, clicks: 20 });
    expect(body.issues[2]).toMatchObject({ impressions: null, clicks: null });
    expect(typeof body.issues[0].sampleIssueId).toBe("number");
    const grav = await json(await call("issues", "GET", site.id, "issues?tri=gravite"));
    expect(grav.sort).toBe("severity");
    expect(grav.issues[0].checkId).toBe("page-http-4xx");
    expect((await json(await call("issues", "GET", site.id, "issues?tri=impact"))).sort).toBe("impact");
    const bad = await call("issues", "GET", site.id, "issues?tri=hasard");
    expect(bad.status).toBe(400);
    expect((await json<{ error: string }>(bad)).error).toContain("tri");
  });

  it("issues, issues/top, issues/pages et pages : données périmées -> staleLastDay, aucun impact, tri par gravité", async () => {
    const { site } = await seedTwoAudits();
    const old = ago(1 + 11).toISOString().slice(0, 10); // 11 jours avant la fin du dernier audit
    await t.db.prisma.gscPageDay.createMany({ data: [gscRow(site.id, u("p0"), 100, 10, old), gscRow(site.id, "https://www.exemple.com/p1/", 500, 20, old)] });
    const body = await json(await call("issues", "GET", site.id, "issues"));
    expect(body.sort).toBe("severity");
    expect(body.impact).toEqual({ hasGscData: false, windowStart: null, windowEnd: null, staleLastDay: old });
    expect(body.issues.every((i: { impressions: number | null }) => i.impressions === null)).toBe(true);
    expect((await json(await call("top", "GET", site.id, "issues/top"))).impact.staleLastDay).toBe(old);
    const pagesOfCheck = await json(await call("issuePages", "GET", site.id, "issues/pages?controle=url-uppercase"));
    expect(pagesOfCheck).toMatchObject({ hasGscData: false, gscStaleLastDay: old });
    const explorer = await json(await call("pages", "GET", site.id, "pages?colonnes=url"));
    expect(explorer).toMatchObject({ hasGscData: false, gscStaleLastDay: old });
    expect(explorer.rows.every((r: { gscImpressions: number | null }) => r.gscImpressions === null)).toBe(true);
  });

  it("issues : sans donnée Search Console, tri par gravité et impacts nuls ; « tri=impact » retombe sur la gravité", async () => {
    const { site } = await seedTwoAudits();
    const body = await json(await call("issues", "GET", site.id, "issues"));
    expect(body.sort).toBe("severity");
    expect(body.impact).toEqual({ hasGscData: false, windowStart: null, windowEnd: null, staleLastDay: null });
    expect(body.issues.every((i: { impressions: number | null; clicks: number | null }) => i.impressions === null && i.clicks === null)).toBe(true);
    expect((await json(await call("issues", "GET", site.id, "issues?tri=impact"))).sort).toBe("severity");
  });

  it("issues/pages : issueId, impressions et clics de chaque page", async () => {
    const { site } = await seedTwoAudits();
    await seedGsc(site.id);
    const body = await json(await call("issuePages", "GET", site.id, "issues/pages?controle=page-http-4xx"));
    expect(body.hasGscData).toBe(true);
    expect(body.rows[0]).toMatchObject({ url: u("p0"), impressions: 100, clicks: 10 });
    expect(typeof body.rows[0].issueId).toBe("number");
    const siteLevel = await json(await call("issuePages", "GET", site.id, "issues/pages?controle=sitemap-missing"));
    expect(siteLevel.rows[0]).toMatchObject({ pageId: null, impressions: null, clicks: null });
    expect(typeof siteLevel.rows[0].issueId).toBe("number");
  });

  it("pages : gscImpressions et gscClicks par ligne, nuls pour une page inconnue ; hasGscData faux sans données", async () => {
    const { site } = await seedTwoAudits();
    const sans = await json(await call("pages", "GET", site.id, "pages"));
    expect(sans.hasGscData).toBe(false);
    expect(sans.rows.every((r: { gscImpressions: number | null }) => r.gscImpressions === null)).toBe(true);
    await seedGsc(site.id);
    const body = await json(await call("pages", "GET", site.id, "pages?colonnes=url&tri=url:asc"));
    expect(body.hasGscData).toBe(true);
    expect(body.rows.map((r: { url: string; gscImpressions: number | null; gscClicks: number | null }) => [r.url, r.gscImpressions, r.gscClicks])).toEqual([
      [u("p0"), 100, 10],
      [u("p1"), 500, 20],
      [u("p2"), null, null],
    ]);
  });

  it("pages : colonnes d'images listées par la route colonnes et acceptées par l'explorateur", async () => {
    const { site } = await seedTwoAudits();
    const cols = await json<{ columns: { key: string; label: string; type: string }[] }>(await call("colonnes", "GET", site.id, "pages/colonnes"));
    expect(cols.columns.find((c) => c.key === "imagesLegacyFormat")).toMatchObject({ label: "Images au format ancien", type: "number" });
    expect(cols.columns.find((c) => c.key === "imagesWithoutSize")).toMatchObject({ label: "Images sans largeur ou sans hauteur", type: "number" });
    const filtre = encodeURIComponent(JSON.stringify({ combinator: "and", children: [{ field: "imagesWithoutSize", op: "isEmpty" }] }));
    const res = await call("pages", "GET", site.id, `pages?colonnes=url,imagesLegacyFormat,imagesWithoutSize&filtre=${filtre}`);
    expect(res.status).toBe(200);
    expect((await json(res)).total).toBe(3);
  });

  it("compare, historique, évolution : score d'optimisation, audit antérieur (nul) sans erreur", async () => {
    const { site, a1, a2 } = await seedTwoAudits();
    await t.db.prisma.siteAudit.update({ where: { id: a2.id }, data: { optimizationScore: 61.2 } });
    const cmp = await json(await call("compare", "GET", site.id, "compare"));
    expect(cmp.optimizationScore).toEqual({ from: null, to: 61.2, delta: null });
    expect(cmp.to.optimizationScore).toBe(61.2);
    expect(cmp.from.optimizationScore).toBeNull();
    await t.db.prisma.siteAudit.update({ where: { id: a1.id }, data: { optimizationScore: 50 } });
    expect((await json(await call("compare", "GET", site.id, "compare"))).optimizationScore).toEqual({ from: 50, to: 61.2, delta: 11.2 });
    const hist = await json<{ id: string; optimizationScore: number | null }[]>(await call("historique", "GET", site.id, "compare/historique"));
    expect(hist.map((h) => [h.id, h.optimizationScore])).toEqual([[a2.id, 61.2], [a1.id, 50]]);
    await t.db.prisma.siteAudit.update({ where: { id: a1.id }, data: { optimizationScore: null } });
    const evo = await json<{ auditId: string; optimizationScore: number | null }[]>(await call("evolution", "GET", site.id, "compare/evolution"));
    expect(evo.map((p) => [p.auditId, p.optimizationScore])).toEqual([[a1.id, null], [a2.id, 61.2]]);
  });
});
