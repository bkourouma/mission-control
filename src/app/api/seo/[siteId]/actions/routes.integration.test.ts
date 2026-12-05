import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SeoTaskDto, TaskMarker } from "@/lib/seo/actions/types";

/** Routes /api/seo/[siteId]/actions/{taches,marqueurs}/** contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let listRoute: typeof import("./taches/route");
let itemRoute: typeof import("./taches/[taskId]/route");
let auditRoute: typeof import("./taches/depuis-audit/route");
let alertRoute: typeof import("./taches/depuis-alerte/route");
let markersRoute: typeof import("./marqueurs/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-actroutes-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listRoute = await import("./taches/route");
  itemRoute = await import("./taches/[taskId]/route");
  auditRoute = await import("./taches/depuis-audit/route");
  alertRoute = await import("./taches/depuis-alerte/route");
  markersRoute = await import("./marqueurs/route");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoTask.deleteMany();
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.site.deleteMany();
});

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
const json = async <T>(res: Response) => (await res.json()) as T;
const mkSite = (name: string, data: Record<string, unknown> = {}) =>
  db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, ...data } });

type ListCtx = Parameters<typeof listRoute.GET>[1];
type ItemCtx = Parameters<typeof itemRoute.GET>[1];
type AuditCtx = Parameters<typeof auditRoute.POST>[1];
type AlertCtx = Parameters<typeof alertRoute.POST>[1];
type MarkersCtx = Parameters<typeof markersRoute.GET>[1];

const base = (siteId: string) => `/${siteId}/actions/taches`;
const listCtx = (siteId: string) => ctx<ListCtx>({ siteId });
const itemCtx = (siteId: string, taskId: string) => ctx<ItemCtx>({ siteId, taskId });

async function create(siteId: string, body: unknown = { title: "Corriger les titres" }) {
  const res = await listRoute.POST(req("POST", base(siteId), body), listCtx(siteId));
  expect(res.status).toBe(201);
  return (await json<{ task: SeoTaskDto }>(res)).task;
}

async function mkAuditIssue(siteId: string) {
  const audit = await db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS" } });
  const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: `https://${siteId}.test/page` } });
  return db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "page-http-4xx", pageId: page.id, severity: "ERROR" } });
}

const mkAlert = (siteId: string, key: string) =>
  db.prisma.seoAlert.create({ data: { siteId, kind: "custom", dedupKey: `test:${key}`, subject: "mot", title: "Chute de position", severity: "critical" } });

/** Aucun détail interne ne doit sortir dans un message d'erreur. */
function expectCleanError(body: { error?: string }) {
  expect(typeof body.error).toBe("string");
  expect(body.error).not.toMatch(/prisma|sqlite|stack|at \w+ \(|\.ts|Error:|undefined|ZodError/i);
}

describe("GET/POST /actions/taches", () => {
  it("ignore l'origine fournie par le client : la tâche est toujours « manual »", async () => {
    const site = await mkSite("Alpha");
    const t = await create(site.id, { title: "Libre", sourceKind: "alert", sourceId: "al-1" });
    expect(t).toMatchObject({ sourceKind: "manual", sourceId: null });
  });

  it("crée (201 { task }) puis liste avec filtres et limite", async () => {
    const site = await mkSite("Alpha");
    const a = await create(site.id, { title: "  Titre A  ", priority: "HIGH", type: "content", dueDate: "2026-11-01" });
    expect(a).toMatchObject({ siteId: site.id, title: "Titre A", priority: "HIGH", type: "content", status: "TODO", sourceKind: "manual", completedAt: null });
    await create(site.id, { title: "Titre B", status: "DONE" });
    await create(site.id, { title: "Titre C", type: "technical" });

    const res = await listRoute.GET(req("GET", base(site.id)), listCtx(site.id));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const all = await json<{ tasks: SeoTaskDto[] }>(res);
    expect(all.tasks).toHaveLength(3);
    expect(all.tasks.at(-1)?.title).toBe("Titre B");

    const done = await json<{ tasks: SeoTaskDto[] }>(await listRoute.GET(req("GET", `${base(site.id)}?status=DONE`), listCtx(site.id)));
    expect(done.tasks.map((t) => t.title)).toEqual(["Titre B"]);
    const tech = await json<{ tasks: SeoTaskDto[] }>(await listRoute.GET(req("GET", `${base(site.id)}?type=technical&priority=NORMAL`), listCtx(site.id)));
    expect(tech.tasks.map((t) => t.title)).toEqual(["Titre C"]);
    const one = await json<{ tasks: SeoTaskDto[] }>(await listRoute.GET(req("GET", `${base(site.id)}?limit=1&status=&autre=1`), listCtx(site.id)));
    expect(one.tasks).toHaveLength(1);
  });

  it("GET : filtre ou limite invalide 400 en français", async () => {
    const site = await mkSite("Alpha");
    for (const q of ["status=NOPE", "type=zzz", "priority=MAX", "limit=0", "limit=501", "limit=abc"]) {
      const res = await listRoute.GET(req("GET", `${base(site.id)}?${q}`), listCtx(site.id));
      expect(res.status, q).toBe(400);
      const body = await json<{ error: string }>(res);
      expect(body.error).toMatch(/paramètre/);
      expectCleanError(body);
    }
  });

  it("POST : JSON invalide, corps vide, champ inconnu, valeurs incorrectes => 400 propre", async () => {
    const site = await mkSite("Alpha");
    const c = listCtx(site.id);
    const bodies: unknown[] = ["pas du json", "", { title: "" }, { title: "ok", inconnu: 1 }, { title: "ok", status: "FINI" }, { title: "ok", dueDate: "2026-13-45" }, { title: 12 }, { sourceKind: "alert" }, ["x"]];
    for (const b of bodies) {
      const res = await listRoute.POST(req("POST", base(site.id), b), c);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expectCleanError(await json<{ error: string }>(res));
    }
    expect(await db.prisma.seoTask.count()).toBe(0);
    const unknownField = await json<{ error: string }>(await listRoute.POST(req("POST", base(site.id), { title: "ok", siteId: "autre" }), c));
    expect(unknownField.error).toContain("siteId");
  });

  it("POST : corps trop gros (plafond de 64 Kio) => 400, sans rien créer", async () => {
    const site = await mkSite("Alpha");
    const res = await listRoute.POST(req("POST", base(site.id), { title: "ok", description: "x".repeat(70 * 1024) }), listCtx(site.id));
    expect(res.status).toBe(400);
    const body = await json<{ error: string }>(res);
    expect(body.error).toContain("trop volumineux");
    expect(body.error).toContain(String(64 * 1024));
    expect(await db.prisma.seoTask.count()).toBe(0);
    // sans content-length déclaré (corps en flux) : même refus
    const stream = new Request("http://localhost/api/seo/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "ok", description: "x".repeat(70 * 1024) }),
    });
    stream.headers.delete("content-length");
    expect((await listRoute.POST(stream, listCtx(site.id))).status).toBe(400);
  });

  it("site inconnu 404 (lecture et écriture) ; aucune fuite entre sites", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    expect((await listRoute.GET(req("GET", base("inconnu")), listCtx("inconnu"))).status).toBe(404);
    expect((await listRoute.POST(req("POST", base("inconnu"), { title: "x" }), listCtx("inconnu"))).status).toBe(404);
    await create(a.id, { title: "Secret d'Alpha" });
    const list = await json<{ tasks: SeoTaskDto[] }>(await listRoute.GET(req("GET", base(b.id)), listCtx(b.id)));
    expect(list.tasks).toEqual([]);
  });

  it("site archivé : lecture possible, écriture 409 avec code", async () => {
    const site = await mkSite("Alpha");
    await create(site.id, { title: "Avant archivage" });
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    const read = await listRoute.GET(req("GET", base(site.id)), listCtx(site.id));
    expect(read.status).toBe(200);
    expect((await json<{ tasks: unknown[] }>(read)).tasks).toHaveLength(1);
    const write = await listRoute.POST(req("POST", base(site.id), { title: "Après" }), listCtx(site.id));
    expect(write.status).toBe(409);
    expect(await json<{ code: string; error: string }>(write)).toMatchObject({
      code: "site_archived",
      error: "Ce site est archivé : désarchivez-le pour modifier son plan d'actions.",
    });
    expect(await db.prisma.seoTask.count()).toBe(1);
  });
});

