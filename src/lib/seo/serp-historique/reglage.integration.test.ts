import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";

/** Réglage du top 10 par site contre une vraie base SQLite temporaire. */

let dir: string;
let db: typeof import("@/lib/db");
let reglage: typeof import("./reglage");
const p = () => db.prisma as unknown as PrismaClient;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-top10-reglage-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  reglage = await import("./reglage");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoSerpTop10Settings.deleteMany();
  await db.prisma.site.deleteMany();
  await db.prisma.site.create({ data: { id: "siteA", name: "A", domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr" } });
});

describe("lireReglageTop10", () => {
  it("sans ligne : « tous » par défaut, et la lecture ne crée aucune ligne", async () => {
    expect(await reglage.lireReglageTop10("siteA", { prisma: p() })).toEqual({ siteId: "siteA", mode: "tous", parDefaut: true });
    expect(await db.prisma.seoSerpTop10Settings.count()).toBe(0);
  });

  it("site inconnu : 404", async () => {
    await expect(reglage.lireReglageTop10("absent", { prisma: p() })).rejects.toMatchObject({ status: 404 });
  });

  it("lit la ligne existante ; un mode inconnu en base est lu comme « tous »", async () => {
    await db.prisma.seoSerpTop10Settings.create({ data: { siteId: "siteA", mode: "desactive" } });
    expect(await reglage.lireReglageTop10("siteA")).toEqual({ siteId: "siteA", mode: "desactive", parDefaut: false });
    await db.prisma.seoSerpTop10Settings.update({ where: { siteId: "siteA" }, data: { mode: "bizarre" } });
    expect(await reglage.lireReglageTop10("siteA")).toEqual({ siteId: "siteA", mode: "tous", parDefaut: false });
  });
});

describe("ecrireReglageTop10", () => {
  it("crée la ligne pour un mode différent du défaut, puis la met à jour", async () => {
    expect(await reglage.ecrireReglageTop10("siteA", { mode: "prioritaires_et_chutes" })).toEqual({ siteId: "siteA", mode: "prioritaires_et_chutes", parDefaut: false });
    expect(await reglage.ecrireReglageTop10("siteA", { mode: "desactive" })).toMatchObject({ mode: "desactive" });
    expect(await db.prisma.seoSerpTop10Settings.count()).toBe(1);
  });

  it("le mode par défaut ne crée aucune ligne si elle n'existe pas ; avec une ligne, elle revient à « tous »", async () => {
    expect(await reglage.ecrireReglageTop10("siteA", { mode: "tous" })).toEqual({ siteId: "siteA", mode: "tous", parDefaut: true });
    expect(await db.prisma.seoSerpTop10Settings.count()).toBe(0);
    await reglage.ecrireReglageTop10("siteA", { mode: "desactive" });
    expect(await reglage.ecrireReglageTop10("siteA", { mode: "tous" })).toEqual({ siteId: "siteA", mode: "tous", parDefaut: false });
  });

  it("entrée invalide : refusée (champ inconnu, mode inconnu, absent)", async () => {
    await expect(reglage.ecrireReglageTop10("siteA", { mode: "autre" })).rejects.toThrow(/mode doit être/);
    await expect(reglage.ecrireReglageTop10("siteA", { mode: "tous", extra: 1 })).rejects.toThrow();
    await expect(reglage.ecrireReglageTop10("siteA", {})).rejects.toThrow();
    await expect(reglage.ecrireReglageTop10("siteA", null)).rejects.toThrow();
    expect(await db.prisma.seoSerpTop10Settings.count()).toBe(0);
  });

  it("site inconnu : 404", async () => {
    await expect(reglage.ecrireReglageTop10("absent", { mode: "desactive" })).rejects.toMatchObject({ status: 404 });
  });

  it("la suppression du site supprime son réglage (cascade)", async () => {
    await reglage.ecrireReglageTop10("siteA", { mode: "desactive" });
    await db.prisma.site.delete({ where: { id: "siteA" } });
    expect(await db.prisma.seoSerpTop10Settings.count()).toBe(0);
  });
});
