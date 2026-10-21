import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** Choix des pages à mesurer contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let choose: typeof import("./pages").chooseSpeedPages;

const NOW = new Date("2026-10-21T12:00:00Z"); // fenêtre : dates >= 2026-09-23

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-speed-pages-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  choose = (await import("./pages")).chooseSpeedPages;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.site.deleteMany(); // cascade : réglages et agrégats
});

async function makeSite(over: { scope?: "DOMAIN" | "SUBDOMAIN" | "SUBFOLDER" | "URL"; domain?: string; scopeValue?: string; speedPages?: unknown } = {}) {
  const domain = over.domain ?? "exemple.com";
  const site = await db.prisma.site.create({
    data: { name: domain, domain, scope: over.scope ?? "DOMAIN", scopeValue: over.scopeValue ?? domain },
  });
  if (over.speedPages !== undefined) {
    await db.prisma.siteAuditSettings.create({
      data: { siteId: site.id, speedPages: typeof over.speedPages === "string" ? over.speedPages : JSON.stringify(over.speedPages) },
    });
  }
  return site;
}

async function gsc(siteId: string, rows: Array<[page: string, clicks: number, impressions: number, date?: string]>) {
  await db.prisma.gscPageDay.createMany({
    data: rows.map(([page, clicks, impressions, date]) => ({ siteId, page, clicks, impressions, positionSum: 0, date: date ?? "2026-10-15" })),
  });
}

describe("chooseSpeedPages : site inconnu et sans données", () => {
  it("site inconnu : tableau vide", async () => {
    expect(await choose("inconnu", { now: NOW })).toEqual([]);
  });
  it("sans données Search Console : l'accueil seul", async () => {
    const site = await makeSite();
    expect(await choose(site.id, { now: NOW })).toEqual(["https://exemple.com/"]);
  });
});

describe("chooseSpeedPages : réglages renseignés", () => {
  it("accueil d'abord, pages normalisées, hors domaine et invalides ignorées, doublons retirés", async () => {
    const site = await makeSite({
      speedPages: [
        "https://Exemple.com/a#x",
        "https://exemple.com/a/", // doublon de /a
        "https://exemple.com/", // doublon de l'accueil
        "https://exemple.com.evil.org/b",
        "https://autre.org/c",
        "pas une url",
        42,
        "https://blog.exemple.com/d",
      ],
    });
    expect(await choose(site.id, { now: NOW })).toEqual(["https://exemple.com/", "https://exemple.com/a", "https://blog.exemple.com/d"]);
  });
  it("les réglages priment sur Search Console", async () => {
    const site = await makeSite({ speedPages: ["https://exemple.com/x"] });
    await gsc(site.id, [["https://exemple.com/populaire", 100, 1000]]);
    expect(await choose(site.id, { now: NOW })).toEqual(["https://exemple.com/", "https://exemple.com/x"]);
  });
  it("plafond de 20 pages hors accueil", async () => {
    const pages = Array.from({ length: 30 }, (_, i) => `https://exemple.com/p${i}`);
    const site = await makeSite({ speedPages: pages });
    const result = await choose(site.id, { now: NOW });
    expect(result).toHaveLength(21);
    expect(result[0]).toBe("https://exemple.com/");
    expect(result[20]).toBe("https://exemple.com/p19");
  });
  it("JSON invalide ou sans page : repli sur Search Console", async () => {
    let n = 0;
    for (const speedPages of ["{pas du json", "[]", '"texte"', '{"a":1}']) {
      const domain = `s${n++}.com`;
      const site = await makeSite({ speedPages, domain });
      await gsc(site.id, [[`https://${domain}/top`, 5, 50]]);
      expect(await choose(site.id, { now: NOW })).toEqual([`https://${domain}/`, `https://${domain}/top`]);
    }
  });
});

describe("chooseSpeedPages : repli Search Console", () => {
  it("tri par clics, puis impressions, puis ordre alphabétique (sommes sur la fenêtre)", async () => {
    const site = await makeSite();
    await gsc(site.id, [
      ["https://exemple.com/c", 10, 100],
      ["https://exemple.com/b", 10, 300],
      ["https://exemple.com/a", 10, 100],
      ["https://exemple.com/d", 4, 900],
      ["https://exemple.com/d", 7, 10, "2026-10-16"], // somme : 11 clics, passe devant
    ]);
    expect(await choose(site.id, { now: NOW })).toEqual([
      "https://exemple.com/",
      "https://exemple.com/d",
      "https://exemple.com/b",
      "https://exemple.com/a",
      "https://exemple.com/c",
    ]);
  });
  it("fenêtre de 28 jours : la limite est incluse, avant elle est exclue", async () => {
    const site = await makeSite();
    await gsc(site.id, [
      ["https://exemple.com/limite", 1, 1, "2026-09-23"],
      ["https://exemple.com/trop-vieux", 999, 999, "2026-09-22"],
    ]);
    expect(await choose(site.id, { now: NOW })).toEqual(["https://exemple.com/", "https://exemple.com/limite"]);
  });
  it("portée SUBFOLDER : seules les pages du dossier, l'accueil est celui du dossier", async () => {
    const site = await makeSite({ scope: "SUBFOLDER", scopeValue: "exemple.com/blog" });
    await gsc(site.id, [
      ["https://exemple.com/blog/article", 5, 50],
      ["https://www.exemple.com/blog/autre", 3, 30],
      ["https://exemple.com/boutique", 99, 999],
      ["https://exemple.com/blogger", 99, 999],
    ]);
    expect(await choose(site.id, { now: NOW })).toEqual([
      "https://exemple.com/blog",
      "https://exemple.com/blog/article",
      "https://www.exemple.com/blog/autre",
    ]);
  });
  it("doublon avec l'accueil et entre pages ; hors domaine écarté", async () => {
    const site = await makeSite();
    await gsc(site.id, [
      ["https://exemple.com/", 50, 500],
      ["https://exemple.com/a", 30, 300],
      ["https://exemple.com/a/", 20, 200],
      ["https://exemple.com.evil.org/z", 10, 100],
    ]);
    expect(await choose(site.id, { now: NOW })).toEqual(["https://exemple.com/", "https://exemple.com/a"]);
  });
  it("fichiers non HTML écartés", async () => {
    const site = await makeSite();
    await gsc(site.id, [
      ["https://exemple.com/doc.pdf", 90, 900],
      ["https://exemple.com/img/logo.PNG", 80, 800],
      ["https://exemple.com/style.css", 70, 700],
      ["https://exemple.com/app.js", 60, 600],
      ["https://exemple.com/sitemap.xml", 50, 500],
      ["https://exemple.com/archive.zip", 40, 400],
      ["https://exemple.com/page.html", 1, 10],
    ]);
    expect(await choose(site.id, { now: NOW })).toEqual(["https://exemple.com/", "https://exemple.com/page.html"]);
  });
  it("plafond de 20 pages hors accueil, 21 URL au total", async () => {
    const site = await makeSite();
    await gsc(site.id, Array.from({ length: 30 }, (_, i) => [`https://exemple.com/p${String(i).padStart(2, "0")}`, 100 - i, 10] as [string, number, number]));
    const result = await choose(site.id, { now: NOW });
    expect(result).toHaveLength(21);
    expect(result[1]).toBe("https://exemple.com/p00");
    expect(result[20]).toBe("https://exemple.com/p19");
  });
});
