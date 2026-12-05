import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MAX_CONTENT_LENGTH, type WritingDocumentDto, type WritingDocumentSummary, type WritingVersionDto, type WritingVersionSummary } from "@/lib/seo/writing/types";

/** Routes /api/seo/[siteId]/redaction/documents/** contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let listRoute: typeof import("./route");
let docRoute: typeof import("./[docId]/route");
let versionsRoute: typeof import("./[docId]/versions/route");
let versionRoute: typeof import("./[docId]/versions/[versionId]/route");
let restoreRoute: typeof import("./[docId]/versions/[versionId]/restaurer/route");
let exportRoute: typeof import("./[docId]/export/route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-writeroutes-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  listRoute = await import("./route");
  docRoute = await import("./[docId]/route");
  versionsRoute = await import("./[docId]/versions/route");
  versionRoute = await import("./[docId]/versions/[versionId]/route");
  restoreRoute = await import("./[docId]/versions/[versionId]/restaurer/route");
  exportRoute = await import("./[docId]/export/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

const req = (method: string, path: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo${path}`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
const ctx = <T>(params: Record<string, string>) => ({ params: Promise.resolve(params) }) as unknown as T;
const read = async <T>(res: Response) => (await res.json()) as T;
const mkSite = (domain = "exemple.com", extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const base = (siteId: string) => `/${siteId}/redaction/documents`;

type ListCtx = Parameters<typeof listRoute.GET>[1];
type DocCtx = Parameters<typeof docRoute.GET>[1];
type VersionsCtx = Parameters<typeof versionsRoute.GET>[1];
type VersionCtx = Parameters<typeof versionRoute.GET>[1];
type RestoreCtx = Parameters<typeof restoreRoute.POST>[1];
type ExportCtx = Parameters<typeof exportRoute.GET>[1];

async function create(siteId: string, body: Record<string, unknown> = { keyword: "logiciel immo", title: "Guide complet" }) {
  const res = await listRoute.POST(req("POST", base(siteId), body), ctx<ListCtx>({ siteId }));
  expect(res.status).toBe(201);
  return (await read<{ document: WritingDocumentDto }>(res)).document;
}

describe("routes des documents de rédaction", () => {
  it("création (201), liste filtrée, lecture, mise à jour, suppression", async () => {
    const site = await mkSite();
    const c = ctx<ListCtx>({ siteId: site.id });
    const doc = await create(site.id);
    expect(doc).toMatchObject({ title: "Guide complet", status: "DRAFT", author: "vous", siteDomain: "exemple.com" });
    await create(site.id, { keyword: "Plombier", type: "OTHER" });

    const list = await read<{ documents: WritingDocumentSummary[] }>(await listRoute.GET(req("GET", `${base(site.id)}?q=GUIDE&type=ARTICLE&statut=DRAFT&limite=5`), c));
    expect(list.documents.map((d) => d.id)).toEqual([doc.id]);
    for (const bad of ["type=X", "statut=Y", "limite=0", "limite=501", "limite=abc"]) {
      expect((await listRoute.GET(req("GET", `${base(site.id)}?${bad}`), c)).status).toBe(400);
    }

    const dc = ctx<DocCtx>({ siteId: site.id, docId: doc.id });
    expect((await read<{ document: WritingDocumentDto }>(await docRoute.GET(req("GET", `${base(site.id)}/${doc.id}`), dc))).document.id).toBe(doc.id);
    const patched = await docRoute.PATCH(req("PATCH", `${base(site.id)}/${doc.id}`, { title: "Nouveau", content: "<p>x</p>", status: "VALIDATED" }), dc);
    expect(patched.status).toBe(200);
    expect((await read<{ document: WritingDocumentDto }>(patched)).document).toMatchObject({ title: "Nouveau", content: "<p>x</p>", status: "VALIDATED" });
    expect(await db.prisma.seoWritingVersion.count()).toBe(0);

    expect(await read(await docRoute.DELETE(req("DELETE", `${base(site.id)}/${doc.id}`), dc))).toEqual({ ok: true });
    expect((await docRoute.GET(req("GET", `${base(site.id)}/${doc.id}`), dc)).status).toBe(404);
  });

  it("site archivé : la création reste permise", async () => {
    const site = await mkSite("vieux.com", { archivedAt: new Date() });
    expect((await create(site.id)).siteId).toBe(site.id);
  });

  it("refuse le statut GENERATING, un corps vide, un contenu trop gros et un JSON invalide", async () => {
    const site = await mkSite();
    const doc = await create(site.id);
    const dc = ctx<DocCtx>({ siteId: site.id, docId: doc.id });
    const gen = await docRoute.PATCH(req("PATCH", `${base(site.id)}/${doc.id}`, { status: "GENERATING" }), dc);
    expect(gen.status).toBe(400);
    expect((await read<{ error: string }>(gen)).error).toBe("Ce statut est réservé à la génération.");
    expect((await docRoute.PATCH(req("PATCH", `${base(site.id)}/${doc.id}`, {}), dc)).status).toBe(400);
    expect((await docRoute.PATCH(req("PATCH", `${base(site.id)}/${doc.id}`, "{pas du json"), dc)).status).toBe(400);
    expect((await listRoute.POST(req("POST", base(site.id), { keyword: "" }), ctx<ListCtx>({ siteId: site.id }))).status).toBe(400);
    expect((await listRoute.POST(req("POST", base(site.id), { keyword: "k", status: "GENERATING" }), ctx<ListCtx>({ siteId: site.id }))).status).toBe(201);

    const big = "a".repeat(MAX_CONTENT_LENGTH + 1);
    expect((await docRoute.PATCH(req("PATCH", `${base(site.id)}/${doc.id}`, { content: big }), dc)).status).toBe(400);
    const vc = ctx<VersionsCtx>({ siteId: site.id, docId: doc.id });
    expect((await versionsRoute.POST(req("POST", `${base(site.id)}/${doc.id}/versions`, { content: big }), vc)).status).toBe(400);
    expect((await versionsRoute.POST(req("POST", `${base(site.id)}/${doc.id}/versions`, { content: "a".repeat(MAX_CONTENT_LENGTH) }), vc)).status).toBe(201);
    expect((await docRoute.GET(req("GET", ""), dc)).status).toBe(200);
  });

  it("versions : enregistrement (201), liste, lecture, restauration", async () => {
    const site = await mkSite();
    const doc = await create(site.id);
    const vc = ctx<VersionsCtx>({ siteId: site.id, docId: doc.id });
    const first = await versionsRoute.POST(req("POST", `${base(site.id)}/${doc.id}/versions`, { content: "<p>Premier texte</p>", label: "A", title: "Titre A" }), vc);
    expect(first.status).toBe(201);
    const v1 = await read<{ document: WritingDocumentDto; version: WritingVersionSummary }>(first);
    expect(v1.document).toMatchObject({ title: "Titre A", content: "<p>Premier texte</p>" });
    expect(v1.version).toMatchObject({ kind: "MANUAL_SAVE", label: "A", wordCount: 2 });
    await versionsRoute.POST(req("POST", `${base(site.id)}/${doc.id}/versions`, { content: "<p>Second</p>", kind: "AI_COMMAND" }), vc);

    const { versions } = await read<{ versions: WritingVersionSummary[] }>(await versionsRoute.GET(req("GET", ""), vc));
    expect(versions).toHaveLength(2);
    expect(versions[0].kind).toBe("AI_COMMAND");

    const one = await versionRoute.GET(req("GET", ""), ctx<VersionCtx>({ siteId: site.id, docId: doc.id, versionId: v1.version.id }));
    expect((await read<{ version: WritingVersionDto }>(one)).version.content).toBe("<p>Premier texte</p>");

    const res = await restoreRoute.POST(req("POST", ""), ctx<RestoreCtx>({ siteId: site.id, docId: doc.id, versionId: v1.version.id }));
    expect(res.status).toBe(200);
    const restored = await read<{ document: WritingDocumentDto; version: WritingVersionSummary }>(res);
    expect(restored.document.content).toBe("<p>Premier texte</p>");
    expect(restored.version.label).toMatch(/^Restauration du /);
    expect(await db.prisma.seoWritingVersion.count({ where: { documentId: doc.id } })).toBe(3);
  });

  it("isolation : le document du site A est introuvable (404) via le site B, partout", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const doc = await create(a.id);
    const vres = await versionsRoute.POST(req("POST", "", { content: "<p>x</p>" }), ctx<VersionsCtx>({ siteId: a.id, docId: doc.id }));
    const versionId = (await read<{ version: WritingVersionSummary }>(vres)).version.id;

    const dc = ctx<DocCtx>({ siteId: b.id, docId: doc.id });
    const vc = ctx<VersionsCtx>({ siteId: b.id, docId: doc.id });
    const rc = ctx<VersionCtx>({ siteId: b.id, docId: doc.id, versionId });
    const results = [
      await docRoute.GET(req("GET", ""), dc),
      await docRoute.PATCH(req("PATCH", "", { title: "pirate" }), dc),
      await docRoute.DELETE(req("DELETE", ""), dc),
      await versionsRoute.GET(req("GET", ""), vc),
      await versionsRoute.POST(req("POST", "", { content: "<p>pirate</p>" }), vc),
      await versionRoute.GET(req("GET", ""), rc),
      await restoreRoute.POST(req("POST", ""), ctx<RestoreCtx>({ siteId: b.id, docId: doc.id, versionId })),
      await exportRoute.GET(req("GET", "?format=html"), ctx<ExportCtx>({ siteId: b.id, docId: doc.id })),
    ];
    expect(results.map((r) => r.status)).toEqual([404, 404, 404, 404, 404, 404, 404, 404]);
    expect((await read<{ documents: unknown[] }>(await listRoute.GET(req("GET", ""), ctx<ListCtx>({ siteId: b.id })))).documents).toEqual([]);
    expect(await db.prisma.seoWritingDocument.findUniqueOrThrow({ where: { id: doc.id } })).toMatchObject({ title: "Guide complet", content: "<p>x</p>" });
  });

  it("site inconnu et identifiants inexistants ou mal formés : 404", async () => {
    const site = await mkSite();
    expect((await listRoute.GET(req("GET", ""), ctx<ListCtx>({ siteId: "cinconnu00000000000000000" }))).status).toBe(404);
    expect((await listRoute.POST(req("POST", "", { keyword: "k" }), ctx<ListCtx>({ siteId: "cinconnu00000000000000000" }))).status).toBe(404);
    for (const docId of ["cinconnu00000000000000000", "n'importe quoi"]) {
      const dc = ctx<DocCtx>({ siteId: site.id, docId });
      expect((await docRoute.GET(req("GET", ""), dc)).status).toBe(404);
      expect((await docRoute.PATCH(req("PATCH", "", { title: "x" }), dc)).status).toBe(404);
      expect((await docRoute.DELETE(req("DELETE", ""), dc)).status).toBe(404);
    }
    const doc = await create(site.id);
    expect((await versionRoute.GET(req("GET", ""), ctx<VersionCtx>({ siteId: site.id, docId: doc.id, versionId: "<script>" }))).status).toBe(404);
    expect((await restoreRoute.POST(req("POST", ""), ctx<RestoreCtx>({ siteId: site.id, docId: doc.id, versionId: "cinconnu00000000000000000" }))).status).toBe(404);
  });

  it("export docx et html : en-têtes, contenu enregistré, ancienne version, erreurs", async () => {
    const site = await mkSite();
    const doc = await create(site.id, { keyword: "k", title: "Guide de l'été : à lire <vite>" });
    const vc = ctx<VersionsCtx>({ siteId: site.id, docId: doc.id });
    const v = await read<{ version: WritingVersionSummary }>(await versionsRoute.POST(req("POST", "", { content: "<h2>Ancien</h2><p>Premier</p>" }), vc));
    await docRoute.PATCH(req("PATCH", "", { content: '<h2>Récent</h2><p onclick="x()">Dernier</p><script>evil()</script>' }), ctx<DocCtx>({ siteId: site.id, docId: doc.id }));
    const ec = ctx<ExportCtx>({ siteId: site.id, docId: doc.id });
    const get = (q: string) => exportRoute.GET(req("GET", `${base(site.id)}/${doc.id}/export${q}`), ec);

    const html = await get("?format=html");
    expect(html.status).toBe(200);
    expect(html.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    expect(html.headers.get("Cache-Control")).toBe("no-store");
    const disposition = html.headers.get("Content-Disposition") ?? "";
    expect(disposition).toContain('attachment; filename="guide-de-l-ete-a-lire-vite.html"');
    expect(disposition).toContain("filename*=UTF-8''guide-de-l-%C3%A9t%C3%A9-%C3%A0-lire-vite.html");
    const text = await html.text();
    expect(text).toContain("Récent");
    // Seul script admis : le bloc de données structurées généré (JSON-LD), jamais un script venu du contenu.
    expect(text).toContain('<script type="application/ld+json">');
    const withoutJsonLd = text.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "");
    expect(withoutJsonLd).not.toMatch(/evil|onclick|<script/);
    expect(text).toContain("<title>Guide de l&#39;été : à lire &lt;vite&gt;</title>");

    const old = await (await get(`?format=html&version=${v.version.id}`)).text();
    expect(old).toContain("Ancien");
    expect(old).not.toContain("Récent");

    const docx = await get("?format=docx");
    expect(docx.status).toBe(200);
    expect(docx.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(docx.headers.get("Content-Disposition")).toContain('filename="guide-de-l-ete-a-lire-vite.docx"');
    expect(docx.headers.get("Cache-Control")).toBe("no-store");
    const buf = Buffer.from(await docx.arrayBuffer());
    expect(buf.subarray(0, 2).toString("latin1")).toBe("PK");
    const xml = await (await JSZip.loadAsync(buf)).file("word/document.xml")!.async("string");
    expect(xml).toContain("Dernier");
    expect(xml).toContain("Heading2");

    expect((await get("")).status).toBe(400);
    expect((await get("?format=pdf")).status).toBe(400);
    expect((await get("?format=html&version=cinconnu00000000000000000")).status).toBe(404);

    const other = await create(site.id, { keyword: "autre" });
    const otherVersion = await read<{ version: WritingVersionSummary }>(
      await versionsRoute.POST(req("POST", "", { content: "<p>étranger</p>" }), ctx<VersionsCtx>({ siteId: site.id, docId: other.id })),
    );
    expect((await get(`?format=docx&version=${otherVersion.version.id}`)).status).toBe(404);
  });
});
