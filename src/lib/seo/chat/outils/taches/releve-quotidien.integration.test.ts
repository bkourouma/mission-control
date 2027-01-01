import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { analyserArguments, evaluerConfirmation, lancerOutil, type ContexteOutil } from "../contrat";

/** Outil `regler_releve_quotidien` contre une VRAIE base SQLite temporaire. Aucun client DataForSEO n'existe ici : aucun appel possible. */

const NOW = new Date("2026-12-12T12:00:00.000Z");
const toUrl = (file: string) => "file:" + file.split("\\").join("/");

let dir: string;
let db: typeof import("@/lib/db");
let verifierIntegrite: typeof import("../registre").verifierIntegrite;
let o: typeof import("./releve-quotidien");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-daily-"));
  const url = toUrl(join(dir, "test.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  verifierIntegrite = (await import("../registre")).verifierIntegrite;
  o = await import("./releve-quotidien");
}, 120_000);

const erreurConsole = vi.spyOn(console, "error").mockImplementation(() => {});
afterAll(async () => {
  erreurConsole.mockRestore();
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  const p = db.prisma;
  await p.seoRankDailyTask.deleteMany();
  await p.seoRankDailySettings.deleteMany();
  await p.seoSiteAlertSettings.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
});

const ctx = (siteId: string | null, extra: Partial<ContexteOutil> = {}): ContexteOutil => ({
  prisma: db.prisma,
  maintenant: () => NOW,
  conversationId: "conv_1",
  acteur: "CHAT",
  siteId,
  plafondConfirmeUsd: null,
  confirme: false,
  ...extra,
});

async function seed(id: string, prioritaires: number, extra: Record<string, unknown> = {}) {
  await db.prisma.site.create({ data: { id, name: id, domain: `${id}.com`, scopeValue: `${id}.com`, country: "ci", language: "fr", ...extra } });
  for (let i = 0; i < prioritaires; i++) {
    await db.prisma.seoKeyword.create({ data: { id: `${id}-k${i}`, siteId: id, seoSiteId: id, siteDomain: `${id}.com`, query: `mot ${i}`, status: "TRACKED", tags: JSON.stringify(["prioritaire"]) } });
  }
}
const reglage = (siteId: string) => db.prisma.seoRankDailySettings.findUnique({ where: { siteId } });

async function evaluer(args: unknown, contexte: ContexteOutil) {
  const a = analyserArguments(o.reglerReleveQuotidien, args);
  if (!a.ok) throw new Error(`analyse refusée : ${a.message}`);
  return { analyse: a, evaluation: await evaluerConfirmation(o.reglerReleveQuotidien, a.entrees, contexte) };
}
const entrees = (siteId: string, enabled: boolean | null, monthlyCapUsd: number | null) => ({ siteId, enabled, monthlyCapUsd });

