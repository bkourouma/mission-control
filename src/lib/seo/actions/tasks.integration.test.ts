import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { taskCreateSchema, taskListQuerySchema, type TaskCreate } from "@/lib/seo/actions/types";

/** Service des tâches du plan d'actions contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("@/lib/seo/actions/tasks");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-tasks-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  svc = await import("@/lib/seo/actions/tasks");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoTask.deleteMany();
  await db.prisma.seoIdea.deleteMany();
  await db.prisma.seoAlert.deleteMany();
  await db.prisma.siteCustomCheck.deleteMany();
  await db.prisma.siteAudit.deleteMany();
  await db.prisma.site.deleteMany();
});

const NOW = new Date("2026-10-21T12:00:00.000Z");
const LATER = new Date("2026-10-25T08:30:00.000Z");

const mkSite = (name: string) => db.prisma.site.create({ data: { name, domain: `${name.toLowerCase()}.com`, scopeValue: `${name.toLowerCase()}.com`, country: "ci", language: "fr" } });
const input = (over: Record<string, unknown> = {}): TaskCreate => taskCreateSchema.parse({ title: "Corriger les titres", ...over });
const query = (over: Record<string, unknown> = {}) => taskListQuerySchema.parse(over);

async function expectHttp(p: Promise<unknown>, status: number, message?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toMatchObject({ name: "HttpError", status });
  if (message) expect((err as Error).message).toBe(message);
}

describe("CRUD", () => {
  it("crée avec les valeurs par défaut et renvoie un DTO sérialisable", async () => {
    const site = await mkSite("Alpha");
    const t = await svc.createTask(site.id, input(), NOW);
    expect(t).toMatchObject({ siteId: site.id, title: "Corriger les titres", type: "other", priority: "NORMAL", status: "TODO", sourceKind: "manual", completedAt: null, dueDate: null });
    expect(typeof t.createdAt).toBe("string");
    expect(JSON.parse(JSON.stringify(t))).toEqual(t);
    expect(await svc.getTask(site.id, t.id)).toEqual(t);
  });

  it("met à jour partiellement, supprime, puis 404", async () => {
    const site = await mkSite("Alpha");
    const t = await svc.createTask(site.id, input({ dueDate: "2026-11-01", assignee: "Awa" }), NOW);
    const u = await svc.updateTask(site.id, t.id, { title: "Nouveau titre", assignee: null, priority: "HIGH" }, NOW);
    expect(u).toMatchObject({ title: "Nouveau titre", assignee: null, priority: "HIGH", dueDate: "2026-11-01" });
    await svc.deleteTask(site.id, t.id);
    await expectHttp(svc.getTask(site.id, t.id), 404, "Tâche introuvable.");
    await expectHttp(svc.deleteTask(site.id, t.id), 404);
    await expectHttp(svc.updateTask(site.id, t.id, { title: "x" }), 404);
  });

  it("isole les sites : la tâche d'un autre site est introuvable", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const t = await svc.createTask(a.id, input(), NOW);
    await expectHttp(svc.getTask(b.id, t.id), 404);
    await expectHttp(svc.updateTask(b.id, t.id, { title: "x" }), 404);
    await expectHttp(svc.deleteTask(b.id, t.id), 404);
    expect(await svc.listTasks(b.id, query())).toEqual([]);
    expect((await svc.getTask(a.id, t.id)).title).toBe("Corriger les titres");
  });
});

describe("completedAt", () => {
  it("est posé au passage à Fait, conservé ensuite, effacé à la réouverture", async () => {
    const site = await mkSite("Alpha");
    const t = await svc.createTask(site.id, input(), NOW);
    expect(t.completedAt).toBeNull();
    const done = await svc.updateTask(site.id, t.id, { status: "DONE" }, NOW);
    expect(done.completedAt).toBe(NOW.toISOString());
    const again = await svc.updateTask(site.id, t.id, { status: "DONE", title: "Autre" }, LATER);
    expect(again.completedAt).toBe(NOW.toISOString());
    const other = await svc.updateTask(site.id, t.id, { priority: "LOW" }, LATER);
    expect(other.completedAt).toBe(NOW.toISOString());
    const reopened = await svc.updateTask(site.id, t.id, { status: "DOING" }, LATER);
    expect(reopened.completedAt).toBeNull();
    const redone = await svc.updateTask(site.id, t.id, { status: "DONE" }, LATER);
    expect(redone.completedAt).toBe(LATER.toISOString());
  });

  it("est posé dès la création directement en Fait", async () => {
    const site = await mkSite("Alpha");
    const t = await svc.createTask(site.id, input({ status: "DONE" }), NOW);
    expect(t.completedAt).toBe(NOW.toISOString());
  });
});

describe("liste", () => {
  it("trie : non faites d'abord, échéance croissante (sans échéance en dernier), priorité décroissante, création", async () => {
    const site = await mkSite("Alpha");
    const mk = (title: string, over: Record<string, unknown> = {}, at = NOW) => svc.createTask(site.id, input({ title, ...over }), at);
    await mk("fait", { status: "DONE", dueDate: "2026-01-01" });
    await mk("sans-echeance-urgent", { priority: "URGENT" });
    await mk("tard", { dueDate: "2026-12-01" });
    await mk("tot-normal", { dueDate: "2026-11-01" });
    await mk("tot-haute", { dueDate: "2026-11-01", priority: "HIGH" });
    await mk("tot-normal-2", { dueDate: "2026-11-01" }, new Date(NOW.getTime() + 1000));
    const titles = (await svc.listTasks(site.id, query())).map((t) => t.title);
    expect(titles).toEqual(["tot-haute", "tot-normal", "tot-normal-2", "tard", "sans-echeance-urgent", "fait"]);
  });

  it("filtre par statut, type, priorité et applique la limite", async () => {
    const site = await mkSite("Alpha");
    await svc.createTask(site.id, input({ title: "a", type: "content", priority: "HIGH" }), NOW);
    await svc.createTask(site.id, input({ title: "b", status: "DOING" }), NOW);
    await svc.createTask(site.id, input({ title: "c", status: "DONE" }), NOW);
    expect((await svc.listTasks(site.id, query({ status: "DOING" }))).map((t) => t.title)).toEqual(["b"]);
    expect((await svc.listTasks(site.id, query({ type: "content" }))).map((t) => t.title)).toEqual(["a"]);
    expect((await svc.listTasks(site.id, query({ priority: "HIGH" }))).map((t) => t.title)).toEqual(["a"]);
    expect(await svc.listTasks(site.id, query({ limit: 2 }))).toHaveLength(2);
  });
});

describe("limite par site", () => {
  it("refuse la 2001e tâche avec un 409 en français, sans bloquer un autre site", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const rows = Array.from({ length: svc.MAX_TASKS_PER_SITE }, (_, i) => ({ siteId: a.id, title: `t${i}` }));
    for (let i = 0; i < rows.length; i += 500) await db.prisma.seoTask.createMany({ data: rows.slice(i, i + 500) });
    await expectHttp(svc.createTask(a.id, input(), NOW), 409, "Ce site compte déjà 2000 tâches : supprimez-en avant d'en créer de nouvelles.");
    expect((await svc.createTask(b.id, input(), NOW)).siteId).toBe(b.id);
    expect(await db.prisma.seoTask.count({ where: { siteId: a.id } })).toBe(2000);
  }, 30_000);
});

describe("depuis une idée", () => {
  const mkIdea = (siteId: string, over: Record<string, unknown> = {}) =>
    db.prisma.seoIdea.create({
      data: { siteId, type: "content", source: "gsc", dedupKey: `k-${Math.random()}`, title: "Enrichir la page tarifs", page: "https://alpha.com/tarifs", keyword: "tarifs", priority: "high", rationale: '{"position":8.2}', ...over },
    });

  it("crée la tâche et passe l'idée à TASKED", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    const r = await svc.createTaskFromIdea(site.id, idea.id, { assignee: "Awa", dueDate: "2026-11-05" }, NOW);
    expect(r.task).toMatchObject({ title: "Enrichir la page tarifs", type: "content", priority: "HIGH", sourceKind: "idea", sourceId: idea.id, page: "https://alpha.com/tarifs", keyword: "tarifs", assignee: "Awa", dueDate: "2026-11-05" });
    expect(r.idea).toMatchObject({ id: idea.id, status: "TASKED", rationale: { position: 8.2 }, priority: "high" });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("TASKED");
  });

  it("répond 404 pour une idée inconnue ou d'un autre site, sans rien créer", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const idea = await mkIdea(a.id);
    await expectHttp(svc.createTaskFromIdea(b.id, idea.id, {}, NOW), 404);
    await expectHttp(svc.createTaskFromIdea(a.id, "inconnue", {}, NOW), 404);
    expect(await db.prisma.seoTask.count()).toBe(0);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  });

  it("répond 409 si l'idée est déjà transformée, et accepte une idée écartée", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    await svc.createTaskFromIdea(site.id, idea.id, {}, NOW);
    await expectHttp(svc.createTaskFromIdea(site.id, idea.id, {}, NOW), 409, "Cette idée est déjà transformée en tâche.");
    expect(await db.prisma.seoTask.count()).toBe(1);

    const dismissed = await mkIdea(site.id, { status: "DISMISSED" });
    const r = await svc.createTaskFromIdea(site.id, dismissed.id, {}, NOW);
    expect(r.idea.status).toBe("TASKED");
    expect(await db.prisma.seoTask.count()).toBe(2);
  });

  it("annule tout si la limite est atteinte (idée inchangée)", async () => {
    const site = await mkSite("Alpha");
    const idea = await mkIdea(site.id);
    const rows = Array.from({ length: svc.MAX_TASKS_PER_SITE }, (_, i) => ({ siteId: site.id, title: `t${i}` }));
    for (let i = 0; i < rows.length; i += 500) await db.prisma.seoTask.createMany({ data: rows.slice(i, i + 500) });
    await expectHttp(svc.createTaskFromIdea(site.id, idea.id, {}, NOW), 409);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  }, 30_000);
});

describe("suppression d'une tâche née d'une idée", () => {
  it("remet l'idée à NEW, dans le bon site, pour pouvoir la retransformer ou l'écarter", async () => {
    const site = await mkSite("Alpha");
    const other = await mkSite("Beta");
    const idea = await db.prisma.seoIdea.create({ data: { siteId: site.id, type: "content", source: "gsc", dedupKey: "k-del", title: "Idée", priority: "high", rationale: "{}" } });
    const foreign = await db.prisma.seoIdea.create({ data: { siteId: other.id, type: "content", source: "gsc", dedupKey: "k-foreign", title: "Autre", priority: "high", rationale: "{}", status: "TASKED" } });
    const { task } = await svc.createTaskFromIdea(site.id, idea.id, {}, NOW);
    await svc.deleteTask(site.id, task.id);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: foreign.id } })).status).toBe("TASKED");
    expect((await svc.createTaskFromIdea(site.id, idea.id, {}, NOW)).idea.status).toBe("TASKED");
  });

  it("laisse les idées intactes pour une tâche libre, et ne touche pas une idée écartée entre-temps", async () => {
    const site = await mkSite("Alpha");
    const idea = await db.prisma.seoIdea.create({ data: { siteId: site.id, type: "content", source: "gsc", dedupKey: "k-free", title: "Idée", priority: "high", rationale: "{}", status: "DISMISSED" } });
    const free = await svc.createTask(site.id, input(), NOW);
    await svc.deleteTask(site.id, free.id);
    const orphan = await db.prisma.seoTask.create({ data: { siteId: site.id, title: "t", sourceKind: "idea", sourceId: idea.id } });
    await svc.deleteTask(site.id, orphan.id);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("DISMISSED");
    await expectHttp(svc.deleteTask(site.id, orphan.id), 404);
  });
});

describe("création libre", () => {
  it("force l'origine « manual » et ignore l'identifiant d'origine fourni", async () => {
    const site = await mkSite("Alpha");
    const t = await svc.createTask(site.id, input({ sourceKind: "alert", sourceId: "al-1" }), NOW);
    expect(t).toMatchObject({ sourceKind: "manual", sourceId: null });
    const row = await db.prisma.seoTask.findUniqueOrThrow({ where: { id: t.id } });
    expect(row).toMatchObject({ sourceKind: "manual", sourceId: null });
  });
});

describe("depuis un problème d'audit", () => {
  async function mkAudit(siteId: string) {
    const audit = await db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS" } });
    const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://alpha.com/produits" } });
    return { audit, page };
  }

  it("construit la tâche technique depuis le catalogue, avec l'URL de la page", async () => {
    const site = await mkSite("Alpha");
    const { audit, page } = await mkAudit(site.id);
    const issue = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "page-http-4xx", pageId: page.id, severity: "ERROR" } });
    const { getCheck } = await import("@/lib/seo/audit/checks-catalog");
    const check = getCheck("page-http-4xx");
    expect(check).toBeDefined();
    const r = await svc.createTaskFromAuditIssue(site.id, issue.id, { dueDate: "2026-11-10" }, NOW);
    expect(r.created).toBe(true);
    expect(r.task).toMatchObject({ title: `${check!.label} (1 page)`, type: "technical", priority: "HIGH", sourceKind: "audit_issue", sourceId: "check:page-http-4xx", page: "https://alpha.com/produits", dueDate: "2026-11-10" });
    expect(r.task.description).toContain(check!.howToFix);
    expect(r.task.description).toContain("https://alpha.com/produits");
  });

  it("déduit la priorité de la gravité et gère un problème de site sans page", async () => {
    const site = await mkSite("Alpha");
    const { audit } = await mkAudit(site.id);
    const warn = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "page-http-4xx", pageId: null, severity: "WARNING" } });
    const notice = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "h1-missing", pageId: null, severity: "NOTICE" } });
    const w = await svc.createTaskFromAuditIssue(site.id, warn.id, {}, NOW);
    expect(w.task.priority).toBe("NORMAL");
    expect(w.task.page).toBeNull();
    expect((await svc.createTaskFromAuditIssue(site.id, notice.id, {}, NOW)).task.priority).toBe("LOW");
  });

  it("dédoublonne par CONTRÔLE : deux occurrences (pages) du même contrôle donnent une seule tâche", async () => {
    const site = await mkSite("Alpha");
    const { audit, page } = await mkAudit(site.id);
    const page2 = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://alpha.com/contact" } });
    const i1 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page.id, severity: "WARNING" } });
    const i2 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page2.id, severity: "WARNING" } });
    const other = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "h1-missing", pageId: page.id, severity: "WARNING" } });
    const first = await svc.createTaskFromAuditIssue(site.id, i1.id, {}, NOW);
    const second = await svc.createTaskFromAuditIssue(site.id, i2.id, {}, NOW);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.task.id).toBe(first.task.id);
    expect(second.task.sourceId).toBe("check:title-too-long"); // identifiant stable du contrôle, pas de l'occurrence
    expect((await svc.createTaskFromAuditIssue(site.id, other.id, {}, NOW)).created).toBe(true); // autre contrôle : autre tâche
    expect(await db.prisma.seoTask.count()).toBe(2);
  });

  it("dédoublonne aussi d'un audit à l'autre, mais pas d'un site à l'autre, et recrée une tâche si l'ancienne est faite", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const { audit: oldAudit } = await mkAudit(a.id);
    const { audit: newAudit } = await mkAudit(a.id);
    const { audit: otherAudit } = await mkAudit(b.id);
    const old = await db.prisma.auditIssue.create({ data: { auditId: oldAudit.id, checkId: "title-too-long", pageId: null, severity: "WARNING" } });
    const recent = await db.prisma.auditIssue.create({ data: { auditId: newAudit.id, checkId: "title-too-long", pageId: null, severity: "WARNING" } });
    const foreign = await db.prisma.auditIssue.create({ data: { auditId: otherAudit.id, checkId: "title-too-long", pageId: null, severity: "WARNING" } });
    const first = await svc.createTaskFromAuditIssue(a.id, old.id, {}, NOW);
    expect((await svc.createTaskFromAuditIssue(a.id, recent.id, {}, NOW)).task.id).toBe(first.task.id);
    expect((await svc.createTaskFromAuditIssue(b.id, foreign.id, {}, NOW)).created).toBe(true);
    await svc.updateTask(a.id, first.task.id, { status: "DONE" }, NOW);
    const again = await svc.createTaskFromAuditIssue(a.id, recent.id, {}, NOW);
    expect(again.created).toBe(true);
    expect(again.task.id).not.toBe(first.task.id);
  });

  it("retrouve la tâche ouverte après un recalcul de l'audit (occurrences recréées avec de nouveaux identifiants)", async () => {
    const site = await mkSite("Alpha");
    const { audit, page } = await mkAudit(site.id);
    const old = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page.id, severity: "WARNING" } });
    const first = await svc.createTaskFromAuditIssue(site.id, old.id, {}, NOW);
    await db.prisma.auditIssue.deleteMany({ where: { auditId: audit.id, checkId: "title-too-long" } });
    const fresh = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page.id, severity: "WARNING" } });
    expect(fresh.id).not.toBe(old.id);
    const again = await svc.createTaskFromAuditIssue(site.id, fresh.id, {}, NOW);
    expect(again.created).toBe(false);
    expect(again.task.id).toBe(first.task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("reconnaît encore une ancienne tâche dont sourceId est l'identifiant numérique d'une occurrence", async () => {
    const site = await mkSite("Alpha");
    const { audit, page } = await mkAudit(site.id);
    const i1 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page.id, severity: "WARNING" } });
    const i2 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: null, severity: "WARNING" } });
    const legacy = await db.prisma.seoTask.create({ data: { siteId: site.id, title: "Ancienne", type: "technical", sourceKind: "audit_issue", sourceId: String(i1.id) } });
    const r = await svc.createTaskFromAuditIssue(site.id, i2.id, {}, NOW);
    expect(r.created).toBe(false);
    expect(r.task.id).toBe(legacy.id);
  });

  it("deux appels simultanés sur deux occurrences du même contrôle ne créent qu'une tâche", async () => {
    const site = await mkSite("Alpha");
    const { audit, page } = await mkAudit(site.id);
    const page2 = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://alpha.com/contact" } });
    const i1 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page.id, severity: "WARNING" } });
    const i2 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page2.id, severity: "WARNING" } });
    const rs = await Promise.all([svc.createTaskFromAuditIssue(site.id, i1.id, {}, NOW), svc.createTaskFromAuditIssue(site.id, i2.id, {}, NOW)]);
    expect(rs.filter((r) => r.created)).toHaveLength(1);
    expect(rs.filter((r) => !r.created)).toHaveLength(1);
    expect(rs[0].task.id).toBe(rs[1].task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("cite le nombre de pages dans le titre et la description (31 pages, 1 page, contrôle de site)", async () => {
    const site = await mkSite("Alpha");
    const { audit, page } = await mkAudit(site.id);
    const { getCheck } = await import("@/lib/seo/audit/checks-catalog");
    const label = getCheck("title-too-long")!.label;
    let sample = 0;
    for (let n = 0; n < 31; n++) {
      const p = n === 0 ? page : await db.prisma.auditPage.create({ data: { auditId: audit.id, url: `https://alpha.com/p${n}` } });
      const row = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: p.id, severity: "WARNING" } });
      if (n === 0) sample = row.id;
    }
    // une 2e occurrence sur la même page ne compte qu'une fois
    await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page.id, severity: "WARNING" } });
    const many = await svc.createTaskFromAuditIssue(site.id, sample, {}, NOW);
    expect(many.task.title).toBe(`${label} (31 pages)`);
    expect(many.task.description).toContain("Pages concernées : 31");
    expect(many.task.description).toContain("Exemple de page : https://alpha.com/produits");
    expect(many.task.description).not.toContain("Page concernée :");

    const solo = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "h1-missing", pageId: page.id, severity: "WARNING" } });
    const one = await svc.createTaskFromAuditIssue(site.id, solo.id, {}, NOW);
    expect(one.task.title).toBe(`${getCheck("h1-missing")!.label} (1 page)`);
    expect(one.task.description).toContain("Page concernée : https://alpha.com/produits");
    expect(one.task.description).not.toContain("Pages concernées");

    const siteIssue = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "robots-missing", pageId: null, severity: "WARNING" } });
    expect((await svc.createTaskFromAuditIssue(site.id, siteIssue.id, {}, NOW)).task.title).toBe(getCheck("robots-missing")!.label);
  });

  it("nomme un contrôle personnalisé, avec un titre de repli s'il a disparu", async () => {
    const site = await mkSite("Alpha");
    const { audit } = await mkAudit(site.id);
    const custom = await db.prisma.siteCustomCheck.create({ data: { siteId: site.id, name: "Pages sans prix", severity: "WARNING", filter: "{}" } });
    const i1 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: `custom:${custom.id}`, pageId: null, severity: "WARNING" } });
    const i2 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "custom:disparu", pageId: null, severity: "WARNING" } });
    const i3 = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "controle-inconnu", pageId: null, severity: "WARNING" } });
    expect((await svc.createTaskFromAuditIssue(site.id, i1.id, {}, NOW)).task.title).toBe("Pages sans prix");
    expect((await svc.createTaskFromAuditIssue(site.id, i2.id, {}, NOW)).task.title).toBe("Problème d'audit");
    expect((await svc.createTaskFromAuditIssue(site.id, i3.id, {}, NOW)).task.title).toBe("Problème d'audit");
  });

  it("répond 404 pour un problème d'un autre site ou inconnu", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const { audit } = await mkAudit(a.id);
    const issue = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "page-http-4xx", pageId: null, severity: "ERROR" } });
    await expectHttp(svc.createTaskFromAuditIssue(b.id, issue.id, {}, NOW), 404);
    await expectHttp(svc.createTaskFromAuditIssue(a.id, 999_999, {}, NOW), 404);
    expect(await db.prisma.seoTask.count()).toBe(0);
  });

  it("renvoie la tâche non faite existante, mais en recrée une si elle est faite", async () => {
    const site = await mkSite("Alpha");
    const { audit } = await mkAudit(site.id);
    const issue = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "page-http-4xx", pageId: null, severity: "ERROR" } });
    const first = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW);
    const second = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW);
    expect(second.created).toBe(false);
    expect(second.task.id).toBe(first.task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
    await svc.updateTask(site.id, first.task.id, { status: "DONE" }, NOW);
    const third = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW);
    expect(third.created).toBe(true);
    expect(third.task.id).not.toBe(first.task.id);
  });
});

describe("double clic simultané", () => {
  it("ne crée qu'une tâche pour un problème d'audit et une seule pour une alerte", async () => {
    const site = await mkSite("Alpha");
    const audit = await db.prisma.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL", status: "SUCCESS" } });
    const issue = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "page-http-4xx", pageId: null, severity: "ERROR" } });
    const alert = await db.prisma.seoAlert.create({ data: { siteId: site.id, kind: "position_drop", dedupKey: "a-dbl", subject: "tarifs", title: "Chute", severity: "critical" } });
    const issues = await Promise.all([svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW), svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW)]);
    const alerts = await Promise.all([svc.createTaskFromAlert(site.id, alert.id, {}, NOW), svc.createTaskFromAlert(site.id, alert.id, {}, NOW)]);
    expect(issues.filter((r) => r.created)).toHaveLength(1);
    expect(alerts.filter((r) => r.created)).toHaveLength(1);
    expect(issues[0].task.id).toBe(issues[1].task.id);
    expect(alerts[0].task.id).toBe(alerts[1].task.id);
    expect(await db.prisma.seoTask.count()).toBe(2);
  });
});

describe("depuis une alerte", () => {
  const mkAlert = (siteId: string, over: Record<string, unknown> = {}) =>
    db.prisma.seoAlert.create({ data: { siteId, kind: "position_drop", dedupKey: `a-${Math.random()}`, subject: "tarifs", title: "Chute de position : tarifs", severity: "critical", ...over } });

  it("crée la tâche (sévérité critique = urgente) avec les réglages choisis", async () => {
    const site = await mkSite("Alpha");
    const alert = await mkAlert(site.id);
    const r = await svc.createTaskFromAlert(site.id, alert.id, { assignee: "Awa", dueDate: "2026-11-03" }, NOW);
    expect(r.created).toBe(true);
    expect(r.task).toMatchObject({ title: "Chute de position : tarifs", priority: "URGENT", sourceKind: "alert", sourceId: alert.id, assignee: "Awa", dueDate: "2026-11-03", status: "TODO" });
    const info = await mkAlert(site.id, { severity: "info" });
    expect((await svc.createTaskFromAlert(site.id, info.id, { priority: "HIGH" }, NOW)).task.priority).toBe("HIGH");
  });

  it("vérifie l'appartenance au site (404) et l'idempotence douce", async () => {
    const a = await mkSite("Alpha");
    const b = await mkSite("Beta");
    const alert = await mkAlert(a.id);
    await expectHttp(svc.createTaskFromAlert(b.id, alert.id, {}, NOW), 404);
    await expectHttp(svc.createTaskFromAlert(a.id, "inconnue", {}, NOW), 404);
    const first = await svc.createTaskFromAlert(a.id, alert.id, {}, NOW);
    const second = await svc.createTaskFromAlert(a.id, alert.id, {}, NOW);
    expect(second).toMatchObject({ created: false });
    expect(second.task.id).toBe(first.task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });
});

describe("idée et tâche d'un même problème d'audit (lot 6)", () => {
  async function setup() {
    const site = await mkSite("Alpha");
    const audit = await db.prisma.siteAudit.create({ data: { siteId: site.id, trigger: "MANUAL", status: "SUCCESS" } });
    const page = await db.prisma.auditPage.create({ data: { auditId: audit.id, url: "https://alpha.com/produits" } });
    const issue = await db.prisma.auditIssue.create({ data: { auditId: audit.id, checkId: "title-too-long", pageId: page.id, severity: "WARNING" } });
    const { auditIdeaDedupKey } = await import("@/lib/seo/actions/idea-task-link");
    const idea = await db.prisma.seoIdea.create({
      data: {
        siteId: site.id,
        dedupKey: auditIdeaDedupKey(site.id, "title-too-long"),
        type: "technical",
        source: "audit",
        title: "Corriger : Titres trop longs (1 page)",
        rationale: JSON.stringify({ pages_exemples: "https://alpha.com/produits" }),
        priority: "medium",
        status: "NEW",
      },
    });
    return { site, issue, idea };
  }
  const ideasSvc = () => import("@/lib/seo/actions/ideas");

  it("créer la tâche renvoie l'identifiant de la tâche et passe l'idée équivalente à « Transformée en tâche » avec son lien", async () => {
    const { site, issue, idea } = await setup();
    const r = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW);
    expect(r).toMatchObject({ created: true, ideaId: idea.id });
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("TASKED");
    const listed = await (await ideasSvc()).listIdeas(site.id, { limit: 100 });
    expect(listed.find((i) => i.id === idea.id)).toMatchObject({ status: "TASKED", taskId: r.task.id });
    expect((await (await ideasSvc()).getIdea(site.id, idea.id)).taskId).toBe(r.task.id);
  });

  it("un second appel pour le même problème ne crée pas de doublon et renvoie la même tâche", async () => {
    const { site, issue } = await setup();
    const first = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW);
    const second = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, LATER);
    expect(second).toMatchObject({ created: false });
    expect(second.task.id).toBe(first.task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("une idée écartée le reste ; une tâche déjà née de l'idée évite le doublon côté audit", async () => {
    const { site, issue, idea } = await setup();
    const fromIdea = await svc.createTaskFromIdea(site.id, idea.id, {}, NOW);
    expect(fromIdea.idea.taskId).toBe(fromIdea.task.id);
    const r = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, LATER);
    expect(r.created).toBe(false);
    expect(r.task.id).toBe(fromIdea.task.id);
    expect(await db.prisma.seoTask.count()).toBe(1);
  });

  it("idée écartée : elle n'est pas rouverte par la création de la tâche", async () => {
    const { site, issue, idea } = await setup();
    await db.prisma.seoIdea.update({ where: { id: idea.id }, data: { status: "DISMISSED" } });
    await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("DISMISSED");
  });

  it("supprimer la tâche rend l'idée à « Nouvelle »", async () => {
    const { site, issue, idea } = await setup();
    const r = await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW);
    await svc.deleteTask(site.id, r.task.id);
    expect((await db.prisma.seoIdea.findUniqueOrThrow({ where: { id: idea.id } })).status).toBe("NEW");
  });

  it("sans idée équivalente : la tâche est créée, ideaId est nul", async () => {
    const { site, issue } = await setup();
    await db.prisma.seoIdea.deleteMany();
    expect(await svc.createTaskFromAuditIssue(site.id, issue.id, {}, NOW)).toMatchObject({ created: true, ideaId: null });
  });

  it("la tâche issue d'une idée porte les pages concernées dans son détail", async () => {
    const { site, idea } = await setup();
    await db.prisma.seoIdea.update({ where: { id: idea.id }, data: { rationale: JSON.stringify({ pages_exemples: "https://alpha.com/a ; https://alpha.com/b" }), page: "/c" } });
    const { task } = await svc.createTaskFromIdea(site.id, idea.id, {}, NOW);
    expect(task.description).toBe("Pages concernées :\n- https://alpha.com/c\n- https://alpha.com/a\n- https://alpha.com/b");
    expect(task.page).toBe("/c");
  });

  it("l'idée d'indexation passe devant toutes les autres idées de même priorité", async () => {
    const { site } = await setup();
    await db.prisma.seoIdea.create({
      data: { siteId: site.id, dedupKey: `idea:${site.id}:indexation-excluded:%2F`, type: "technical", source: "gsc", title: "Faire indexer la page d'accueil", rationale: "{}", priority: "high", status: "NEW" },
    });
    await db.prisma.seoIdea.create({
      data: { siteId: site.id, dedupKey: `idea:${site.id}:striking-distance:mot`, type: "strategy", source: "gsc", title: "Autre idée haute", rationale: "{}", priority: "high", status: "NEW", opportunityScore: 999 },
    });
    const listed = await (await ideasSvc()).listIdeas(site.id, { limit: 100, status: "NEW" });
    expect(listed[0].title).toBe("Faire indexer la page d'accueil");
  });
});
