import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CHAT_MONTHLY_CAP_USD } from "./types";

/** Budget du chat contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
let dir: string;
let db: typeof import("@/lib/db");
let b: typeof import("./budget");
let s: typeof import("./store");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-budget-"));
  const url = toUrl(join(dir, "chat.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  b = await import("./budget");
  s = await import("./store");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAiSpend.deleteMany();
  await db.prisma.seoAiSettings.deleteMany();
});

const date = (iso: string) => () => new Date(iso);
const depense = (month: string, usage: string, costUsd: number) =>
  db.prisma.seoAiSpend.create({ data: { month, usage, model: "m", costUsd } });

describe("budget du chat (base réelle)", () => {
  const deps = () => ({ prisma: db.prisma, maintenant: date("2026-12-12T12:00:00Z") });

  it("sans rien : plafond du chat par défaut, plafond global par défaut, dépense nulle", async () => {
    const e = await b.lireEtatBudgetChat(deps());
    expect(e).toMatchObject({ depenseMoisUsd: 0, plafondUsd: DEFAULT_CHAT_MONTHLY_CAP_USD, plafondAtteint: false, depenseGlobaleUsd: 0 });
    expect(e.plafondGlobalUsd).toBeGreaterThan(0);
  });

  it("ne compte pour le chat que l'usage chat du mois courant ; le global compte tous les usages", async () => {
    await depense("2026-12", "chat", 1.5);
    await depense("2026-12", "chat", 0.5);
    await depense("2026-12", "article", 4);
    await depense("2026-11", "chat", 7);
    const e = await b.lireEtatBudgetChat(deps());
    expect(e.depenseMoisUsd).toBeCloseTo(2, 9);
    expect(e.depenseGlobaleUsd).toBeCloseTo(6, 9);
  });

  it("prend le plafond réglé du chat et le plafond global réglé", async () => {
    await s.ecrirePlafondChatUsd(3, { prisma: db.prisma });
    await db.prisma.seoAiSettings.update({ where: { id: 1 }, data: { monthlyCapUsd: 12 } });
    const e = await b.lireEtatBudgetChat(deps());
    expect(e).toMatchObject({ plafondUsd: 3, plafondGlobalUsd: 12 });
    await s.ecrirePlafondChatUsd(null, { prisma: db.prisma });
    expect((await b.lireEtatBudgetChat(deps())).plafondUsd).toBe(DEFAULT_CHAT_MONTHLY_CAP_USD);
  });

  it("le mois change à minuit UTC (pas de cache)", async () => {
    await depense("2026-12", "chat", 9);
    const avant = await b.lireEtatBudgetChat({ prisma: db.prisma, maintenant: date("2026-12-31T23:59:59Z") });
    const apres = await b.lireEtatBudgetChat({ prisma: db.prisma, maintenant: date("2027-01-01T00:00:00Z") });
    expect(avant.depenseMoisUsd).toBe(9);
    expect(apres.depenseMoisUsd).toBe(0);
  });

  it("plafond du chat atteint : refus CHAT ; une dépense d'un autre usage ne l'atteint pas", async () => {
    await depense("2026-12", "article", 20);
    expect((await b.lireEtatBudgetChat(deps())).plafondAtteint).toBe(false);
    await depense("2026-12", "chat", 10);
    const v = await b.verifierBudgetChat(0.01, deps());
    expect(v).toMatchObject({ ok: false, raison: "CHAT" });
    expect(v.etat.plafondAtteint).toBe(true);
  });

  it("une estimation qui fait dépasser est refusée, une plus petite passe", async () => {
    await depense("2026-12", "chat", 9.5);
    expect((await b.verifierBudgetChat(0.6, deps())).raison).toBe("CHAT");
    expect((await b.verifierBudgetChat(0.4, deps())).ok).toBe(true);
  });

  it("plafond global atteint par d'autres usages : refus GLOBAL, état plafondAtteint", async () => {
    await db.prisma.seoAiSettings.update({ where: { id: 1 }, data: { monthlyCapUsd: 5 } }).catch(async () => {
      await db.prisma.seoAiSettings.create({ data: { id: 1, monthlyCapUsd: 5 } });
    });
    await depense("2026-12", "article", 5);
    const v = await b.verifierBudgetChat(0.01, deps());
    expect(v).toMatchObject({ ok: false, raison: "GLOBAL" });
    expect(v.etat.plafondAtteint).toBe(true);
  });

  it("le port expose etat() et verifier()", async () => {
    await depense("2026-12", "chat", 1);
    const port = b.creerPortBudget(deps());
    expect((await port.etat()).depenseMoisUsd).toBe(1);
    expect((await port.verifier(0.1)).ok).toBe(true);
    await depense("2026-12", "chat", 9);
    expect((await port.verifier(0.1)).ok).toBe(false);
  });
});
