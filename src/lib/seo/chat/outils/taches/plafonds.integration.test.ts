import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil, type ContexteOutil } from "../contrat";
import { DEFAULT_CHAT_MONTHLY_CAP_USD } from "../../types";

/** Outil `regler_plafond` contre une VRAIE base SQLite temporaire (aucun appel réseau). */

const NOW = new Date("2026-12-12T12:00:00.000Z");
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
// Importé APRÈS DATABASE_URL : le registre charge tous les services, donc `@/lib/db`.
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./plafonds");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-plafonds-"));
  const url = toUrl(join(dir, "test.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  o = await import("./plafonds");
}, 120_000);

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(async () => {
  erreurConsole.mockRestore();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.prisma.seoAiSettings.deleteMany();
});

const ctx = (siteId: string | null = null, extra: Partial<ContexteOutil> = {}): ContexteOutil => ({
  prisma: db.prisma,
  maintenant: () => NOW,
  conversationId: "conv_1",
  acteur: "CHAT",
  siteId,
  plafondConfirmeUsd: null,
  confirme: false,
  ...extra,
});
const reglage = () => db.prisma.seoAiSettings.findUnique({ where: { id: 1 } });

async function evaluer(args: unknown, contexte = ctx()) {
  const a = analyserArguments(o.reglerPlafond, args);
  if (!a.ok) throw new Error(`analyse refusée : ${a.message}`);
  return { analyse: a, evaluation: await evaluerConfirmation(o.reglerPlafond, a.entrees, contexte) };
}

describe("regler_plafond", () => {
  it("passe l'intégrité du registre", () => {
    expect(verifierIntegrite(o.OUTILS_PLAFONDS)).toEqual([]);
  });

  it("relever le plafond IA exige une confirmation et n'écrit rien avant", async () => {
    await db.prisma.seoAiSettings.create({ data: { id: 1, monthlyCapUsd: 30 } });
    const { evaluation } = await evaluer({ plafond: "ia_mensuel", montantUsd: 60 });
    expect(evaluation.confirmer).toBe(true);
    expect(evaluation.coutEstimeUsd).toBe(0);
    expect(evaluation.resume).toContain("30,00 $");
    expect(evaluation.resume).toContain("60,00 $");
    expect((await reglage())?.monthlyCapUsd).toBe(30);
  });

  it("après confirmation, le plafond IA est écrit par le service", async () => {
    await db.prisma.seoAiSettings.create({ data: { id: 1, monthlyCapUsd: 30 } });
    const { analyse } = await evaluer({ plafond: "ia_mensuel", montantUsd: 60 });
    const r = await lancerOutil(o.reglerPlafond, analyse.json, ctx(null, { plafondConfirmeUsd: 0 }));
    expect(r.ok).toBe(true);
    expect((await reglage())?.monthlyCapUsd).toBe(60);
  });

  it("baisser le plafond IA s'applique sans confirmation", async () => {
    await db.prisma.seoAiSettings.create({ data: { id: 1, monthlyCapUsd: 30 } });
    const { analyse, evaluation } = await evaluer({ plafond: "ia_mensuel", montantUsd: 10 });
    expect(evaluation.confirmer).toBe(false);
    const r = await lancerOutil(o.reglerPlafond, analyse.json, ctx());
    expect(r.ok).toBe(true);
    expect((await reglage())?.monthlyCapUsd).toBe(10);
  });

  it("sans ligne de réglage, le plafond IA par défaut (30 $) sert de référence", async () => {
    expect((await evaluer({ plafond: "ia_mensuel", montantUsd: 31 })).evaluation.confirmer).toBe(true);
    expect((await evaluer({ plafond: "ia_mensuel", montantUsd: 30 })).evaluation.confirmer).toBe(false);
  });

  it("plafond du chat : relever exige une confirmation, baisser non ; défaut du code comme référence", async () => {
    const releve = await evaluer({ plafond: "chat_mensuel", montantUsd: DEFAULT_CHAT_MONTHLY_CAP_USD + 5 });
    expect(releve.evaluation.confirmer).toBe(true);
    expect(await reglage()).toBeNull();
    const r = await lancerOutil(o.reglerPlafond, releve.analyse.json, ctx(null, { plafondConfirmeUsd: 0 }));
    expect(r.ok).toBe(true);
    expect((await reglage())?.chatMonthlyCapUsd).toBe(DEFAULT_CHAT_MONTHLY_CAP_USD + 5);
    const baisse = await evaluer({ plafond: "chat_mensuel", montantUsd: 2 });
    expect(baisse.evaluation.confirmer).toBe(false);
    expect((await lancerOutil(o.reglerPlafond, baisse.analyse.json, ctx())).ok).toBe(true);
    expect((await reglage())?.chatMonthlyCapUsd).toBe(2);
  });

  it("refuse les entrées invalides : montant nul, négatif, au-delà de la borne, plafond inconnu, champ manquant", () => {
    for (const args of [
      { plafond: "ia_mensuel", montantUsd: 0 },
      { plafond: "ia_mensuel", montantUsd: -5 },
      { plafond: "ia_mensuel", montantUsd: 1001 },
      { plafond: "dataforseo", montantUsd: 10 },
      { plafond: "ia_mensuel" },
    ]) {
      const a = analyserArguments(o.reglerPlafond, args);
      expect(a.ok).toBe(false);
    }
  });

  it("s'applique aussi dans une conversation rattachée à un site (réglage global, sans siteId)", async () => {
    await db.prisma.seoAiSettings.create({ data: { id: 1, monthlyCapUsd: 30 } });
    const { evaluation } = await evaluer({ plafond: "ia_mensuel", montantUsd: 40 }, ctx("site_1"));
    expect(evaluation.refus).toBeNull();
    expect(evaluation.confirmer).toBe(true);
  });
});
