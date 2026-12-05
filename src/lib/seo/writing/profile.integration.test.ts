import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZodError } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Fiche du site contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let profile: typeof import("./profile");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-profile-"));
  const url = "file:" + join(dir, "fiche.db").split("\\").join("/");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  profile = await import("./profile");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoWritingProfile.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain: string) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const input = { activity: "Agence web", audience: "PME", tone: 4, avoidWords: ["Leader", "leader", "synergie"], instructions: "Vouvoyer." };

describe("fiche du site sur base réelle", () => {
  it("null sans fiche, puis aller-retour avec mots à éviter dédoublonnés", async () => {
    const site = await mkSite("a.com");
    expect(await profile.getSiteProfile(site.id)).toBeNull();
    const saved = await profile.saveSiteProfile(site.id, input);
    expect(saved).toEqual({ ...input, avoidWords: ["Leader", "synergie"] });
    expect(await profile.getSiteProfile(site.id)).toEqual(saved);
    const again = await profile.saveSiteProfile(site.id, { ...input, tone: 2 });
    expect(again.tone).toBe(2);
    expect(await db.prisma.seoWritingProfile.count()).toBe(1);
  });

  it("auteur par défaut : enregistré, conservé si absent de la demande, effacé par une chaîne vide", async () => {
    const site = await mkSite("a.com");
    const saved = await profile.saveSiteProfile(site.id, { ...input, authorName: " Awa Koné ", authorBio: "Courtière en assurance." });
    expect(saved).toMatchObject({ authorName: "Awa Koné", authorBio: "Courtière en assurance." });
    const kept = await profile.saveSiteProfile(site.id, { ...input, tone: 2 });
    expect(kept).toMatchObject({ authorName: "Awa Koné", authorBio: "Courtière en assurance." });
    const cleared = await profile.saveSiteProfile(site.id, { ...input, authorName: "", authorBio: "" });
    expect(cleared).not.toHaveProperty("authorName");
    expect(cleared).not.toHaveProperty("authorBio");
    const row = await db.prisma.seoWritingProfile.findUnique({ where: { siteId: site.id } });
    expect(row).toMatchObject({ authorName: null, authorBio: null });
  });

  it("isolation : la fiche d'un site n'est pas lisible via un autre", async () => {
    const a = await mkSite("a.com");
    const b = await mkSite("b.com");
    await profile.saveSiteProfile(a.id, input);
    expect(await profile.getSiteProfile(b.id)).toBeNull();
  });

  it("site inconnu : 404 ; données invalides : ZodError", async () => {
    await expect(profile.saveSiteProfile("inconnu", input)).rejects.toMatchObject({ status: 404 });
    const site = await mkSite("a.com");
    await expect(profile.saveSiteProfile(site.id, { ...input, tone: 7 })).rejects.toBeInstanceOf(ZodError);
    await expect(profile.saveSiteProfile(site.id, { ...input, avoidWords: ["ok", "  "] })).rejects.toBeInstanceOf(ZodError);
    expect(await profile.getSiteProfile(site.id)).toBeNull();
  });

  it("ton stocké invalide : ton par défaut à la relecture", async () => {
    const site = await mkSite("a.com");
    await db.prisma.seoWritingProfile.create({ data: { siteId: site.id, tone: 9, avoidWords: "n'importe quoi" } });
    expect(await profile.getSiteProfile(site.id)).toMatchObject({ tone: 3, avoidWords: [] });
  });
});
