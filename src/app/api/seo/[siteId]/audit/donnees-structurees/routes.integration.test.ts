import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, type TestDb } from "@/lib/seo/audit/checks-logic-dbkit";
import { serializeSchemaDoc } from "@/lib/seo/audit/structured-doc";
import type { SchemaDoc } from "@/lib/seo/audit/structured-types";
import { STRUCTURED_OLD_AUDIT_MESSAGE } from "@/components/seo/audit/structured/structured-logic";

/** Routes « Données structurées » de l'audit contre une VRAIE base SQLite temporaire. */

let t: TestDb;
type Handler = (req: NextRequest, ctx: never) => Promise<Response>;
let overview: Handler;
let problemes: Handler;
let page: Handler;
let exporter: Handler;

beforeAll(async () => {
  t = await openTestDb("mc-audit-structured-");
  overview = (await import("./route")).GET as never;
  problemes = (await import("./problemes/route")).GET as never;
  page = (await import("./page/route")).GET as never;
  exporter = (await import("./export/route")).GET as never;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const u = (n: string) => `https://exemple.com/${n}`;

const call = (handler: Handler, siteId: string, route: string, query = "") =>
  handler(new NextRequest(`http://localhost/api/seo/${siteId}/audit/donnees-structurees${route}${query}`), { params: Promise.resolve({ siteId }) } as never);

const lines = async (res: Response) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer()).split("\r\n").filter((l) => l !== "");

const productDoc: SchemaDoc = {
  v: 1,
  truncated: true,
  items: [{ syntax: "jsonld", context: "https://schema.org", node: { types: ["Product"], props: { name: ["Chaise"], offers: [{ types: ["Offer"], props: { price: ["10"] } }] } } }],
};
const emptyDoc: SchemaDoc = { v: 1, items: [], truncated: false };

async function seedOne() {
  const site = await seedSite(t, { domain: "Exemple.com" });
  const old = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(10), finishedAt: ago(10) });
  const audit = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), finishedAt: ago(1) });
  await seedPages(t, old.id, [{ url: u("a") }]); // audit ancien : aucun schemaItems
  const ids = await seedPages(t, audit.id, [
    { url: u("produit"), schemaTypes: ["Product", "Offer"] },
    { url: u("faq/Page_1"), schemaTypes: ["FAQPage"] },
    { url: u("vide") },
    { url: u("non-lue") },
  ]);
  const id = (n: string) => ids.get(u(n)) as number;
  await t.db.prisma.auditPage.update({ where: { id: id("produit") }, data: { schemaItems: serializeSchemaDoc(productDoc), schemaInvalidCount: 2 } });
  await t.db.prisma.auditPage.update({ where: { id: id("faq/Page_1") }, data: { schemaItems: serializeSchemaDoc({ ...productDoc, truncated: false }) } });
  await t.db.prisma.auditPage.update({ where: { id: id("vide") }, data: { schemaItems: serializeSchemaDoc(emptyDoc) } });
  const row = (pageId: number, type: string, severity: string, over: Record<string, unknown> = {}) => ({
    auditId: audit.id,
    pageId,
    type,
    severity,
    code: `required-missing:${type}`,
    property: "name",
    syntax: "jsonld",
    message: "Propriété requise absente.",
    ...over,
  });
  await t.db.prisma.auditStructuredIssue.createMany({
    data: [
      row(id("produit"), "Product", "warning", { code: "recommended-missing:Product.brand", property: "brand" }),
      row(id("produit"), "Product", "error", { value: "=SOMME(1;2)" }),
      row(id("produit"), "Offer", "error", { syntax: "microdata", property: "priceCurrency" }),
      row(id("faq/Page_1"), "FAQPage", "error", { syntax: "rdfa" }),
      row(id("faq/Page_1"), "general", "warning", { property: null, syntax: null }),
    ],
  });
  return { site, old, audit, id };
}

