import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { encodeFilterParam } from "../filter-url";
import type { FilterGroup } from "@/lib/seo/audit/types-filter";

/**
 * Chargeur serveur de l'explorateur de pages (`loadExplorer`) contre une VRAIE base SQLite temporaire.
 */

let dir: string;
let db: typeof import("@/lib/db");
let data: typeof import("./explorer-data");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-explorer-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  data = await import("./explorer-data");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany();
});

async function newSite(domain = "exemple.test"): Promise<string> {
  const s = await db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
  return s.id;
}

type PageSeed = { url: string; statusCode: number; title: string | null; responseMs: number };

async function newAudit(siteId: string, extra: Record<string, unknown> = {}, pages: PageSeed[] = []): Promise<string> {
  const a = await db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "SUCCESS", startedAt: new Date(), ...extra } });
  if (pages.length > 0) await db.prisma.auditPage.createMany({ data: pages.map((p) => ({ auditId: a.id, ...p })) });
  return a.id;
}

function pages(n: number): PageSeed[] {
  return Array.from({ length: n }, (_, i) => ({
    url: `https://exemple.test/p${String(i).padStart(3, "0")}`,
    statusCode: i % 10 === 0 ? 404 : 200,
    title: i % 2 === 0 ? `Titre_${i}` : `Page ${i}`,
    responseMs: 100 + i,
  }));
}

const filtre = (field: string, op: string, value?: string | number | boolean): FilterGroup => ({
  combinator: "and",
  children: [{ field, op, ...(value === undefined ? {} : { value }) } as FilterGroup["children"][number]],
});

function ready(r: Awaited<ReturnType<typeof data.loadExplorer>>) {
  if (r.kind !== "ready") throw new Error(`Attendu « ready », reçu « ${r.kind} »`);
  return r;
}

describe("loadExplorer : états sans audit lisible", () => {
  it("aucun audit : état « none »", async () => {
    expect(await data.loadExplorer(await newSite(), {})).toEqual({ kind: "none" });
  });
  it("audit purgé : état « purged »", async () => {
    const site = await newSite();
    await newAudit(site, { detailsPurgedAt: new Date() });
    expect(await data.loadExplorer(site, {})).toEqual({ kind: "purged" });
  });
  it("audit en échec seul : état « none »", async () => {
    const site = await newSite();
    await newAudit(site, { status: "FAILED", error: "Le robot n'a pas pu joindre le site." });
    expect(await data.loadExplorer(site, {})).toEqual({ kind: "none" });
  });
  it("site inconnu : erreur 404 gérée, jamais d'exception", async () => {
    const r = await data.loadExplorer("site-inexistant", {});
    expect(r.kind).toBe("error");
    expect(r.kind === "error" ? r.message : "").toMatch(/\S/);
  });
});

describe("loadExplorer : audit normal", () => {
  it("liste les pages, le total, les colonnes par défaut, sans remarque", async () => {
    const site = await newSite();
    const audit = await newAudit(site, {}, pages(30));
    const r = ready(await data.loadExplorer(site, {}));
    expect(r.auditId).toBe(audit);
    expect(r.total).toBe(30);
    expect(r.rows).toHaveLength(30);
    expect(r.notices).toEqual([]);
    expect(r.view.columns[0]).toBe("url");
    expect(r.rows[0].values.url).toBe("https://exemple.test/p000");
  });
  it("tri décroissant et colonnes choisies", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(5));
    const r = ready(await data.loadExplorer(site, { tri: "responseMs", sens: "desc", colonnes: "url,responseMs" }));
    expect(r.view).toMatchObject({ sort: "responseMs", dir: "desc", columns: ["url", "responseMs"] });
    expect(r.rows.map((x) => x.values.responseMs)).toEqual([104, 103, 102, 101, 100]);
    expect(Object.keys(r.rows[0].values)).toEqual(["url", "responseMs"]);
  });
  it("filtre valide : résultats filtrés et total", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(30));
    const f = filtre("statusCode", "eq", 404);
    const r = ready(await data.loadExplorer(site, { filtre: encodeFilterParam(f) }));
    expect(r.total).toBe(3);
    expect(r.rows.every((x) => x.values.statusCode === 404)).toBe(true);
    expect(r.view.filter).toEqual(f);
    expect(r.notices).toEqual([]);
  });
});

describe("loadExplorer : paramètres d'adresse invalides", () => {
  it("filtre contenant « % » : remarque affichée ET toutes les pages sans filtre", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(12));
    const r = ready(await data.loadExplorer(site, { filtre: encodeFilterParam(filtre("title", "contains", "100%")), page: "1" }));
    expect(r.view.filter).toBeNull();
    expect(r.total).toBe(12);
    expect(r.rows).toHaveLength(12);
    expect(r.notices).toHaveLength(1);
    expect(r.notices[0]).toMatch(/filtre n'a pas pu être appliqué/);
    expect(r.notices[0]).toMatch(/%/);
    expect(r.notices[0]).toMatch(/sans filtre/);
  });
  it("« _ » dans « commence par » : même traitement", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(4));
    const r = ready(await data.loadExplorer(site, { filtre: encodeFilterParam(filtre("title", "startsWith", "Titre_")) }));
    expect(r.view.filter).toBeNull();
    expect(r.total).toBe(4);
    expect(r.notices[0]).toMatch(/_/);
  });
  it("colonne inconnue : remarque et colonnes par défaut conservées", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(3));
    const r = ready(await data.loadExplorer(site, { colonnes: "nimporte" }));
    expect(r.notices.join(" ")).toMatch(/Colonne inconnue ignorée : nimporte/);
    expect(r.view.columns).toContain("url");
    expect(r.total).toBe(3);
  });
  it("page hors bornes : ramenée à la dernière page", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(60));
    const r = ready(await data.loadExplorer(site, { page: "99" }));
    expect(r.view.page).toBe(2);
    expect(r.rows).toHaveLength(10);
    expect(r.total).toBe(60);
  });
  it("taille non permise : 50 lignes et remarque", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(60));
    const r = ready(await data.loadExplorer(site, { taille: "33" }));
    expect(r.view.pageSize).toBe(50);
    expect(r.rows).toHaveLength(50);
    expect(r.notices.join(" ")).toMatch(/taille de page/);
  });
  it("filtre illisible dans l'adresse : remarque et pages sans filtre", async () => {
    const site = await newSite();
    await newAudit(site, {}, pages(5));
    const r = ready(await data.loadExplorer(site, { filtre: "%%%pas-un-filtre" }));
    expect(r.view.filter).toBeNull();
    expect(r.total).toBe(5);
    expect(r.notices.join(" ")).toMatch(/filtre/);
  });
});

describe("messageOfError", () => {
  it("message du moteur pour une HttpError, texte générique sinon", async () => {
    const { HttpError } = await import("@/lib/http");
    expect(data.messageOfError(new HttpError(409, "Audit purgé."))).toBe("Audit purgé.");
    const generique = data.messageOfError(new Error("SQLITE_BUSY at C:\\secret\\db"));
    expect(generique).not.toMatch(/SQLITE|secret/);
    expect(data.messageOfError("chaîne")).toBe(generique);
  });
});
