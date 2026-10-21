import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";

/** Réglages d'audit contre une VRAIE base SQLite temporaire (migrations réelles). */

let dir: string;
let db: typeof import("@/lib/db");
let lib: typeof import("@/lib/seo/audit/schedule-settings");
let types: typeof import("@/lib/seo/audit/types-settings");
let siteId: string;
let archivedId: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-sched-settings-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  lib = await import("@/lib/seo/audit/schedule-settings");
  types = await import("@/lib/seo/audit/types-settings");
  siteId = (await db.prisma.site.create({ data: { name: "Test", domain: "exemple.com", scopeValue: "exemple.com" } })).id;
  archivedId = (await db.prisma.site.create({ data: { name: "Archivé", domain: "archive.com", scopeValue: "archive.com", archivedAt: new Date() } })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("getAuditSettings", () => {
  it("renvoie les défauts sans ligne", async () => {
    expect(await lib.getAuditSettings(siteId)).toEqual(types.DEFAULT_AUDIT_SETTINGS);
    expect(await db.prisma.siteAuditSettings.count({ where: { siteId } })).toBe(0);
  });

  it("404 pour un site absent", async () => {
    await expect(lib.getAuditSettings("inconnu")).rejects.toMatchObject({ status: 404, message: "Site introuvable." });
    await expect(lib.updateAuditSettings("inconnu", {})).rejects.toMatchObject({ status: 404 });
  });
});

describe("updateAuditSettings", () => {
  it("fusion partielle : seules les clés fournies changent", async () => {
    const a = await lib.updateAuditSettings(siteId, { hour: 4, bot: "DESKTOP" });
    expect(a).toEqual({ ...types.DEFAULT_AUDIT_SETTINGS, hour: 4, bot: "DESKTOP" });
    const b = await lib.updateAuditSettings(siteId, { maxPages: 100 });
    expect(b).toEqual({ ...types.DEFAULT_AUDIT_SETTINGS, hour: 4, bot: "DESKTOP", maxPages: 100 });
    expect(await lib.getAuditSettings(siteId)).toEqual(b);
  });

  it("décode les listes (JSON et une adresse par ligne)", async () => {
    const dto = await lib.updateAuditSettings(siteId, {
      includeRules: ["/blog/*"],
      excludeRules: ["/admin/*", "/admin/*"],
      stripParams: ["utm_source"],
      urlList: ["https://exemple.com/a", "https://www.exemple.com/b"],
      sourceUrlList: true,
      speedPages: ["https://exemple.com/produits"],
    });
    expect(dto.includeRules).toEqual(["/blog/*"]);
    expect(dto.excludeRules).toEqual(["/admin/*"]);
    expect(dto.stripParams).toEqual(["utm_source"]);
    expect(dto.urlList).toEqual(["https://exemple.com/a", "https://www.exemple.com/b"]);
    expect(dto.speedPages).toEqual(["https://exemple.com/produits"]);
    const row = await db.prisma.siteAuditSettings.findUniqueOrThrow({ where: { siteId } });
    expect(row.urlList).toBe("https://exemple.com/a\nhttps://www.exemple.com/b");
    await lib.updateAuditSettings(siteId, { sourceUrlList: false, urlList: [] });
  });

  it("tolère un JSON illisible (liste vide)", async () => {
    await db.prisma.siteAuditSettings.update({ where: { siteId }, data: { includeRules: "pas du json", excludeRules: "{}", stripParams: "[1,\"a\"]" } });
    const dto = lib.settingsRowToDto(await db.prisma.siteAuditSettings.findUniqueOrThrow({ where: { siteId } }));
    expect(dto.includeRules).toEqual([]);
    expect(dto.excludeRules).toEqual([]);
    expect(dto.stripParams).toEqual(["a"]);
    await lib.updateAuditSettings(siteId, { includeRules: [], excludeRules: [], stripParams: [] });
  });

  it("identifiants : chiffrés en base, jamais relus, effacés par null, intacts si absents", async () => {
    const dto = await lib.updateAuditSettings(siteId, { credentials: { utilisateur: "alice-secrète", motDePasse: "p@ss-très-secret" } });
    expect(dto.hasCredentials).toBe(true);
    expect(JSON.stringify(dto)).not.toContain("alice");
    const row = await db.prisma.siteAuditSettings.findUniqueOrThrow({ where: { siteId } });
    expect(row.httpCredentials).toBeTruthy();
    expect(row.httpCredentials).not.toContain("alice-secrète");
    expect(row.httpCredentials).not.toContain("p@ss-très-secret");
    expect(await lib.loadCredentials(siteId)).toEqual({ utilisateur: "alice-secrète", motDePasse: "p@ss-très-secret" });

    // clé absente : intact
    expect((await lib.updateAuditSettings(siteId, { hour: 5 })).hasCredentials).toBe(true);
    expect(await lib.loadCredentials(siteId)).toEqual({ utilisateur: "alice-secrète", motDePasse: "p@ss-très-secret" });

    // null : effacé
    expect((await lib.updateAuditSettings(siteId, { credentials: null })).hasCredentials).toBe(false);
    expect(await lib.loadCredentials(siteId)).toBeNull();
    expect((await db.prisma.siteAuditSettings.findUniqueOrThrow({ where: { siteId } })).httpCredentials).toBeNull();
  });

  it("identifiants illisibles : erreur française sans secret", async () => {
    await db.prisma.siteAuditSettings.update({ where: { siteId }, data: { httpCredentials: "v1.xxx.yyy.zzz" } });
    const err = await lib.loadCredentials(siteId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("Les identifiants HTTP enregistrés sont illisibles");
    await lib.updateAuditSettings(siteId, { credentials: null });
  });

  it("valeurs invalides : l'erreur zod remonte", async () => {
    await expect(lib.updateAuditSettings(siteId, { hour: 30 })).rejects.toBeInstanceOf(ZodError);
    await expect(lib.updateAuditSettings(siteId, { inconnu: 1 })).rejects.toBeInstanceOf(ZodError);
  });

  it("refuse l'absence de toute source", async () => {
    await expect(lib.updateAuditSettings(siteId, { sourceSite: false, sourceSitemap: false, sourceUrlList: false })).rejects.toBeInstanceOf(ZodError);
    // cohérence de l'état FUSIONNÉ : on coupe une source à la fois
    await lib.updateAuditSettings(siteId, { sourceSite: false });
    await expect(lib.updateAuditSettings(siteId, { sourceSitemap: false })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("au moins une source") });
    await lib.updateAuditSettings(siteId, { sourceSite: true });
  });

  it("refuse la source « liste d'adresses » avec une liste vide (état fusionné)", async () => {
    await expect(lib.updateAuditSettings(siteId, { sourceUrlList: true })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("au moins une adresse") });
    expect((await lib.getAuditSettings(siteId)).sourceUrlList).toBe(false);
  });

  it("refuse une adresse hors domaine (liste et pages de vitesse), cinq au plus citées", async () => {
    await expect(lib.updateAuditSettings(siteId, { urlList: ["https://exemple.com/ok", "https://autre.org/x"] })).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining("n'appartient pas au domaine du site (exemple.com)"),
    });
    await expect(lib.updateAuditSettings(siteId, { speedPages: ["https://autre.org/p"] })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/^Dans les pages de vitesse : /) });
    await expect(lib.updateAuditSettings(siteId, { urlList: ["https://autre.org/x"] })).rejects.toMatchObject({ message: expect.stringMatching(/^Dans la liste d'adresses : /) });
    const sept = Array.from({ length: 7 }, (_, i) => `https://hors${i}.org/`);
    const err = (await lib.updateAuditSettings(siteId, { urlList: sept }).catch((e: unknown) => e)) as Error;
    expect(err.message).toContain("hors4.org");
    expect(err.message).not.toContain("hors5.org");
    expect(err.message).toContain("n'appartiennent pas");
    expect((await lib.getAuditSettings(siteId)).urlList).toEqual([]);
  });

  it("accepte un site archivé", async () => {
    const dto = await lib.updateAuditSettings(archivedId, { frequency: "MANUAL" });
    expect(dto.frequency).toBe("MANUAL");
  });
});

describe("buildSettingsSnapshot", () => {
  it("ne contient jamais de valeur d'identifiant", async () => {
    const dto = await lib.updateAuditSettings(siteId, { credentials: { utilisateur: "jean-unique", motDePasse: "mdp-unique-42" } });
    const json = JSON.stringify(lib.buildSettingsSnapshot(dto));
    expect(json).not.toContain("jean-unique");
    expect(json).not.toContain("mdp-unique-42");
    expect(JSON.parse(json).hasCredentials).toBe(true);
    expect(json).not.toContain("httpCredentials");
    await lib.updateAuditSettings(siteId, { credentials: null });
  });
});
