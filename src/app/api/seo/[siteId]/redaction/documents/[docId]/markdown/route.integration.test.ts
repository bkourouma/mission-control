import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Éditeur Markdown et import de fichier d'un document (VRAIE base SQLite temporaire). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
let dir: string;
let db: typeof import("@/lib/db");
let md: typeof import("./route");
let imp: typeof import("../importer/route");
let siteId: string;
let docId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-md-"));
  const url = toUrl(join(dir, "md.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  md = await import("./route");
  imp = await import("../importer/route");
  siteId = (await db.prisma.site.create({ data: { name: "A", domain: "a.test", scopeValue: "a.test" } })).id;
  const { createDocument, saveVersion } = await import("@/lib/seo/writing/documents");
  docId = (await createDocument({ id: siteId, domain: "a.test" }, { keyword: "syndic", title: "Guide", type: "ARTICLE" })).id;
  await saveVersion(siteId, docId, { kind: "MANUAL_SAVE", label: "Départ", content: "<h2>Titre</h2><p>Un <strong>texte</strong>.</p>" });
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = () => ({ params: Promise.resolve({ siteId, docId }) }) as never;
const post = (corps: unknown) =>
  md.POST(new NextRequest("http://localhost/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(corps) }), ctx());
const importer = (nom: string, contenu: string | Uint8Array) => {
  const f = new FormData();
  f.append("fichier", new File([contenu as BlobPart], nom));
  return imp.POST(new NextRequest("http://localhost/api/x", { method: "POST", body: f }), ctx());
};

describe("éditeur Markdown", () => {
  it("GET renvoie le contenu en Markdown", async () => {
    const r = await md.GET(new NextRequest("http://localhost/api/x"), ctx());
    const j = (await r.json()) as { markdown: string };
    expect(j.markdown).toContain("## Titre");
    expect(j.markdown).toContain("**texte**");
  });

  it("aperçu : HTML nettoyé, script retiré, rien d'écrit", async () => {
    const avant = await db.prisma.seoWritingVersion.count({ where: { documentId: docId } });
    const r = await post({ action: "apercu", markdown: "## A\n\n<script>alert(1)</script>\n\n**gras**" });
    const j = (await r.json()) as { html: string };
    expect(j.html).toContain("<strong>gras</strong>");
    expect(j.html).not.toContain("<script");
    expect(await db.prisma.seoWritingVersion.count({ where: { documentId: docId } })).toBe(avant + 0);
  });

  it("enregistrer : nouvelle version, ancienne conservée", async () => {
    const avant = await db.prisma.seoWritingVersion.count({ where: { documentId: docId } });
    const r = await post({ action: "enregistrer", markdown: "## Nouveau\n\nTexte *modifié*." });
    expect(r.status).toBe(201);
    expect(await db.prisma.seoWritingVersion.count({ where: { documentId: docId } })).toBe(avant + 1);
    expect((await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: docId } })).content).toContain("<em>modifié</em>");
  });

  it("enregistrer un texte vide est refusé", async () => {
    expect((await post({ action: "enregistrer", markdown: "   " })).status).toBe(400);
  });
});

describe("import d'un fichier comme version", () => {
  it("un .md devient une nouvelle version", async () => {
    const avant = await db.prisma.seoWritingVersion.count({ where: { documentId: docId } });
    const r = await importer("note.md", "# Importé\n\nContenu **importé**.");
    expect(r.status).toBe(201);
    expect(await db.prisma.seoWritingVersion.count({ where: { documentId: docId } })).toBe(avant + 1);
    const v = await db.prisma.seoWritingVersion.findFirstOrThrow({ where: { documentId: docId }, orderBy: { createdAt: "desc" } });
    expect(v.label).toBe("Import : note.md");
    expect(v.content).toContain("<strong>importé</strong>");
  });

  it("refuse un PDF et un faux .md binaire", async () => {
    expect((await importer("a.pdf", "%PDF-1.4\n%x")).status).toBe(400);
    expect((await importer("b.md", new Uint8Array([0x00, 0x01, 0xff, 0xfe, 0x00]))).status).toBe(400);
  });
});
