import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";

/** Route `audit/recalcul` contre une VRAIE base SQLite temporaire. */

let t: TestDb;
type Handler = (req: NextRequest, ctx: never) => Promise<Response>;
let get: Handler;

beforeAll(async () => {
  t = await openTestDb("mc-audit-recalcul-");
  get = (await import("./route")).GET as never;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
});

afterEach(() => vi.restoreAllMocks());

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const done = (days: number, over: Record<string, unknown> = {}) => ({ status: "SUCCESS", startedAt: ago(days), finishedAt: ago(days), ...over });
const call = (siteId: string, query = "") =>
  get(new NextRequest(`http://localhost/api/seo/${siteId}/audit/recalcul${query}`), { params: Promise.resolve({ siteId }) } as never);

describe("GET audit/recalcul", () => {
  it("site inconnu : 404", async () => {
    expect((await call("inconnu")).status).toBe(404);
  });

  it("aucun audit : { recalculating: false }", async () => {
    const site = await seedSite(t);
    const res = await call(site.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ recalculating: false });
  });

  it("demande posée : vrai ; sans demande : faux ; en-tête no-store", async () => {
    const site = await seedSite(t);
    const audit = await seedAudit(t, site.id, done(1));
    const sans = await call(site.id);
    expect(await sans.json()).toEqual({ recalculating: false });
    await t.db.prisma.siteAudit.update({ where: { id: audit.id }, data: { reevaluateRequestedAt: new Date() } });
    const avec = await call(site.id);
    expect(avec.headers.get("Cache-Control")).toBe("no-store");
    expect(await avec.json()).toEqual({ recalculating: true });
    expect(await (await call(site.id, `?audit=${audit.id}`)).json()).toEqual({ recalculating: true });
  });

  it("audit explicite d'un autre site ou inconnu : 404 ; non terminé ou purgé : 409", async () => {
    const site = await seedSite(t);
    const other = await seedSite(t);
    const foreign = await seedAudit(t, other.id, done(1));
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    const purged = await seedAudit(t, site.id, done(2, { detailsPurgedAt: new Date() }));
    expect((await call(site.id, `?audit=${foreign.id}`)).status).toBe(404);
    expect((await call(site.id, "?audit=inconnu")).status).toBe(404);
    expect((await call(site.id, `?audit=${running.id}`)).status).toBe(409);
    expect((await call(site.id, `?audit=${purged.id}`)).status).toBe(409);
  });

  it("une seule lecture, sans toucher aux problèmes ni aux pages", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, done(1, { reevaluateRequestedAt: new Date() }));
    const { prisma } = t.db;
    const lecture = vi.spyOn(prisma.site, "findUnique");
    const autres = [
      vi.spyOn(prisma.auditIssue, "findMany"),
      vi.spyOn(prisma.auditIssue, "count"),
      vi.spyOn(prisma.auditIssue, "groupBy"),
      vi.spyOn(prisma.auditPage, "findMany"),
      vi.spyOn(prisma.siteAudit, "findFirst"),
      vi.spyOn(prisma.siteAudit, "findUnique"),
    ];
    await call(site.id);
    expect(lecture).toHaveBeenCalledTimes(1);
    for (const spy of autres) expect(spy).not.toHaveBeenCalled();
  });
});
