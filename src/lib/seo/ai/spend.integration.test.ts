import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/** Compteur de dépense IA contre une vraie base SQLite temporaire (migrate deploy puis Prisma). */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let spend: typeof import("./spend");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-aispend-"));
  const url = toUrl(join(dir, "ia.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  spend = await import("./spend");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe("compteur de dépense IA sur base réelle", () => {
  it("plafond par défaut, puis mise à jour relue", async () => {
    expect(await spend.getAiMonthlyCap()).toBe(30);
    expect(await spend.setAiMonthlyCap(45.678)).toBe(45.68);
    expect(await spend.getAiMonthlyCap()).toBe(45.68);
    expect(await spend.setAiMonthlyCap(20)).toBe(20);
    expect(await db.prisma.seoAiSettings.count()).toBe(1);
    await expect(spend.setAiMonthlyCap(0)).rejects.toBeInstanceOf(spend.AiSettingsError);
    expect(await spend.getAiMonthlyCap()).toBe(20);
  });

  it("enregistre, additionne par mois et ventile par usage", async () => {
    const site = await db.prisma.site.create({ data: { name: "Exemple", domain: "exemple.com", scopeValue: "exemple.com" } });
    const ledger = spend.createPrismaAiSpendLedger();
    const base = { model: "deepseek/test", inputTokens: 10, outputTokens: 5, cachedTokens: 2, costSource: "reported" as const };
    await ledger.record({ ...base, month: "2026-10", usage: "article", costUsd: 3.25, siteId: site.id, generationId: "g1" });
    await ledger.record({ ...base, month: "2026-10", usage: "brief", costUsd: 1.5 });
    await ledger.record({ ...base, month: "2026-09", usage: "brief", costUsd: 40 });

    const row = await db.prisma.seoAiSpend.findFirstOrThrow({ where: { generationId: "g1" } });
    expect(row).toMatchObject({ cachedTokens: 2, costSource: "reported", siteId: site.id, documentId: null });

    expect(await ledger.monthTotal("2026-10")).toBe(4.75);
    const s = await spend.getAiSpend("2026-10");
    expect(s).toMatchObject({ spentUsd: 4.75, capUsd: 20, remainingUsd: 15.25, level: "ok", callCount: 2, byUsage: { article: 3.25, brief: 1.5 } });
    expect((await spend.getAiSpend("2026-09")).level).toBe("reached");
  });
});
