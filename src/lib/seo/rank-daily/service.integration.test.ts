import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZodError } from "zod";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "@/lib/http";
import { TEST_NOW } from "@/lib/seo/rank-collect-testkit";

/**
 * Service du relevé quotidien optionnel contre une VRAIE base SQLite temporaire (migrations réelles). Aucun appel réseau.
 */

let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("./service");

const ENV_OK = { DATAFORSEO_LOGIN: "login-test", DATAFORSEO_PASSWORD: "mdp-test" };
const PRIO = JSON.stringify(["prioritaire"]);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-rankdaily-svc-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  svc = await import("./service");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  const p = db.prisma;
  await p.seoRankDailyTask.deleteMany();
  await p.seoRankDailySettings.deleteMany();
  await p.seoSiteAlertSettings.deleteMany();
  await p.seoRankCheck.deleteMany();
  await p.seoKeyword.deleteMany();
  await p.siteCompetitor.deleteMany();
  await p.site.deleteMany();
  await p.dataForSeoSpend.deleteMany();
});

async function addSite(id: string, extra: Record<string, unknown> = {}) {
  return db.prisma.site.create({ data: { id, name: id, domain: "exemple.com", scopeValue: "exemple.com", country: "ci", language: "fr", ...extra } });
}

async function addKeyword(id: string, siteId: string, query: string, extra: Record<string, unknown> = {}) {
  return db.prisma.seoKeyword.create({
    data: { id, siteId, seoSiteId: siteId, siteDomain: "exemple.com", query, status: "TRACKED", createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, Number(id.replace(/\D/g, "")) || 0)), ...extra },
  });
}

/** 3 mots-clés prioritaires relevables (dont un avec son propre lieu), 1 non étiqueté, 1 proposé étiqueté, 1 sans lieu connu. */
async function seed() {
  await addSite("siteA");
  await addKeyword("p1", "siteA", "audit seo", { tags: PRIO });
  await addKeyword("p2", "siteA", "agence web", { tags: PRIO });
  await addKeyword("p3", "siteA", "agence web abidjan", { tags: PRIO, locationCode: 2250, languageCode: "fr" });
  await addKeyword("n4", "siteA", "mot libre");
  await addKeyword("n5", "siteA", "mot proposé", { tags: PRIO, status: "PROPOSED" });
  await addSite("siteZz", { country: "zz" });
  await addKeyword("z1", "siteZz", "mot sans pays", { tags: PRIO });
}

const opts = (over: Record<string, unknown> = {}) => ({ now: TEST_NOW, env: ENV_OK, ...over });
const settingsRows = () => db.prisma.seoRankDailySettings.count();
const q3 = 1.188; // 3 mots-clés × 2 appareils × 30 jours × 0,0066 $

async function expect409(promise: Promise<unknown>, code: string) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(svc.DailyConfirmationError);
  const e = err as InstanceType<typeof svc.DailyConfirmationError>;
  expect(e).toBeInstanceOf(HttpError);
  expect(e.status).toBe(409);
  expect(e.code).toBe(code);
  return e;
}

describe("lecture", () => {
  it("valeurs par défaut sans ligne, aucune ligne créée ; site inconnu : 404", async () => {
    await seed();
    expect(await svc.getDailySettings("siteA")).toEqual({ siteId: "siteA", enabled: false, monthlyCapUsd: 2, acceptedQuoteUsd: null, acceptedAt: null });
    const status = await svc.getDailyStatus("siteA", opts());
    expect(status.state).toBe("off");
    expect(status.settings.enabled).toBe(false);
    await svc.getDailyQuote("siteA", opts());
    await svc.countPriorityKeywords("siteA");
    expect(await settingsRows()).toBe(0);
    await expect(svc.getDailySettings("inconnu")).rejects.toMatchObject({ status: 404 });
    await expect(svc.getDailyStatus("inconnu", opts())).rejects.toMatchObject({ status: 404 });
  });

  it("devis : seuls les mots-clés suivis, étiquetés et avec un lieu comptent ; lieux distincts", async () => {
    await seed();
    expect(await svc.countPriorityKeywords("siteA")).toEqual({ keywords: 3, locations: 2, priorityTag: "prioritaire" });
    expect(await svc.countPriorityKeywords("siteZz")).toMatchObject({ keywords: 0 });
    const quote = await svc.getDailyQuote("siteA", opts());
    expect(quote).toMatchObject({ keywords: 3, devices: 2, days: 30, tasksPerMonth: 180, unitUsd: 0.0066, maxMonthlyUsd: q3, optionCapUsd: 2, effectiveLimitUsd: q3, exceedsOptionCap: false, locations: 2 });
    expect(quote.lines[0]).toBe("3 mots-clés prioritaires × 2 appareils × 30 jours × 0,0066 $ = 1,19 $ au plus par mois.");
    expect(quote.globalCapUsd).toBeGreaterThan(0);
  });

  it("étiquette personnalisée (réglage des alertes) et reste du plafond global dans le devis", async () => {
    await seed();
    await db.prisma.seoSiteAlertSettings.create({ data: { siteId: "siteA", priorityTag: "VIP" } });
    await db.prisma.seoKeyword.update({ where: { id: "n4" }, data: { tags: JSON.stringify(["vip"]) } });
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd: 49.5, taskId: null } });
    const quote = await svc.getDailyQuote("siteA", opts({ monthlyCapUsd: 50 }));
    expect(quote).toMatchObject({ priorityTag: "vip", keywords: 1, globalRemainingUsd: 0.5, globalCapUsd: 50 });
  });
});