describe("GET/PATCH/DELETE /actions/taches/[taskId]", () => {
  it("GET renvoie { task } ; tâche inconnue 404", async () => {
    const site = await mkSite("Alpha");
    const t = await create(site.id);
    const res = await itemRoute.GET(req("GET", `${base(site.id)}/${t.id}`), itemCtx(site.id, t.id));
    expect(res.status).toBe(200);
    expect(await json<{ task: SeoTaskDto }>(res)).toEqual({ task: t });
    const missing = await itemRoute.GET(req("GET", `${base(site.id)}/zzz`), itemCtx(site.id, "zzz"));
    expect(missing.status).toBe(404);
    expectCleanError(await json<{ error: string }>(missing));
    expect((await itemRoute.GET(req("GET", `${base("inconnu")}/${t.id}`), itemCtx("inconnu", t.id))).status).toBe(404);
  });

  it("PATCH modifie ; completedAt posé au passage à DONE puis effacé au retour", async () => {
    const site = await mkSite("Alpha");
    const t = await create(site.id);
    const c = itemCtx(site.id, t.id);
    const patch = async (body: unknown) => itemRoute.PATCH(req("PATCH", `${base(site.id)}/${t.id}`, body), c);

    const edited = await json<{ task: SeoTaskDto }>(await patch({ title: "Nouveau titre", assignee: "Awa", dueDate: "2026-12-01", priority: "URGENT" }));
    expect(edited.task).toMatchObject({ title: "Nouveau titre", assignee: "Awa", dueDate: "2026-12-01", priority: "URGENT", completedAt: null });

    const done = await json<{ task: SeoTaskDto }>(await patch({ status: "DONE" }));
    expect(done.task.status).toBe("DONE");
    expect(done.task.completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const again = await json<{ task: SeoTaskDto }>(await patch({ title: "Encore" }));
    expect(again.task.completedAt).toBe(done.task.completedAt);

    const reopened = await json<{ task: SeoTaskDto }>(await patch({ status: "DOING", dueDate: null }));
    expect(reopened.task).toMatchObject({ status: "DOING", completedAt: null, dueDate: null });
  });

  it("PATCH : corps invalide, vide, champ inconnu ou non modifiable, trop gros => 400", async () => {
    const site = await mkSite("Alpha");
    const t = await create(site.id);
    const c = itemCtx(site.id, t.id);
    const bodies: unknown[] = ["{pas json", {}, { inconnu: 1 }, { sourceKind: "alert" }, { sourceId: "x" }, { status: "FINI" }, { title: "" }];
    for (const b of bodies) {
      const res = await itemRoute.PATCH(req("PATCH", `${base(site.id)}/${t.id}`, b), c);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expectCleanError(await json<{ error: string }>(res));
    }
    const big = await itemRoute.PATCH(req("PATCH", `${base(site.id)}/${t.id}`, { description: "x".repeat(70 * 1024) }), c);
    expect(big.status).toBe(400);
    expect((await json<{ error: string }>(big)).error).toContain("trop volumineux");
    expect((await json<{ task: SeoTaskDto }>(await itemRoute.GET(req("GET", "/x"), c))).task.title).toBe("Corriger les titres");
  });

  it("ISOLATION : la tâche d'un autre site est introuvable en lecture, modification et suppression", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const t = await create(a.id, { title: "Tâche d'Alpha" });
    const other = itemCtx(b.id, t.id);
    const get = await itemRoute.GET(req("GET", `${base(b.id)}/${t.id}`), other);
    expect(get.status).toBe(404);
    expect(JSON.stringify(await json(get))).not.toContain("Alpha");
    expect((await itemRoute.PATCH(req("PATCH", `${base(b.id)}/${t.id}`, { title: "Piraté" }), other)).status).toBe(404);
    expect((await itemRoute.DELETE(req("DELETE", `${base(b.id)}/${t.id}`), other)).status).toBe(404);
    const row = await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row).toMatchObject({ title: "Tâche d'Alpha", siteId: a.id });
  });

  it("DELETE supprime ({ deleted: true }) puis 404 ; site inconnu 404", async () => {
    const site = await mkSite("Alpha");
    const t = await create(site.id);
    const c = itemCtx(site.id, t.id);
    const res = await itemRoute.DELETE(req("DELETE", `${base(site.id)}/${t.id}`), c);
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ deleted: true });
    expect(await db.prisma.seoTask.count()).toBe(0);
    expect((await itemRoute.DELETE(req("DELETE", `${base(site.id)}/${t.id}`), c)).status).toBe(404);
    expect((await itemRoute.DELETE(req("DELETE", "/x"), itemCtx("inconnu", t.id))).status).toBe(404);
  });

  it("site archivé : GET possible, PATCH et DELETE 409 sans rien changer", async () => {
    const site = await mkSite("Alpha");
    const t = await create(site.id);
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    const c = itemCtx(site.id, t.id);
    expect((await itemRoute.GET(req("GET", "/x"), c)).status).toBe(200);
    expect((await itemRoute.PATCH(req("PATCH", "/x", { status: "DONE" }), c)).status).toBe(409);
    expect((await itemRoute.DELETE(req("DELETE", "/x"), c)).status).toBe(409);
    expect(await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } })).toMatchObject({ status: "TODO", completedAt: null });
  });
});

