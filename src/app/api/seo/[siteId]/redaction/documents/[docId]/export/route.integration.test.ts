import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Export d'un document de rédaction (md, docx, html, pdf) contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let siteId: string;
let docId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-export-"));
  const url = toUrl(join(dir, "export.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  route = await import("./route");
  siteId = (await db.prisma.site.create({ data: { name: "A", domain: "a.test", scopeValue: "a.test" } })).id;
  const { createDocument, saveVersion } = await import("@/lib/seo/writing/documents");
  const doc = await createDocument({ id: siteId, domain: "a.test" }, { keyword: "syndic", title: "Guide du syndic", type: "ARTICLE" });
  docId = doc.id;
  await saveVersion(siteId, docId, { kind: "MANUAL_SAVE", label: "Créé par le chat", content: "<h2>Titre</h2><p>Un <strong>texte</strong>.</p><ul><li>a</li></ul>" });
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const appeler = (format: string) =>
  route.GET(new NextRequest(`http://localhost/api/x?format=${format}`), { params: Promise.resolve({ siteId, docId }) } as never);

describe("export d'un document", () => {
  it("md : Markdown avec le titre, en pièce jointe", async () => {
    const r = await appeler("md");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/markdown");
    expect(r.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(await r.text()).toBe("# Guide du syndic\n\n## Titre\n\nUn **texte**.\n\n- a\n");
  });
  it("docx et html", async () => {
    const docx = await appeler("docx");
    expect(docx.status).toBe(200);
    expect(Buffer.from(await docx.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
    const html = await appeler("html");
    expect(html.status).toBe(200);
    expect(await html.text()).toContain("Guide du syndic");
  });
  it("pdf : fichier PDF, ou 503 pdf_unavailable si Chromium est absent (jamais d'erreur brute)", async () => {
    const r = await appeler("pdf");
    if (r.status === 200) {
      expect(r.headers.get("content-type")).toBe("application/pdf");
      expect(Buffer.from(await r.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    } else {
      expect(r.status).toBe(503);
      expect((await r.json()).code).toBe("pdf_unavailable");
    }
  }, 60_000);
  it("format inconnu : 400", async () => {
    expect((await appeler("exe")).status).toBe(400);
  });
});