describe("activation et confirmation du devis", () => {
  it("activation sans confirmation : 409 avec le devis courant, rien n'est écrit", async () => {
    await seed();
    const e = await expect409(svc.updateDailySettings("siteA", { enabled: true }, opts()), "confirmation_required");
    expect(e.message).toContain("1,19 $");
    expect(e.quote.maxMonthlyUsd).toBe(q3);
    expect(await settingsRows()).toBe(0);
  });

  it("confirmation périmée : 409 avec le nouveau devis", async () => {
    await seed();
    const e = await expect409(svc.updateDailySettings("siteA", { enabled: true, confirmedQuoteUsd: 0.72 }, opts()), "quote_changed");
    expect(e.message).toContain("1,19 $");
    expect(e.message).toContain("0,72 $");
    expect(e.quote.maxMonthlyUsd).toBe(q3);
    expect(await settingsRows()).toBe(0);
  });

  it("aucun mot-clé prioritaire avec lieu : activation refusée (409)", async () => {
    await seed();
    const e = await expect409(svc.updateDailySettings("siteZz", { enabled: true, confirmedQuoteUsd: 0 }, opts()), "no_priority_keywords");
    expect(e.message).toContain("« prioritaire »");
    expect(await settingsRows()).toBe(0);
  });

  it("activation confirmée : devis et date enregistrés, état actif", async () => {
    await seed();
    const status = await svc.updateDailySettings("siteA", { enabled: true, confirmedQuoteUsd: 1.1885 }, opts());
    expect(status.settings).toMatchObject({ enabled: true, monthlyCapUsd: 2, acceptedQuoteUsd: q3, acceptedAt: TEST_NOW.toISOString() });
    expect(status.state).toBe("active");
    expect(status.message).toContain("Relevé quotidien actif");
    expect(status.optionRemainingUsd).toBe(2);
    expect(status.acceptedRemainingUsd).toBe(q3);
    expect(status.affordableCount).toBe(180);
    expect(await settingsRows()).toBe(1);
  });

  it("relever le plafond d'une option active exige la confirmation ; baisser est libre", async () => {
    await seed();
    await svc.updateDailySettings("siteA", { enabled: true, confirmedQuoteUsd: q3 }, opts());
    await expect409(svc.updateDailySettings("siteA", { monthlyCapUsd: 5 }, opts()), "confirmation_required");
    expect((await svc.getDailySettings("siteA")).monthlyCapUsd).toBe(2);
    const raised = await svc.updateDailySettings("siteA", { monthlyCapUsd: 5, confirmedQuoteUsd: q3 }, opts());
    expect(raised.settings.monthlyCapUsd).toBe(5);
    const lowered = await svc.updateDailySettings("siteA", { monthlyCapUsd: 0.5 }, opts());
    expect(lowered.settings).toMatchObject({ monthlyCapUsd: 0.5, enabled: true, acceptedQuoteUsd: q3 });
  });

  it("reconfirmer le devis d'une option active (mots-clés ajoutés) met à jour le devis accepté", async () => {
    await seed();
    await svc.updateDailySettings("siteA", { enabled: true, confirmedQuoteUsd: q3 }, opts());
    await addKeyword("p9", "siteA", "nouveau mot", { tags: PRIO });
    const before = await svc.getDailyStatus("siteA", opts());
    expect(before.quote).toMatchObject({ maxMonthlyUsd: 1.584, exceedsAcceptedQuote: true });
    const after = await svc.updateDailySettings("siteA", { confirmedQuoteUsd: 1.584 }, opts());
    expect(after.settings.acceptedQuoteUsd).toBe(1.584);
    expect(after.quote.exceedsAcceptedQuote).toBe(false);
  });

  it("désactiver est libre et efface la confirmation ; réactiver exige une nouvelle confirmation", async () => {
    await seed();
    await svc.updateDailySettings("siteA", { enabled: true, confirmedQuoteUsd: q3 }, opts());
    const off = await svc.updateDailySettings("siteA", { enabled: false }, opts());
    expect(off.settings).toMatchObject({ enabled: false, acceptedQuoteUsd: null, acceptedAt: null });
    expect(off.state).toBe("off");
    await expect409(svc.updateDailySettings("siteA", { enabled: true }, opts()), "confirmation_required");
  });

  it("plafond seul sur une option désactivée : libre, enregistré", async () => {
    await seed();
    const status = await svc.updateDailySettings("siteA", { monthlyCapUsd: 7.5 }, opts());
    expect(status.settings).toMatchObject({ enabled: false, monthlyCapUsd: 7.5 });
  });
});

