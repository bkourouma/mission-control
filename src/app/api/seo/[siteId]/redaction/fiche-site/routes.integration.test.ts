import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Route /api/seo/[siteId]/redaction/fiche-site contre une VRAIE base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let route: typeof import("./route");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-fichesite-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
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
  await db.prisma.seoWritingProfile.deleteMany();
  await db.prisma.site.deleteMany();
});

const req = (method: string, siteId: string, body?: unknown) =>
  new NextRequest(`http://localhost/api/seo/${siteId}/redaction/fiche-site`, {
    method,
    ...(body !== undefined ? { headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
const ctx = <T>(siteId: string) => ({ params: Promise.resolve({ siteId }) }) as unknown as T;
const get = (siteId: string) => route.GET(req("GET", siteId), ctx<Parameters<typeof route.GET>[1]>(siteId));
const put = (siteId: string, body?: unknown) => route.PUT(req("PUT", siteId, body), ctx<Parameters<typeof route.PUT>[1]>(siteId));
const mkSite = (domain: string) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });

const profile = { activity: "Agence web", audience: "PME", tone: 4, avoidWords: ["Leader", "leader", "synergie"], instructions: "Vouvoyer." };

interface Body {
  profile: { activity: string; audience: string; tone: number; avoidWords: string[]; instructions: string };
  exists: boolean;
  updatedAt: string | null;
  error?: string;
}

describe("route fiche du site", () => {
  it("GET sans fiche : fiche vide, exists false, pas de cache", async () => {
    const site = await mkSite("a.com");
    const res = await get(site.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ profile: { activity: "", audience: "", tone: 3, avoidWords: [], instructions: "" }, exists: false, updatedAt: null });
  });

  it("PUT puis GET : aller-retour, mots à éviter dédoublonnés, date renseignée", async () => {
    const site = await mkSite("a.com");
    const saved = (await (await put(site.id, profile)).json()) as Body;
    expect(saved).toMatchObject({ exists: true, profile: { ...profile, avoidWords: ["Leader", "synergie"] } });
    expect(Number.isNaN(Date.parse(saved.updatedAt ?? ""))).toBe(false);
    const read = (await (await get(site.id)).json()) as Body;
    expect(read).toEqual(saved);
  });

  it("PUT avec auteur par défaut : aller-retour, puis effacement par chaîne vide", async () => {
    const site = await mkSite("a.com");
    const saved = (await (await put(site.id, { ...profile, authorName: "Awa Koné", authorBio: "Courtière en assurance." })).json()) as Body & { profile: { authorName?: string; authorBio?: string } };
    expect(saved.profile).toMatchObject({ authorName: "Awa Koné", authorBio: "Courtière en assurance." });
    const read = (await (await get(site.id)).json()) as typeof saved;
    expect(read.profile.authorName).toBe("Awa Koné");
    const cleared = (await (await put(site.id, { ...profile, authorName: "", authorBio: "" })).json()) as typeof saved;
    expect(cleared.profile.authorName).toBeUndefined();
    const tooLong = await put(site.id, { ...profile, authorName: "x".repeat(121) });
    expect(tooLong.status).toBe(400);
  });

  it("isolation : la fiche du site A n'est pas lisible via le site B", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    await put(a.id, profile);
    const read = (await (await get(b.id)).json()) as Body;
    expect(read.exists).toBe(false);
    expect(read.profile.activity).toBe("");
  });

  it("site inconnu : 404 en lecture et en écriture", async () => {
    expect((await get("inconnu")).status).toBe(404);
    expect((await put("inconnu", profile)).status).toBe(404);
    expect(await db.prisma.seoWritingProfile.count()).toBe(0);
  });

  it("ton 7 : 400 avec message français", async () => {
    const site = await mkSite("a.com");
    const res = await put(site.id, { ...profile, tone: 7 });
    expect(res.status).toBe(400);
    expect(((await res.json()) as Body).error).toContain("ton");
  });

  it("mots à éviter vides refusés, corps invalide et corps trop gros : 400", async () => {
    const site = await mkSite("a.com");
    expect((await put(site.id, { ...profile, avoidWords: ["ok", "   "] })).status).toBe(400);
    expect((await put(site.id, "pas du json")).status).toBe(400);
    expect((await put(site.id, { ...profile, instructions: "x".repeat(300 * 1024) })).status).toBe(400);
    expect(await db.prisma.seoWritingProfile.count()).toBe(0);
  });
});