describe("regler_releve_quotidien", () => {
  it("passe l'intégrité du registre ; groupe reglages-depenses ; écriture", () => {
    expect(verifierIntegrite(o.OUTILS_RELEVE_QUOTIDIEN)).toEqual([]);
    expect(o.reglerReleveQuotidien.groupe).toBe("reglages-depenses");
    expect(o.reglerReleveQuotidien.genre).toBe("ECRITURE");
  });

  it("activer : carte de confirmation avec le devis, rien d'écrit avant", async () => {
    await seed("sA", 3);
    const { evaluation } = await evaluer(entrees("sA", true, null), ctx("sA"));
    expect(evaluation.confirmer).toBe(true);
    expect(evaluation.coutEstimeUsd).toBeCloseTo(1.188, 4);
    expect(evaluation.resume).toContain("1,19 $");
    expect(evaluation.resume).toContain("3 mot(s)-clé(s) prioritaire(s)");
    expect(evaluation.resume).toContain("2,00 $");
    expect(evaluation.refus).toBeNull();
    expect(await reglage("sA")).toBeNull();
  });

  it("exécution confirmée : option activée au devis recalculé, coût réel 0", async () => {
    await seed("sA", 3);
    const { analyse, evaluation } = await evaluer(entrees("sA", true, null), ctx("sA"));
    const r = await lancerOutil(o.reglerReleveQuotidien, analyse.json, ctx("sA", { confirme: true, plafondConfirmeUsd: evaluation.coutEstimeUsd }));
    expect(r.ok).toBe(true);
    const ligne = await reglage("sA");
    expect(ligne?.enabled).toBe(true);
    expect(ligne?.acceptedQuoteUsd).toBeCloseTo(1.188, 4);
    if (r.ok) expect(r.coutReelUsd ?? 0).toBe(0);
  });

  it("appel direct sans confirmation : DEVIS_REQUIS, rien d'activé", async () => {
    await seed("sA", 3);
    const r = await lancerOutil(o.reglerReleveQuotidien, entrees("sA", true, null), ctx("sA"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("DEVIS_REQUIS");
    expect(await reglage("sA")).toBeNull();
  });

  it("devis périmé (mots-clés ajoutés depuis la carte) : PLAFOND, jamais d'activation au mauvais prix", async () => {
    await seed("sA", 3);
    const { analyse, evaluation } = await evaluer(entrees("sA", true, null), ctx("sA"));
    await db.prisma.seoKeyword.create({ data: { id: "sA-extra", siteId: "sA", seoSiteId: "sA", siteDomain: "sA.com", query: "autre", status: "TRACKED", tags: JSON.stringify(["prioritaire"]) } });
    const r = await lancerOutil(o.reglerReleveQuotidien, analyse.json, ctx("sA", { confirme: true, plafondConfirmeUsd: evaluation.coutEstimeUsd }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("PLAFOND");
      expect(r.message).toContain("rien n'a été activé");
    }
    expect(await reglage("sA")).toBeNull();
  });

  it("aucun mot-clé prioritaire : refus avant la carte", async () => {
    await seed("sA", 0);
    const { evaluation } = await evaluer(entrees("sA", true, null), ctx("sA"));
    expect(evaluation.confirmer).toBe(false);
    expect(evaluation.refus?.code).toBe("ENTREES_INVALIDES");
    expect(await reglage("sA")).toBeNull();
  });

  it("désactiver : pas de carte, coût 0, exécuté", async () => {
    await seed("sA", 3);
    const a = await evaluer(entrees("sA", true, null), ctx("sA"));
    await lancerOutil(o.reglerReleveQuotidien, a.analyse.json, ctx("sA", { confirme: true, plafondConfirmeUsd: a.evaluation.coutEstimeUsd }));
    const { analyse, evaluation } = await evaluer(entrees("sA", false, null), ctx("sA"));
    expect(evaluation.confirmer).toBe(false);
    expect(evaluation.coutEstimeUsd).toBe(0);
    expect((await lancerOutil(o.reglerReleveQuotidien, analyse.json, ctx("sA"))).ok).toBe(true);
    expect((await reglage("sA"))?.enabled).toBe(false);
  });

  it("option active : relever le plafond demande une carte, le baisser non", async () => {
    await seed("sA", 3);
    const a = await evaluer(entrees("sA", true, null), ctx("sA"));
    await lancerOutil(o.reglerReleveQuotidien, a.analyse.json, ctx("sA", { confirme: true, plafondConfirmeUsd: a.evaluation.coutEstimeUsd }));
    const releve = await evaluer(entrees("sA", null, 5), ctx("sA"));
    expect(releve.evaluation.confirmer).toBe(true);
    expect(releve.evaluation.coutEstimeUsd).toBeCloseTo(1.188, 4);
    expect((await reglage("sA"))?.monthlyCapUsd).toBe(2);
    const baisse = await evaluer(entrees("sA", null, 1), ctx("sA"));
    expect(baisse.evaluation.confirmer).toBe(false);
    expect((await lancerOutil(o.reglerReleveQuotidien, baisse.analyse.json, ctx("sA"))).ok).toBe(true);
    expect((await reglage("sA"))?.monthlyCapUsd).toBe(1);
  });

  it("entrées : rien à régler, plafond hors bornes, champ manquant ; site inconnu ; site archivé", async () => {
    await seed("sA", 3);
    expect((await evaluer(entrees("sA", null, null), ctx("sA"))).evaluation.refus?.code).toBe("ENTREES_INVALIDES");
    for (const args of [entrees("sA", null, 0.01), entrees("sA", null, 51), { siteId: "sA", enabled: true }]) {
      expect(analyserArguments(o.reglerReleveQuotidien, args).ok).toBe(false);
    }
    expect((await evaluer(entrees("inconnu", false, null), ctx(null))).evaluation.refus?.code).toBe("INTROUVABLE");
    await seed("sArch", 3, { archivedAt: new Date() });
    expect((await evaluer(entrees("sArch", true, null), ctx("sArch"))).evaluation.refus?.code).toBe("INDISPONIBLE");
    expect((await evaluer(entrees("sArch", false, null), ctx("sArch"))).evaluation.refus).toBeNull();
  });

  it("isolation : une conversation d'un autre site est refusée (NON_AUTORISE), rien n'est écrit", async () => {
    await seed("sA", 3);
    await seed("sB", 3);
    const r = await lancerOutil(o.reglerReleveQuotidien, entrees("sB", false, 1), ctx("sA"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("NON_AUTORISE");
    expect(await reglage("sB")).toBeNull();
  });
});