describe("validation (zod strict)", () => {
  it("plafond hors bornes, champ inconnu, types faux : refusés, rien n'est écrit", async () => {
    await seed();
    for (const bad of [{ monthlyCapUsd: 0.05 }, { monthlyCapUsd: 50.5 }, { monthlyCapUsd: -1 }, { monthlyCapUsd: "2" }, { enabled: "oui" }, { enabled: true, acceptedQuoteUsd: 1 }, { siteId: "autre" }, { confirmedQuoteUsd: -1 }]) {
      await expect(svc.updateDailySettings("siteA", bad, opts())).rejects.toBeInstanceOf(ZodError);
    }
    const lo = await svc.updateDailySettings("siteA", { monthlyCapUsd: 0.1 }, opts());
    expect(lo.settings.monthlyCapUsd).toBe(0.1);
    const hi = await svc.updateDailySettings("siteA", { monthlyCapUsd: 50 }, opts());
    expect(hi.settings.monthlyCapUsd).toBe(50);
    await expect(svc.updateDailySettings("inconnu", { monthlyCapUsd: 3 }, opts())).rejects.toMatchObject({ status: 404 });
  });

  it("une mise à jour vide sur un site sans ligne ne crée rien", async () => {
    await seed();
    await svc.updateDailySettings("siteA", {}, opts());
    expect(await settingsRows()).toBe(0);
  });
});

describe("état et messages", () => {
  const activate = async () => {
    await seed();
    await db.prisma.seoRankDailySettings.create({ data: { siteId: "siteA", enabled: true, monthlyCapUsd: 2, acceptedQuoteUsd: q3, acceptedAt: new Date("2026-10-01T00:00:00Z") } });
  };
  const spendDaily = (costUsd: number, month = "2026-10") =>
    db.prisma.seoRankDailyTask.create({ data: { siteId: "siteA", keywordId: "p1", device: "desktop", locationCode: 2384, day: `${month}-05`, month, costUsd } });

  it("activé sans confirmation en base : « non confirmé »", async () => {
    await seed();
    await db.prisma.seoRankDailySettings.create({ data: { siteId: "siteA", enabled: true } });
    expect((await svc.getDailyStatus("siteA", opts())).state).toBe("not_confirmed");
  });

  it("sans mot-clé prioritaire et sans identifiants DataForSEO", async () => {
    await seed();
    await db.prisma.seoRankDailySettings.create({ data: { siteId: "siteZz", enabled: true, acceptedQuoteUsd: 0, acceptedAt: TEST_NOW } });
    expect((await svc.getDailyStatus("siteZz", opts())).state).toBe("no_priority_keywords");
    await db.prisma.seoRankDailySettings.create({ data: { siteId: "siteA", enabled: true, monthlyCapUsd: 2, acceptedQuoteUsd: q3, acceptedAt: new Date("2026-10-01T00:00:00Z") } });
    expect((await svc.getDailyStatus("siteA", opts({ env: {} }))).state).toBe("not_configured");
  });

  it("plafond de l'option atteint : message clair, reprise le 1er du mois prochain", async () => {
    await activate();
    await db.prisma.seoRankDailySettings.update({ where: { siteId: "siteA" }, data: { acceptedQuoteUsd: 10 } });
    await spendDaily(2);
    const status = await svc.getDailyStatus("siteA", opts());
    expect(status).toMatchObject({ state: "option_cap_reached", monthSpentUsd: 2, optionRemainingUsd: 0, affordableCount: 0 });
    expect(status.message).toBe("Plafond de l'option atteint ce mois-ci (2,00 $) : les relevés quotidiens reprennent le 1er du mois prochain.");
    // Le mois suivant, la dépense repart de zéro.
    expect((await svc.getDailyStatus("siteA", opts({ now: new Date("2026-11-01T00:30:00Z") }))).state).toBe("active");
  });

  it("devis confirmé atteint, puis plafond global atteint", async () => {
    await activate();
    await spendDaily(q3);
    expect((await svc.getDailyStatus("siteA", opts())).state).toBe("accepted_quote_reached");
    await db.prisma.seoRankDailyTask.deleteMany();
    await db.prisma.dataForSeoSpend.create({ data: { month: "2026-10", createdAt: TEST_NOW, service: "serp_task_post", costUsd: 50, taskId: null } });
    const status = await svc.getDailyStatus("siteA", opts({ monthlyCapUsd: 50 }));
    expect(status.state).toBe("global_cap_reached");
    expect(status.message).toContain("50,00 $");
  });

  it("relevés réservés aujourd'hui et dernier jour relevé", async () => {
    await activate();
    await db.prisma.seoRankDailyTask.create({ data: { siteId: "siteA", keywordId: "p1", device: "desktop", locationCode: 2384, day: "2026-10-21", month: "2026-10", costUsd: 0.006 } });
    await db.prisma.seoRankDailyTask.create({ data: { siteId: "siteA", keywordId: "p2", device: "desktop", locationCode: 2384, day: "2026-10-20", month: "2026-10", costUsd: 0.006 } });
    const status = await svc.getDailyStatus("siteA", opts());
    expect(status).toMatchObject({ reservedToday: 1, lastDay: "2026-10-21", monthSpentUsd: 0.012, state: "active" });
  });
});