describe("synthèse", () => {
  it("compte les pages avec et sans données, les constats et les types", async () => {
    const { site, audit } = await seedOne();
    const res = await call(overview, site.id, "");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ audit: audit.id, hasDetail: true, pagesWithData: 2, pagesWithoutData: 1, errors: 3, warnings: 2 });
    expect(body.message).toBeUndefined();
    const byType = Object.fromEntries(body.types.map((x: { type: string }) => [x.type, x]));
    expect(byType.Product).toEqual({ type: "Product", pages: 1, errors: 1, warnings: 1 });
    expect(byType.Offer).toEqual({ type: "Offer", pages: 1, errors: 1, warnings: 0 });
    expect(byType.FAQPage).toEqual({ type: "FAQPage", pages: 1, errors: 1, warnings: 0 });
    expect(byType.general).toBeUndefined();
  });

  it("audit ancien : hasDetail faux et message", async () => {
    const { site, old } = await seedOne();
    const body = await (await call(overview, site.id, "", `?audit=${old.id}`)).json();
    expect(body).toMatchObject({ audit: old.id, hasDetail: false, pagesWithData: 0, pagesWithoutData: 0, errors: 0, warnings: 0, types: [], message: STRUCTURED_OLD_AUDIT_MESSAGE });
  });

  it("sans audit : réponse vide cohérente", async () => {
    const site = await seedSite(t);
    expect(await (await call(overview, site.id, "")).json()).toEqual({ audit: null, hasDetail: false, pagesWithData: 0, pagesWithoutData: 0, errors: 0, warnings: 0, types: [] });
  });

  it("404 site inconnu, 404 audit d'un autre site, 409 audit purgé", async () => {
    const { site, audit } = await seedOne();
    expect((await call(overview, "inconnu", "")).status).toBe(404);
    const other = await seedSite(t, { domain: "autre.com", scopeValue: "autre.com" });
    expect((await call(overview, other.id, "", `?audit=${audit.id}`)).status).toBe(404);
    await t.db.prisma.siteAudit.update({ where: { id: audit.id }, data: { detailsPurgedAt: new Date() } });
    expect((await call(overview, site.id, "", `?audit=${audit.id}`)).status).toBe(409);
    expect((await call(problemes, site.id, "/problemes", `?audit=${audit.id}`)).status).toBe(409);
    expect((await call(exporter, site.id, "/export", `?audit=${audit.id}`)).status).toBe(409);
  });
});

describe("problemes", () => {
  it("trie erreurs d'abord, puis type, page, id ; joint l'adresse", async () => {
    const { site, audit } = await seedOne();
    const body = await (await call(problemes, site.id, "/problemes")).json();
    expect(body).toMatchObject({ audit: audit.id, total: 5, page: 1, pageSize: 50 });
    expect(body.rows.map((r: { severity: string; type: string }) => `${r.severity}:${r.type}`)).toEqual([
      "error:FAQPage",
      "error:Offer",
      "error:Product",
      "warning:Product",
      "warning:general",
    ]);
    expect(body.rows[0]).toMatchObject({ pageUrl: u("faq/Page_1"), syntax: "rdfa", property: "name", code: "required-missing:FAQPage", value: null });
    expect(Object.keys(body.rows[0]).sort()).toEqual(["code", "id", "message", "pageId", "pageUrl", "property", "severity", "syntax", "type", "value"]);
  });

  it("filtres type, gravité, syntaxe, page", async () => {
    const { site } = await seedOne();
    const q = async (query: string) => (await (await call(problemes, site.id, "/problemes", query)).json()) as { total: number; rows: { type: string }[] };
    expect((await q("?type=Product")).total).toBe(2);
    expect((await q("?gravite=error")).total).toBe(3);
    expect((await q("?gravite=warning&type=Product")).total).toBe(1);
    expect((await q("?syntaxe=microdata")).rows.map((r) => r.type)).toEqual(["Offer"]);
    expect((await q("?page=PRODUIT")).total).toBe(3); // insensible à la casse
    expect((await q("?page=faq/page_1")).total).toBe(2);
    expect((await q("?page=%25")).total).toBe(0); // « % » littéral, pas un joker
    expect((await q("?page=a_e")).total).toBe(0); // « _ » littéral
    expect((await q("?page=zzz")).total).toBe(0);
  });

  it("pagination", async () => {
    const { site } = await seedOne();
    const p1 = await (await call(problemes, site.id, "/problemes", "?taille=2&numero=1")).json();
    const p3 = await (await call(problemes, site.id, "/problemes", "?taille=2&numero=3")).json();
    const p9 = await (await call(problemes, site.id, "/problemes", "?taille=2&numero=9")).json();
    expect(p1).toMatchObject({ total: 5, page: 1, pageSize: 2 });
    expect(p1.rows).toHaveLength(2);
    expect(p3.rows).toHaveLength(1);
    expect(p9.rows).toEqual([]);
  });

  it("400 sur paramètres invalides, vide sans audit", async () => {
    const { site } = await seedOne();
    for (const bad of ["?gravite=grave", "?syntaxe=xml", "?taille=0", "?taille=201", "?numero=abc"]) {
      expect((await call(problemes, site.id, "/problemes", bad)).status).toBe(400);
    }
    const empty = await seedSite(t, { domain: "vide.com", scopeValue: "vide.com" });
    expect(await (await call(problemes, empty.id, "/problemes")).json()).toEqual({ audit: null, total: 0, page: 1, pageSize: 50, rows: [] });
  });
});

