import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Requêtes réelles proposées à l'explorateur, contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let mod: typeof import("./site-example-queries");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-exemples-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  mod = await import("./site-example-queries");
}, 180_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function newSite(name: string): Promise<string> {
  const site = await db.prisma.site.create({ data: { name, domain: `${name}.com`, scopeValue: `${name}.com`, country: "ci", language: "fr" } });
  return site.id;
}
const gsc = (siteId: string, date: string, query: string, impressions: number) =>
  db.prisma.gscQueryDay.create({ data: { siteId, date, query, clicks: 0, impressions, positionSum: impressions * 5 } });
const tracked = (siteId: string, query: string, status: "TRACKED" | "PROPOSED" = "TRACKED") =>
  db.prisma.seoKeyword.create({ data: { siteId, seoSiteId: siteId, siteDomain: "x.com", query, status } });

describe("loadSiteExampleQueries", () => {
  it("classe par impressions sur 28 jours, fusionne casse et espaces, ignore vides et anonymisées", async () => {
    const id = await newSite("a");
    await gsc(id, "2026-11-30", "Syndic Abidjan", 40);
    await gsc(id, "2026-11-29", "syndic  abidjan ", 30); // fusionne : 70
    await gsc(id, "2026-11-30", "gestion locative", 50);
    await gsc(id, "2026-11-28", "achat appartement", 20);
    await gsc(id, "2026-11-30", "(anonymized)", 999);
    await gsc(id, "2026-11-30", "   ", 999);
    await gsc(id, "2026-11-30", "autre requête", 5);
    // Hors fenêtre (dernier jour 30/11 : fenêtre du 03/11 au 30/11) : écartée malgré ses impressions.
    await gsc(id, "2026-11-02", "trop ancienne", 5000);
    expect(await mod.loadSiteExampleQueries(id)).toEqual(["syndic abidjan", "gestion locative", "achat appartement"]);
  });

  it("la fenêtre se termine au dernier jour présent, pas à aujourd'hui", async () => {
    const id = await newSite("b");
    await gsc(id, "2026-01-10", "vieille requête", 10);
    expect(await mod.loadSiteExampleQueries(id)).toEqual(["vieille requête"]);
  });

  it("complète avec les mots-clés suivis (pas les proposés), sans doublon", async () => {
    const id = await newSite("c");
    await gsc(id, "2026-11-30", "requête gsc", 10);
    await tracked(id, "Requête GSC");
    await tracked(id, "mot suivi un");
    await tracked(id, "mot proposé", "PROPOSED");
    await tracked(id, "mot suivi deux");
    expect(await mod.loadSiteExampleQueries(id)).toEqual(["requête gsc", "mot suivi un", "mot suivi deux"]);
  });

  it("sans Search Console : mots-clés suivis ; sans aucune donnée : liste vide (repli générique)", async () => {
    const id = await newSite("d");
    expect(await mod.loadSiteExampleQueries(id)).toEqual([]);
    await tracked(id, "seul mot suivi");
    expect(await mod.loadSiteExampleQueries(id)).toEqual(["seul mot suivi"]);
  });

  it("n'utilise que les données du site demandé", async () => {
    const e = await newSite("e");
    const f = await newSite("f");
    await gsc(e, "2026-11-30", "requête de e", 10);
    expect(await mod.loadSiteExampleQueries(f)).toEqual([]);
  });
});
