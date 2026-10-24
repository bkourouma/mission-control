import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { originalityOverviewSchema } from "@/lib/seo/originality/schemas";

/** Routes squelettes /originalite et /originalite/devis (lot 0) contre une VRAIE base SQLite temporaire : réponses propres, ordre des contrôles. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");
let devis: typeof import("./devis/route");
let docs: typeof import("@/lib/seo/writing/documents");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-orig-routes-"));
  const url = "file:" + join(dir, "test.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  docs = await import("@/lib/seo/writing/documents");
  route = await import("./route");
  devis = await import("./devis/route");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingDocument.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain = "exemple.com", extra: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain, ...extra } });
const mkDoc = (site: { id: string; domain: string }) => docs.createDocument(site, { keyword: "plombier lyon" } as Parameters<typeof docs.createDocument>[1]);
const request = (siteId: string, docId: string, suffix: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo/${siteId}/redaction/documents/${docId}/originalite${suffix}`, {
    method: body === undefined ? "GET" : "POST",
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
const params = (siteId: string, docId: string) => ({ params: Promise.resolve({ siteId, docId }) }) as never;
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

describe("GET .../originalite", () => {
  it("renvoie un état vide valide pour un texte jamais analysé", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    const res = await route.GET(request(site.id, doc.id, ""), params(site.id, doc.id));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(originalityOverviewSchema.parse(await res.json())).toEqual({ latest: null, history: [] });
  });

  it("404 pour un site ou un texte inconnu, ou un texte d'un autre site", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    const doc = await mkDoc(a);
    expect((await route.GET(request("nope", doc.id, ""), params("nope", doc.id))).status).toBe(404);
    expect((await route.GET(request(a.id, "nope", ""), params(a.id, "nope"))).status).toBe(404);
    expect((await route.GET(request(b.id, doc.id, ""), params(b.id, doc.id))).status).toBe(404);
  });
});

describe("GET .../originalite/devis", () => {
  it("501 propre (message français) tant que le service n'est pas branché", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    const res = await devis.GET(request(site.id, doc.id, "/devis"), params(site.id, doc.id));
    expect(res.status).toBe(501);
    expect(await errorOf(res)).toMatch(/pas encore disponible/);
  });

  it("404 pour un texte inconnu", async () => {
    const site = await mkSite();
    expect((await devis.GET(request(site.id, "nope", "/devis"), params(site.id, "nope"))).status).toBe(404);
  });
});

describe("POST .../originalite", () => {
  it("501 propre pour un corps valide", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    const res = await route.POST(request(site.id, doc.id, "", { maxCostUsd: 0.002 }), params(site.id, doc.id));
    expect(res.status).toBe(501);
    expect(await errorOf(res)).toMatch(/pas encore disponible/);
  });

  it("ordre des contrôles : 404 (site, texte), 409 (site archivé), 400 (corps), puis 501", async () => {
    const site = await mkSite();
    const doc = await mkDoc(site);
    const archived = await mkSite("archive.com", { archivedAt: new Date() });
    const archivedDoc = await mkDoc(archived);
    expect((await route.POST(request("nope", doc.id, "", {}), params("nope", doc.id))).status).toBe(404);
    expect((await route.POST(request(site.id, "nope", "", {}), params(site.id, "nope"))).status).toBe(404);
    expect((await route.POST(request(archived.id, archivedDoc.id, "", {}), params(archived.id, archivedDoc.id))).status).toBe(409);
    expect((await route.POST(request(site.id, doc.id, "", {}), params(site.id, doc.id))).status).toBe(400);
    expect((await route.POST(request(site.id, doc.id, "", { maxCostUsd: -1 }), params(site.id, doc.id))).status).toBe(400);
    expect((await route.POST(request(site.id, doc.id, "", { maxCostUsd: "1" }), params(site.id, doc.id))).status).toBe(400);
  });
});
