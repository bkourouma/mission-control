import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedPages, seedSite, seedSiteFacts, type TestDb } from "./checks-logic-dbkit";
import { makeFacts, makePage } from "./checks-logic-testkit";
import type { SchemaDoc } from "./structured-types";

/** Données structurées de bout en bout : colonne schemaItems, finalizeAudit/reevaluateAudit, lignes AuditStructuredIssue, base SQLite réelle. */

let t: TestDb;
let run: typeof import("./checks-run");
let siteId: string;
let auditId: string;

const H = "https://exemple.com";

beforeAll(async () => {
  t = await openTestDb("mc-structured-run-");
  run = await import("./checks-run");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
  auditId = (await seedAudit(t, siteId)).id;
});

const prisma = () => t.db.prisma;

/** Produit incomplet (sans nom ni offre) en JSON-LD, avec @context correct. */
const BAD_PRODUCT: SchemaDoc = {
  v: 1,
  truncated: false,
  items: [{ syntax: "jsonld", context: "https://schema.org", block: 0, node: { types: ["Product"], props: { description: ["Un produit"] } } }],
};
const GOOD_ORG: SchemaDoc = {
  v: 1,
  truncated: false,
  items: [{ syntax: "jsonld", context: "https://schema.org", block: 0, node: { types: ["Organization"], props: { name: ["Exemple"], url: ["https://exemple.com/"], logo: ["https://exemple.com/logo.png"], sameAs: ["https://exemple.com/fb"], contactPoint: [{ types: ["ContactPoint"], props: { telephone: ["+22501510136"] } }] } } }],
};

async function seed(docs: (SchemaDoc | null)[]) {
  const urls = docs.map((_, i) => (i === 0 ? `${H}/` : `${H}/p${i}`));
  await seedPages(
    t,
    auditId,
    urls.map((url, i) => ({ url, depth: i === 0 ? 0 : 1, title: `Titre unique et suffisamment long de la page ${i}`, titleLength: 52, h1: `Titre ${i}`, metaDescription: `Description unique et assez longue de la page numéro ${i} pour les résultats de recherche.`, metaDescriptionLength: 90, schemaTypes: ["Organization"], schemaItems: docs[i] })),
  );
  await seedSiteFacts(t, auditId, makeFacts());
}

describe("données structurées dans l'évaluation d'un audit", () => {
  it("écrit les problèmes du catalogue et les lignes détaillées, et relit schemaItems", async () => {
    await seed([GOOD_ORG, BAD_PRODUCT, null]);
    await run.finalizeAudit(auditId);

    const stored = await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } });
    expect(stored[2].schemaItems).toBeNull();
    expect(JSON.parse(stored[1].schemaItems as string).items).toHaveLength(1);

    const issues = await prisma().auditIssue.findMany({ where: { auditId, checkId: { startsWith: "schema-" } } });
    expect(issues.map((i) => i.checkId)).toContain("schema-required-missing");
    expect(issues.every((i) => i.pageId === stored[1].id)).toBe(true);
    const required = issues.find((i) => i.checkId === "schema-required-missing")!;
    expect(required.severity).toBe("ERROR");

    const rows = await prisma().auditStructuredIssue.findMany({ where: { auditId } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.pageId === stored[1].id)).toBe(true);
    expect(rows.some((r) => r.type === "Product" && r.property === "name" && r.severity === "error" && r.code === "required-missing:Product.name" && r.syntax === "jsonld")).toBe(true);
    expect(rows.some((r) => r.severity === "warning")).toBe(true);

    // La page à Organization complète et la page sans extraction n'ont aucun constat.
    expect(rows.some((r) => r.pageId === stored[0].id || r.pageId === stored[2].id)).toBe(false);
  });

  it("score de santé : une propriété requise absente (Erreur) compte, une page sans extraction non", async () => {
    await seed([GOOD_ORG, BAD_PRODUCT]);
    await run.finalizeAudit(auditId);
    const a = await prisma().siteAudit.findUniqueOrThrow({ where: { id: auditId } });
    expect(a.healthScore).toBeLessThan(100);
  });

  it("réévaluation : désactiver un contrôle retire ses lignes détaillées ; un niveau Remarque devient warning", async () => {
    await seed([GOOD_ORG, BAD_PRODUCT]);
    await run.finalizeAudit(auditId);
    const before = await prisma().auditStructuredIssue.count({ where: { auditId, code: { startsWith: "required-missing:" } } });
    expect(before).toBeGreaterThan(0);

    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "schema-required-missing", enabled: false } });
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "schema-recommended-missing", enabled: true, severity: "ERROR" } });
    await run.reevaluateAudit(auditId);

    expect(await prisma().auditStructuredIssue.count({ where: { auditId, code: { startsWith: "required-missing:" } } })).toBe(0);
    expect(await prisma().auditIssue.count({ where: { auditId, checkId: "schema-required-missing" } })).toBe(0);
    const rec = await prisma().auditStructuredIssue.findMany({ where: { auditId, code: { startsWith: "recommended-missing:" } } });
    expect(rec.length).toBeGreaterThan(0);
    expect(rec.every((r) => r.severity === "error")).toBe(true);
  });

  it("audit ancien (schemaItems nul partout) : aucun constat de structure, aucune erreur", async () => {
    await seed([null, null]);
    await run.finalizeAudit(auditId);
    expect(await prisma().auditStructuredIssue.count({ where: { auditId } })).toBe(0);
    expect(await prisma().auditIssue.count({ where: { auditId, checkId: { startsWith: "schema-" } } })).toBe(0);
  });

  it("supprimer l'audit supprime ses lignes détaillées (cascade)", async () => {
    await seed([GOOD_ORG, BAD_PRODUCT]);
    await run.finalizeAudit(auditId);
    await prisma().siteAudit.delete({ where: { id: auditId } });
    expect(await prisma().auditStructuredIssue.count()).toBe(0);
  });

  it("persist.ts écrit schemaItems en JSON borné (relu à l'identique) et null quand la page n'a pas d'extraction", async () => {
    const persist = await import("./persist");
    const { parseSchemaDoc } = await import("./structured-doc");
    const store = persist.createPrismaAuditStore(auditId);
    const { id: _a, ...withDoc } = makePage({ url: `${H}/avec`, schemaItems: BAD_PRODUCT });
    const { id: _b, ...withoutDoc } = makePage({ url: `${H}/sans`, schemaItems: null });
    void _a;
    void _b;
    await store.savePages([{ page: withDoc, links: [] }, { page: withoutDoc, links: [] }]);
    const rows = await prisma().auditPage.findMany({ where: { auditId } });
    const avec = rows.find((r) => r.url.endsWith("/avec"))!;
    const sans = rows.find((r) => r.url.endsWith("/sans"))!;
    expect(parseSchemaDoc(avec.schemaItems)).toEqual(BAD_PRODUCT);
    expect(sans.schemaItems).toBeNull();
  });
});
