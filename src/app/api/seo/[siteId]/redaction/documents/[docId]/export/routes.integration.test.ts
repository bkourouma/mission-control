import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Route GET /api/seo/[siteId]/redaction/documents/[docId]/export contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-export-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingVersion.deleteMany();
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

type Ctx = Parameters<typeof route.GET>[1];
const get = (siteId: string, docId: string, query: string) =>
  route.GET(new NextRequest(`http://localhost/api/seo/${siteId}/redaction/documents/${docId}/export?${query}`), { params: Promise.resolve({ siteId, docId }) } as unknown as Ctx);

const mkSite = () => db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
const mkDoc = (siteId: string, extra: Record<string, unknown> = {}) =>
  db.prisma.seoWritingDocument.create({
    data: { siteId, siteDomain: "exemple.com", keyword: "syndic", title: "Choisir son syndic", status: "VALIDATED", content: "<p>Le corps de l'article.</p>", ...extra },
  });

const FULL = {
  seoTitle: "Titre SEO du document",
  metaDescription: "Méta du document",
  slug: "choisir-son-syndic",
  authorName: "Awa Kouassi",
  authorBio: "Experte en copropriété.",
  sources: JSON.stringify([{ titre: "Source A", url: "https://exemple.com/a" }, { titre: "Piège", url: "javascript:alert(1)" }]),
  structuredData: '{"@context":"https://schema.org","@type":"Article"}',
};

describe("export enrichi d'un document", () => {
  it("HTML : titre SEO, méta, slug, JSON-LD, auteur et sources du document", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id, FULL);
    const res = await get(site.id, doc.id, "format=html");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Titre SEO du document</title>");
    expect(html).toContain('<meta name="description" content="Méta du document">');
    expect(html).toContain('<meta name="slug" content="choisir-son-syndic">');
    expect(html).toContain('<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>');
    expect(html).toContain("Awa Kouassi");
    expect(html).toContain('href="https://exemple.com/a"');
    expect(html).not.toContain("javascript:");
    expect(html).toContain("<h1>Choisir son syndic</h1>");
  });

  it("Word : fiche de publication en tête, auteur et sources", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id, FULL);
    const res = await get(site.id, doc.id, "format=docx");
    expect(res.status).toBe(200);
    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain("Fiche de publication");
    expect(xml).toContain("Titre SEO du document");
    expect(xml).toContain("choisir-son-syndic");
    expect(xml).toContain("Awa Kouassi");
    expect(xml).toContain("Source A");
    expect(xml).not.toContain("Piège");
  });

  it("avec ?version= : le contenu est celui de la version, la fiche reste celle du document", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id, FULL);
    const version = await db.prisma.seoWritingVersion.create({ data: { documentId: doc.id, kind: "MANUAL_SAVE", title: "Ancien titre", content: "<p>Ancien corps.</p>" } });
    const html = await (await get(site.id, doc.id, `format=html&version=${version.id}`)).text();
    expect(html).toContain("Ancien corps.");
    expect(html).toContain("<title>Titre SEO du document</title>");
    expect(html).toContain("Awa Kouassi");
  });

  it("document antérieur (champs nuls) : export sans erreur et sans fiche", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id);
    const htmlRes = await get(site.id, doc.id, "format=html");
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain("<title>Choisir son syndic</title>");
    // JSON-LD jamais enregistré : calculé à la volée pour l'export (Article, sans auteur inventé).
    expect(html).toContain('<script type="application/ld+json">');
    expect(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "")).not.toContain("<script");
    expect(html).not.toContain('name="description"');
    expect(html).not.toContain("auteur");
    const docx = await get(site.id, doc.id, "format=docx");
    expect(docx.status).toBe(200);
    const zip = await JSZip.loadAsync(Buffer.from(await docx.arrayBuffer()));
    expect(await zip.file("word/document.xml")!.async("string")).not.toContain("Fiche de publication");
  });

  it("données illisibles en base (sources et JSON-LD invalides) : export sans erreur", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site.id, { sources: "pas du json", structuredData: "{", slug: "Mauvais Slug" });
    const res = await get(site.id, doc.id, "format=html");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "")).not.toContain("<script");
    expect(html).not.toContain('name="slug"');
    expect(html).not.toContain("Sources");
  });
});
