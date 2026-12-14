import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PageExtraite } from "./types";
import { INSTANTANE_TEXTE_MAX } from "./types";

/** Instantanés de page contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const T0 = new Date("2026-12-01T10:00:00.000Z");
const jours = (n: number, base = T0) => new Date(base.getTime() + n * 86_400_000);
const URL_A = "https://exemple.ci/a";

let dir: string;
let db: typeof import("@/lib/db");
let s: typeof import("./snapshots");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-page-snap-"));
  const url = toUrl(join(dir, "snap.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  s = await import("./snapshots");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.pageSnapshot.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain: string) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const page = (texte: string, extra: Partial<PageExtraite> = {}): PageExtraite => ({
  title: "Titre", metaDescription: "Desc", canonical: null, metaRobots: null, xRobotsTag: null, noindex: false,
  h1: ["Mon H1"], h2: [], h3: [], nombreMots: texte.split(/\s+/).filter(Boolean).length, texte, liensInternes: [], liensInternesTotal: 0,
  ...extra,
});

describe("enregistrerInstantane", () => {
  it("BASE puis IDENTIQUE puis CHANGEMENT", async () => {
    const site = await mkSite("exemple.ci");
    const e = (texte: string, n: number) => ({ siteId: site.id, url: URL_A, page: page(texte), statut: 200, maintenant: jours(n) });
    expect(await s.enregistrerInstantane(e("Bonjour le monde", 0))).toBe("BASE");
    expect(await s.enregistrerInstantane(e("Bonjour le monde", 1))).toBe("IDENTIQUE");
    // Casse et espaces ne comptent pas.
    expect(await s.enregistrerInstantane(e("  bonjour   LE monde ", 2))).toBe("IDENTIQUE");
    expect(await db.prisma.pageSnapshot.count()).toBe(1);
    expect(await s.enregistrerInstantane(e("Bonjour tout le monde", 3))).toBe("CHANGEMENT");
    expect(await s.enregistrerInstantane(e("Bonjour tout le monde", 4))).toBe("IDENTIQUE");
    const liste = await s.listerInstantanes(site.id, URL_A);
    expect(liste.map((l) => l.raison)).toEqual(["CHANGEMENT", "BASE"]);
    expect(liste[0].date).toBe(jours(3).toISOString());
    expect(liste[0].title).toBe("Titre");
    expect(liste[0].nombreMots).toBe(4);
    expect(liste[0].empreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(await s.dernierChangementInstantane(site.id, URL_A)).toEqual(jours(3));
  });

  it("n'enregistre rien pour un texte vide", async () => {
    const site = await mkSite("exemple.ci");
    expect(await s.enregistrerInstantane({ siteId: site.id, url: URL_A, page: page("  "), statut: 200 })).toBe("IDENTIQUE");
    expect(await db.prisma.pageSnapshot.count()).toBe(0);
    expect(await s.dernierChangementInstantane(site.id, URL_A)).toBeNull();
  });

  it("coupe le texte stocké et conserve h1, méta, statut", async () => {
    const site = await mkSite("exemple.ci");
    await s.enregistrerInstantane({ siteId: site.id, url: URL_A, page: page("x".repeat(INSTANTANE_TEXTE_MAX + 500)), statut: 200 });
    const i = await s.lireInstantane(site.id, URL_A);
    expect(i?.texte).toHaveLength(INSTANTANE_TEXTE_MAX);
    expect(i).toMatchObject({ h1: "Mon H1", metaDescription: "Desc", statut: 200, url: URL_A, raison: "BASE" });
  });

  it("garde au plus 30 instantanés par page (les plus anciens partent)", async () => {
    const site = await mkSite("exemple.ci");
    for (let n = 0; n < 33; n++) {
      await s.enregistrerInstantane({ siteId: site.id, url: URL_A, page: page(`version ${n}`), statut: 200, maintenant: jours(n) });
    }
    const liste = await s.listerInstantanes(site.id, URL_A, 100);
    expect(liste).toHaveLength(30);
    expect(liste[0].date).toBe(jours(32).toISOString());
    expect(liste[29].date).toBe(jours(3).toISOString());
    expect(await db.prisma.pageSnapshot.count()).toBe(30);
  });
});

describe("lecture et isolation", () => {
  it("lireInstantane : dernier, ou le plus récent au plus tard à `le`", async () => {
    const site = await mkSite("exemple.ci");
    for (let n = 0; n < 3; n++) {
      await s.enregistrerInstantane({ siteId: site.id, url: URL_A, page: page(`version ${n}`), statut: 200, maintenant: jours(n * 10) });
    }
    expect((await s.lireInstantane(site.id, URL_A))?.texte).toBe("version 2");
    expect((await s.lireInstantane(site.id, URL_A, { le: jours(15) }))?.texte).toBe("version 1");
    expect((await s.lireInstantane(site.id, URL_A, { le: jours(10) }))?.texte).toBe("version 1");
    expect(await s.lireInstantane(site.id, URL_A, { le: jours(-1) })).toBeNull();
    expect((await s.lireInstantane(site.id, URL_A, { le: null }))?.texte).toBe("version 2");
    expect(await s.lireInstantane(site.id, "https://exemple.ci/inconnue")).toBeNull();
  });

  it("isole les sites : même adresse, historiques distincts", async () => {
    const a = await mkSite("a.ci");
    const b = await mkSite("b.ci");
    expect(await s.enregistrerInstantane({ siteId: a.id, url: URL_A, page: page("texte A"), statut: 200 })).toBe("BASE");
    expect(await s.enregistrerInstantane({ siteId: b.id, url: URL_A, page: page("texte B"), statut: 200 })).toBe("BASE");
    expect(await s.enregistrerInstantane({ siteId: b.id, url: URL_A, page: page("texte A"), statut: 200 })).toBe("CHANGEMENT");
    expect((await s.lireInstantane(a.id, URL_A))?.texte).toBe("texte A");
    expect(await s.listerInstantanes(a.id, URL_A)).toHaveLength(1);
    expect(await s.listerInstantanes(b.id, URL_A)).toHaveLength(2);
    expect(await s.dernierChangementInstantane(a.id, URL_A)).toBeNull();
  });
});

describe("purgerInstantanes", () => {
  it("supprime au-delà de 90 jours par lots, mais garde le dernier instantané de chaque page", async () => {
    const site = await mkSite("exemple.ci");
    const maintenant = jours(200);
    const ligne = (url: string, n: number, takenAt: Date) => ({
      siteId: site.id, url, takenAt, reason: "CHANGEMENT", contentHash: `h${n}`, text: "t",
    });
    // 600 anciens (> 90 jours, donc deux lots) répartis sur 6 pages : 100 par page, tous de dates distinctes.
    await db.prisma.pageSnapshot.createMany({ data: Array.from({ length: 600 }, (_, i) => ligne(`https://exemple.ci/p${i % 6}`, i, new Date(T0.getTime() + i * 60_000))) });
    // Une page dont le seul instantané a plus de 90 jours : conservé (sinon un BASE daté d'aujourd'hui serait recréé).
    await db.prisma.pageSnapshot.create({ data: ligne("https://exemple.ci/seule", 5000, jours(1)) });
    // Une page à instantané récent (juste sous le seuil) et un instantané tout récent.
    await db.prisma.pageSnapshot.create({ data: ligne("https://exemple.ci/recente", 1000, new Date(maintenant.getTime() - 89 * 86_400_000)) });
    await db.prisma.pageSnapshot.create({ data: ligne("https://exemple.ci/recente", 1001, new Date(maintenant.getTime() - 1_000)) });
    expect(await s.purgerInstantanes(maintenant)).toBe(594);
    // 6 derniers instantanés anciens + la page seule + les 2 récents.
    expect(await db.prisma.pageSnapshot.count()).toBe(9);
    expect(await db.prisma.pageSnapshot.count({ where: { url: "https://exemple.ci/seule" } })).toBe(1);
    const derniers = await db.prisma.pageSnapshot.findMany({ where: { url: { startsWith: "https://exemple.ci/p" } }, orderBy: { takenAt: "desc" } });
    expect(derniers).toHaveLength(6);
    expect(await s.purgerInstantanes(maintenant)).toBe(0);
  });
});
