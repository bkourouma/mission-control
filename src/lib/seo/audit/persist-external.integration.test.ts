import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditLinkData, AuditPageData } from "./types";

/** Le statut sondé d'un lien EXTERNE survit à finalizeLinks (Prisma et mémoire) ; celui des liens internes vient de la page cible. */

let dir: string;
let db: typeof import("@/lib/db");
let persist: typeof import("@/lib/seo/audit/persist");
let memory: typeof import("@/lib/seo/audit/persist-memory");
let siteId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-persist-ext-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  persist = await import("@/lib/seo/audit/persist");
  memory = await import("@/lib/seo/audit/persist-memory");
  siteId = (await db.prisma.site.create({ data: { name: "Test", domain: "exemple.com", scopeValue: "exemple.com" } })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const B = "https://exemple.com";
const page = (path: string, statusCode: number): AuditPageData => ({
  url: B + path, finalUrl: null, statusCode, redirectChain: [], depth: 0, responseMs: 10, htmlBytes: 10, cssBytes: null, jsBytes: null, imageBytes: null,
  contentType: "text/html", title: null, titleLength: null, metaDescription: null, metaDescriptionLength: null, h1: null, h1Count: 0, canonical: null,
  robotsMeta: null, xRobotsTag: null, indexable: true, blockedByRobots: false, hreflang: [], lang: null, internalLinksOut: 0, externalLinksOut: 0,
  brokenLinksOut: 0, inlinks: 0, imagesCount: 0, imagesWithoutAlt: 0, schemaTypes: [], mixedContentCount: 0, schemaInvalidCount: 0, inSitemap: false,
  linkRank: null, wordCount: null, contentHash: null, rendered: false, fetchError: null,
});
const links = (): AuditLinkData[] => [
  { fromUrl: B + "/", toUrl: "https://autre.com/casse", toPageUrl: null, isInternal: false, nofollow: false, anchor: null, toStatus: 404 },
  { fromUrl: B + "/", toUrl: "https://autre.com/ok", toPageUrl: null, isInternal: false, nofollow: false, anchor: null, toStatus: 200 },
  { fromUrl: B + "/", toUrl: "https://autre.com/non-sonde", toPageUrl: null, isInternal: false, nofollow: false, anchor: null, toStatus: null },
  { fromUrl: B + "/", toUrl: B + "/b", toPageUrl: null, isInternal: true, nofollow: false, anchor: null, toStatus: 999 }, // ignoré : un lien interne prend le statut de sa page cible
];

describe("statut des liens externes", () => {
  it("magasin Prisma : conservé pour les externes, calculé pour les internes", async () => {
    const auditId = (await db.prisma.siteAudit.create({ data: { siteId, trigger: "MANUAL", status: "RUNNING", startedAt: new Date() } })).id;
    const store = persist.createPrismaAuditStore(auditId);
    await store.savePages([{ page: page("/", 200), links: links() }, { page: page("/b", 404), links: [] }]);
    await store.finalizeLinks();
    const rows = await db.prisma.auditLink.findMany({ where: { auditId } });
    const status = (to: string) => rows.find((r) => r.toUrl === to)?.toStatus;
    expect(status("https://autre.com/casse")).toBe(404);
    expect(status("https://autre.com/ok")).toBe(200);
    expect(status("https://autre.com/non-sonde")).toBeNull();
    expect(status(B + "/b")).toBe(404);
  });

  it("magasin en mémoire : même comportement", async () => {
    const store = memory.createMemoryAuditStore();
    await store.savePages([{ page: page("/", 200), links: links() }, { page: page("/b", 404), links: [] }]);
    await store.finalizeLinks();
    const status = (to: string) => store.links.find((l) => l.toUrl === to)?.toStatus;
    expect(status("https://autre.com/casse")).toBe(404);
    expect(status("https://autre.com/ok")).toBe(200);
    expect(status("https://autre.com/non-sonde")).toBeNull();
    expect(status(B + "/b")).toBe(404);
  });
});