describe("page", () => {
  it("détail d'une page : éléments, constats, troncature, blocs illisibles", async () => {
    const { site, audit } = await seedOne();
    const body = await (await call(page, site.id, "/page", `?url=${encodeURIComponent(u("produit"))}`)).json();
    expect(body).toMatchObject({ audit: audit.id, url: u("produit"), hasDetail: true, truncated: true, schemaInvalidCount: 2 });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ syntax: "jsonld", syntaxLabel: "JSON-LD", types: ["Product"] });
    expect(body.issues.map((i: { severity: string }) => i.severity)).toEqual(["error", "error", "warning"]);
  });

  it("page lue sans donnée, page sans extraction", async () => {
    const { site } = await seedOne();
    const vide = await (await call(page, site.id, "/page", `?url=${encodeURIComponent(u("vide"))}`)).json();
    expect(vide).toMatchObject({ hasDetail: true, items: [], issues: [], truncated: false });
    const nonLue = await (await call(page, site.id, "/page", `?url=${encodeURIComponent(u("non-lue"))}`)).json();
    expect(nonLue).toMatchObject({ hasDetail: false, items: [], issues: [] });
  });

  it("404 page inconnue, 404 site, 400 url absente ou trop longue", async () => {
    const { site } = await seedOne();
    const res = await call(page, site.id, "/page", `?url=${encodeURIComponent(u("nulle-part"))}`);
    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe("Page inconnue dans cet audit.");
    expect((await call(page, "inconnu", "/page", `?url=${encodeURIComponent(u("produit"))}`)).status).toBe(404);
    expect((await call(page, site.id, "/page")).status).toBe(400);
    expect((await call(page, site.id, "/page", `?url=${"a".repeat(2001)}`)).status).toBe(400);
  });
});

describe("export", () => {
  it("CSV filtré : BOM, séparateur, protection formule, nom de fichier", async () => {
    const { site } = await seedOne();
    const res = await call(exporter, site.id, "/export", "?gravite=error");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Export-Truncated")).toBeNull();
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="donnees-structurees-exemple-com-\d{4}-\d{2}-\d{2}\.csv"; filename\*=UTF-8''/);
    expect([...new Uint8Array(await res.clone().arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const l = await lines(res);
    expect(l[0]).toBe("﻿Page;Type;Propriété;Gravité;Syntaxe;Problème;Valeur");
    expect(l).toHaveLength(4);
    expect(l[1]).toContain(`${u("faq/Page_1")};FAQPage;name;Erreur;RDFa;`);
    expect(l.join("\n")).toContain("'=SOMME(1;2)"); // apostrophe de protection
  });

  it("sans audit : en-tête seul ; filtre invalide : 400", async () => {
    const site = await seedSite(t);
    expect(await lines(await call(exporter, site.id, "/export"))).toHaveLength(1);
    expect((await call(exporter, site.id, "/export", "?gravite=x")).status).toBe(400);
  });

  it("plafond de 50 000 lignes : mention finale et X-Export-Truncated", async () => {
    const site = await seedSite(t, { domain: "gros.com", scopeValue: "gros.com" });
    const audit = await seedAudit(t, site.id, { status: "SUCCESS", startedAt: ago(1), finishedAt: ago(1) });
    const ids = await seedPages(t, audit.id, [{ url: "https://gros.com/" }]);
    const pageId = ids.get("https://gros.com/") as number;
    const data = Array.from({ length: 50_001 }, () => ({ auditId: audit.id, pageId, type: "Product", severity: "warning", code: "c", property: "p", syntax: "jsonld", message: "m" }));
    for (let i = 0; i < data.length; i += 5000) await t.db.prisma.auditStructuredIssue.createMany({ data: data.slice(i, i + 5000) });
    const res = await call(exporter, site.id, "/export");
    expect(res.headers.get("X-Export-Truncated")).toBe("1");
    const l = await lines(res);
    expect(l).toHaveLength(1 + 50_000 + 1);
    expect(l[l.length - 1]).toContain("Export tronqué");
  }, 60_000);
});