describe("POST /actions/taches/depuis-audit", () => {
  const post = (siteId: string, body: unknown) => auditRoute.POST(req("POST", `${base(siteId)}/depuis-audit`, body), ctx<AuditCtx>({ siteId }));

  it("crée (201 created=true), puis 200 created=false sans doublon", async () => {
    const site = await mkSite("Alpha");
    const issue = await mkAuditIssue(site.id);
    const first = await post(site.id, { issueId: issue.id });
    expect(first.status).toBe(201);
    const a = await json<{ task: SeoTaskDto; created: boolean }>(first);
    expect(a.created).toBe(true);
    expect(a).toHaveProperty("ideaId", null); // aucune idée équivalente en base : la réponse le dit
    expect(a.task).toMatchObject({ siteId: site.id, sourceKind: "audit_issue", sourceId: `check:${issue.checkId}`, type: "technical", priority: "HIGH" });
    const second = await post(site.id, { issueId: issue.id });
    expect(second.status).toBe(200);
    const b = await json<{ task: SeoTaskDto; created: boolean }>(second);
    expect(b).toMatchObject({ created: false });
    expect(b.task.id).toBe(a.task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("une autre page touchée par le même contrôle renvoie la même tâche (200, created=false) ; le titre cite les pages", async () => {
    const site = await mkSite("Alpha");
    const issue = await mkAuditIssue(site.id);
    const page2 = await db.prisma.auditPage.create({ data: { auditId: issue.auditId, url: `https://${site.id}.test/autre` } });
    const sibling = await db.prisma.auditIssue.create({ data: { auditId: issue.auditId, checkId: issue.checkId, pageId: page2.id, severity: "ERROR" } });
    const first = await json<{ task: SeoTaskDto; created: boolean }>(await post(site.id, { issueId: issue.id }));
    expect(first.created).toBe(true);
    expect(first.task.title).toBe("Pages en erreur 4xx (2 pages)");
    expect(first.task.description).toContain("Pages concernées : 2");
    const res = await post(site.id, { issueId: sibling.id });
    expect(res.status).toBe(200);
    const again = await json<{ task: SeoTaskDto; created: boolean }>(res);
    expect(again.created).toBe(false);
    expect(again.task.id).toBe(first.task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("ISOLATION : un problème d'un autre site ou inconnu => 404, rien créé", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const issue = await mkAuditIssue(a.id);
    const res = await post(b.id, { issueId: issue.id });
    expect(res.status).toBe(404);
    expectCleanError(await json<{ error: string }>(res));
    expect((await post(a.id, { issueId: 999_999 })).status).toBe(404);
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("corps invalide, champ inconnu, id non entier ou négatif => 400 ; site inconnu 404 ; archivé 409", async () => {
    const site = await mkSite("Alpha");
    const issue = await mkAuditIssue(site.id);
    const bodies: unknown[] = ["pas json", {}, { issueId: "12" }, { issueId: 1.5 }, { issueId: 0 }, { issueId: -3 }, { issueId: issue.id, assignee: "x" }, { issueId: null }];
    for (const b of bodies) {
      const res = await post(site.id, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expectCleanError(await json<{ error: string }>(res));
    }
    const big = await post(site.id, { issueId: issue.id, bruit: "x".repeat(70 * 1024) });
    expect(big.status).toBe(400);
    expect((await json<{ error: string }>(big)).error).toContain("trop volumineux");
    expect((await post("inconnu", { issueId: issue.id })).status).toBe(404);
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    expect((await post(site.id, { issueId: issue.id })).status).toBe(409);
    expect(await db.prisma.seoTask.count()).toBe(0);
  });
});

describe("POST /actions/taches/depuis-alerte", () => {
  const post = (siteId: string, body: unknown) => alertRoute.POST(req("POST", `${base(siteId)}/depuis-alerte`, body), ctx<AlertCtx>({ siteId }));

  it("crée (201 created=true), puis 200 created=false sans doublon", async () => {
    const site = await mkSite("Alpha");
    const alert = await mkAlert(site.id, "a1");
    const first = await post(site.id, { alertId: alert.id });
    expect(first.status).toBe(201);
    const a = await json<{ task: SeoTaskDto; created: boolean }>(first);
    expect(a).toMatchObject({ created: true });
    expect(a.task).toMatchObject({ siteId: site.id, sourceKind: "alert", sourceId: alert.id, priority: "URGENT", title: "Chute de position" });
    const second = await post(site.id, { alertId: alert.id });
    expect(second.status).toBe(200);
    expect(await json<{ created: boolean; task: SeoTaskDto }>(second)).toMatchObject({ created: false, task: { id: a.task.id } });
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("ISOLATION : une alerte d'un autre site ou inconnue => 404", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const alert = await mkAlert(a.id, "a2");
    const res = await post(b.id, { alertId: alert.id });
    expect(res.status).toBe(404);
    expectCleanError(await json<{ error: string }>(res));
    expect((await post(a.id, { alertId: "inconnue" })).status).toBe(404);
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("corps invalide, champ inconnu, type incorrect => 400 ; site inconnu 404 ; archivé 409", async () => {
    const site = await mkSite("Alpha");
    const alert = await mkAlert(site.id, "a3");
    const bodies: unknown[] = ["{", {}, { alertId: 12 }, { alertId: "" }, { alertId: "   " }, { alertId: alert.id, extra: true }];
    for (const b of bodies) {
      const res = await post(site.id, b);
      expect(res.status, JSON.stringify(b)).toBe(400);
      expectCleanError(await json<{ error: string }>(res));
    }
    const big = await post(site.id, { alertId: "x".repeat(70 * 1024) });
    expect(big.status).toBe(400);
    expect((await json<{ error: string }>(big)).error).toContain("trop volumineux");
    expect((await post("inconnu", { alertId: alert.id })).status).toBe(404);
    await db.prisma.site.update({ where: { id: site.id }, data: { archivedAt: new Date() } });
    expect((await post(site.id, { alertId: alert.id })).status).toBe(409);
    expect(await db.prisma.seoTask.count()).toBe(0);
  });
});

describe("GET /actions/marqueurs", () => {
  const get = (siteId: string, qs: string) => markersRoute.GET(req("GET", `/${siteId}/actions/marqueurs${qs}`), ctx<MarkersCtx>({ siteId }));
  const seedDone = (siteId: string, title: string, completedAt: string, status = "DONE") =>
    db.prisma.seoTask.create({ data: { siteId, title, status, completedAt: new Date(completedAt) } });

  it("renvoie les tâches faites de l'intervalle (bornes comprises), de ce site seulement", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    await seedDone(a.id, "Avant", "2026-09-30T23:59:59.000Z");
    await seedDone(a.id, "Début", "2026-10-01T00:00:00.000Z");
    await seedDone(a.id, "Fin", "2026-10-31T23:59:59.000Z");
    await seedDone(a.id, "Après", "2026-11-01T00:00:00.000Z");
    await seedDone(a.id, "Pas faite", "2026-10-15T10:00:00.000Z", "DOING");
    await seedDone(b.id, "Autre site", "2026-10-15T10:00:00.000Z");
    const res = await get(a.id, "?from=2026-10-01&to=2026-10-31");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { markers } = await json<{ markers: TaskMarker[] }>(res);
    expect(markers.map((m) => [m.date, m.label])).toEqual([
      ["2026-10-01", "Début"],
      ["2026-10-31", "Fin"],
    ]);
    expect(await json<{ markers: TaskMarker[] }>(await get(b.id, "?from=2026-10-01&to=2026-10-31"))).toMatchObject({ markers: [{ label: "Autre site" }] });
    expect(await json(await get(a.id, "?from=2026-01-01&to=2026-01-01"))).toEqual({ markers: [] });
  });

  it("paramètre manquant, date invalide, intervalle inversé ou trop long => 400 en français", async () => {
    const site = await mkSite("Alpha");
    for (const qs of ["", "?from=2026-10-01", "?to=2026-10-01", "?from=2026-10-01&to=", "?from=hier&to=2026-10-01", "?from=2026-02-30&to=2026-10-01", "?from=2026-10-31&to=2026-10-01", "?from=2020-01-01&to=2026-10-01"]) {
      const res = await get(site.id, qs);
      expect(res.status, qs).toBe(400);
      expectCleanError(await json<{ error: string }>(res));
    }
    expect((await json<{ error: string }>(await get(site.id, ""))).error).toContain("obligatoire");
  });

  it("site inconnu 404 ; site archivé : lecture possible", async () => {
    expect((await get("inconnu", "?from=2026-10-01&to=2026-10-31")).status).toBe(404);
    const site = await mkSite("Alpha", { archivedAt: new Date() });
    await seedDone(site.id, "Faite", "2026-10-10T08:00:00.000Z");
    const res = await get(site.id, "?from=2026-10-01&to=2026-10-31");
    expect(res.status).toBe(200);
    expect((await json<{ markers: unknown[] }>(res)).markers).toHaveLength(1);
  });

  it("une tâche passée à DONE par PATCH apparaît, rouverte elle disparaît", async () => {
    const site = await mkSite("Alpha");
    const t = await create(site.id, { title: "À suivre" });
    const today = new Date().toISOString().slice(0, 10);
    await itemRoute.PATCH(req("PATCH", "/x", { status: "DONE" }), itemCtx(site.id, t.id));
    expect((await json<{ markers: TaskMarker[] }>(await get(site.id, `?from=${today}&to=${today}`))).markers).toHaveLength(1);
    await itemRoute.PATCH(req("PATCH", "/x", { status: "TODO" }), itemCtx(site.id, t.id));
    expect((await json<{ markers: TaskMarker[] }>(await get(site.id, `?from=${today}&to=${today}`))).markers).toHaveLength(0);
  });
});
