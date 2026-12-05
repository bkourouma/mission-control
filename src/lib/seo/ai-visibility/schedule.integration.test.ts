import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/http";
import type { VisibilityDeps } from "./service";

/** Planification des relevés contre une VRAIE base SQLite temporaire. Le modèle n'est jamais appelé : `start`/`quote` ou `search` sont simulés. */

let dir: string;
let db: typeof import("@/lib/db");
let sch: typeof import("./schedule");
let svc: typeof import("./service");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-aivis-sched-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir, "test.db"), "");
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  sch = await import("./schedule");
  svc = await import("./service");
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoAiVisibilityResult.deleteMany();
  await db.prisma.seoAiVisibilityRun.deleteMany();
  await db.prisma.seoAiVisibilitySchedule.deleteMany();
  await db.prisma.seoAiPrompt.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (n = "a", data: Record<string, unknown> = {}) => db.prisma.site.create({ data: { name: `Zorbix${n}`, domain: `site-${n}.test`, scopeValue: `site-${n}.test`, ...data } });
const fail = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, code: (e as { code?: string }).code, message: e.message };
    throw e;
  }
  throw new Error("devait échouer");
};
const NOW = new Date("2026-12-07T06:10:00Z"); // lundi
const PAST = new Date("2026-12-07T06:00:00Z");
const mkPlan = (siteId: string, data: Record<string, unknown> = {}) =>
  db.prisma.seoAiVisibilitySchedule.create({ data: { siteId, frequency: "weekly", day: 1, maxCostUsd: 5, nextRunAt: PAST, ...data } });
const plan = (siteId: string) => db.prisma.seoAiVisibilitySchedule.findUniqueOrThrow({ where: { siteId } });
const cheapQuote = (usd: number) => vi.fn(async () => ({ quote: { totalUsd: usd } }));

describe("getSchedule / updateSchedule", () => {
  it("sans planification : valeurs par défaut, aucune ligne créée", async () => {
    const s = await mkSite();
    expect(await sch.getSchedule(s.id)).toMatchObject({ exists: false, frequency: "none", day: 1, maxCostUsd: null, nextRunAt: null, lastError: null });
    expect(await db.prisma.seoAiVisibilitySchedule.count()).toBe(0);
  });

  it("enregistrement valide : prochain passage calculé, relu, mis à jour sans doublon", async () => {
    const s = await mkSite();
    const dto = await sch.updateSchedule(s.id, { frequency: "weekly", day: 3, maxCostUsd: 2.5 }, { now: new Date("2026-12-05T10:00:00Z") });
    expect(dto).toMatchObject({ exists: true, frequency: "weekly", day: 3, maxCostUsd: 2.5, nextRunAt: "2026-12-09T06:00:00.000Z" });
    expect((await sch.getSchedule(s.id)).nextRunAt).toBe("2026-12-09T06:00:00.000Z");
    const off = await sch.updateSchedule(s.id, { frequency: "none" });
    expect(off).toMatchObject({ frequency: "none", nextRunAt: null, maxCostUsd: null });
    expect(await db.prisma.seoAiVisibilitySchedule.count()).toBe(1);
  });

  it("refuse une fréquence active sans coût maximal (400) et ne crée rien", async () => {
    const s = await mkSite();
    expect(await fail(sch.updateSchedule(s.id, { frequency: "monthly", day: 5, maxCostUsd: null }))).toMatchObject({ status: 400 });
    expect(await fail(sch.updateSchedule(s.id, { frequency: "monthly", day: 5, maxCostUsd: 0 }))).toMatchObject({ status: 400 });
    expect(await db.prisma.seoAiVisibilitySchedule.count()).toBe(0);
  });

  it("refuse un jour hors bornes (400)", async () => {
    const s = await mkSite();
    expect((await fail(sch.updateSchedule(s.id, { frequency: "weekly", day: 8, maxCostUsd: 1 }))).status).toBe(400);
    expect((await fail(sch.updateSchedule(s.id, { frequency: "monthly", day: 29, maxCostUsd: 1 }))).status).toBe(400);
  });

  it("site archivé : 409 site_archived ; site inconnu : 404", async () => {
    const s = await mkSite("b", { archivedAt: new Date() });
    expect(await fail(sch.updateSchedule(s.id, { frequency: "none" }))).toMatchObject({ status: 409, code: "site_archived" });
    expect((await fail(sch.updateSchedule("nope", { frequency: "none" }))).status).toBe(404);
    expect((await fail(sch.getSchedule("nope"))).status).toBe(404);
  });
});

describe("runDueVisibilitySchedules", () => {
  it("n'agit pas sans coût maximal, ni si la fréquence est « aucune », ni si ce n'est pas dû, ni sur un site archivé", async () => {
    const start = vi.fn(async () => ({ id: "r" }));
    const quote = cheapQuote(1);
    const a = await mkSite("a");
    const b = await mkSite("b");
    const c = await mkSite("c");
    const d = await mkSite("d", { archivedAt: new Date() });
    await mkPlan(a.id, { maxCostUsd: null });
    await mkPlan(b.id, { frequency: "none" });
    await mkPlan(c.id, { nextRunAt: new Date("2026-12-08T06:00:00Z") });
    await mkPlan(d.id);
    const r = await sch.runDueVisibilitySchedules(NOW, { start, quote });
    expect(r).toEqual({ checked: 0, started: 0, skipped: 0, failed: 0 });
    expect(start).not.toHaveBeenCalled();
    expect(quote).not.toHaveBeenCalled();
    expect((await plan(a.id)).nextRunAt?.toISOString()).toBe(PAST.toISOString());
  });

  it("succès : lance avec le devis vu, note le relevé, efface l'erreur, avance le prochain passage", async () => {
    const s = await mkSite();
    await mkPlan(s.id, { lastError: "ancienne erreur" });
    const start = vi.fn(async () => ({ id: "run-1" }));
    const r = await sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1.2) });
    expect(r).toEqual({ checked: 1, started: 1, skipped: 0, failed: 0 });
    expect(start).toHaveBeenCalledWith(s.id, { maxCostUsd: 1.2 });
    const p = await plan(s.id);
    expect(p).toMatchObject({ lastRunId: "run-1", lastError: null });
    expect(p.lastRunAt?.toISOString()).toBe(NOW.toISOString());
    expect(p.nextRunAt?.toISOString()).toBe("2026-12-14T06:00:00.000Z");
    // Un second passage immédiat n'a plus rien à faire.
    expect(await sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1.2) })).toMatchObject({ checked: 0, started: 0 });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("devis supérieur au coût maximal : pas de lancement, message dédié, prochain passage avancé, lastRunAt inchangé", async () => {
    const s = await mkSite();
    await mkPlan(s.id, { maxCostUsd: 2, lastRunAt: new Date("2026-11-30T06:00:00Z") });
    const start = vi.fn(async () => ({ id: "x" }));
    const r = await sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(3.456) });
    expect(r).toMatchObject({ started: 0, failed: 1 });
    expect(start).not.toHaveBeenCalled();
    const p = await plan(s.id);
    expect(p.lastError).toBe("Le devis de ce relevé (3,46 $) dépasse le coût maximal fixé (2,00 $) : relevé non lancé.");
    expect(p.lastRunAt?.toISOString()).toBe("2026-11-30T06:00:00.000Z");
    expect(p.nextRunAt?.toISOString()).toBe("2026-12-14T06:00:00.000Z");
  });

  it("refus de startRun : son message dans lastError ; erreur inattendue : message générique sans détail", async () => {
    const a = await mkSite("a");
    const b = await mkSite("b");
    await mkPlan(a.id);
    await mkPlan(b.id);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const start = vi.fn(async (siteId: string) => {
      if (siteId === a.id) throw new svc.VisibilityHttpError(402, "Le plafond mensuel d'IA est atteint.", "cap_reached");
      throw new Error("secret sk-or-123 base de données");
    });
    const r = await sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1) });
    err.mockRestore();
    expect(r).toMatchObject({ checked: 2, started: 0, failed: 2 });
    expect((await plan(a.id)).lastError).toBe("Le plafond mensuel d'IA est atteint.");
    const generic = (await plan(b.id)).lastError ?? "";
    expect(generic).not.toMatch(/secret|sk-or/);
    expect(generic.length).toBeGreaterThan(10);
    expect((await plan(b.id)).nextRunAt?.toISOString()).toBe("2026-12-14T06:00:00.000Z");
  });

  it("double passage concurrent : un seul lancement", async () => {
    const s = await mkSite();
    await mkPlan(s.id);
    const start = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { id: "run-c" };
    });
    const [x, y] = await Promise.all([sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1) }), sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1) })]);
    expect(start).toHaveBeenCalledTimes(1);
    expect(x.started + y.started).toBe(1);
    expect(x.skipped + y.skipped).toBe(1);
  });

  it("coût maximal baissé entre la lecture et la réservation : le relevé ne part pas", async () => {
    const s = await mkSite();
    await mkPlan(s.id, { maxCostUsd: 5 });
    const original = db.prisma.seoAiVisibilitySchedule.findMany.bind(db.prisma.seoAiVisibilitySchedule);
    const spy = vi.spyOn(db.prisma.seoAiVisibilitySchedule, "findMany").mockImplementationOnce(((args: Parameters<typeof original>[0]) =>
      original(args).then(async (rows) => {
        // L'utilisateur baisse le plafond APRÈS la lecture des planifications dues.
        await db.prisma.seoAiVisibilitySchedule.update({ where: { siteId: s.id }, data: { maxCostUsd: 0.5 } });
        return rows;
      })) as never);
    const start = vi.fn(async () => ({ id: "run-late" }));
    const r = await sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1) });
    spy.mockRestore();
    expect(start).not.toHaveBeenCalled();
    expect(r).toMatchObject({ checked: 1, started: 0, skipped: 1 });
    expect((await plan(s.id)).nextRunAt?.toISOString()).toBe(PAST.toISOString()); // rien n'a été réservé : le prochain passage reprendra
  });

  it("borne le nombre de planifications par passage", async () => {
    for (let i = 0; i < 22; i++) {
      const s = await mkSite(`n${i}`);
      await mkPlan(s.id);
    }
    const start = vi.fn(async () => ({ id: "r" }));
    const r = await sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1) });
    expect(r.checked).toBe(20);
    expect(start).toHaveBeenCalledTimes(20);
    expect((await sch.runDueVisibilitySchedules(NOW, { start, quote: cheapQuote(1) })).started).toBe(2);
  });

  it("intégration réelle : vrai startRun et getQuote avec modèle simulé (aucun appel réseau)", async () => {
    const s = await mkSite();
    await db.prisma.seoAiPrompt.create({ data: { siteId: s.id, text: "Quel est le meilleur outil ?" } });
    await mkPlan(s.id, { maxCostUsd: 5 });
    const search = vi.fn(async () => ({ text: "Réponse générique sans marque.", citations: [], costUsd: 0.01 }));
    const deps: VisibilityDeps = { search, getAiState: () => ({ configured: true, model: "t", message: null }), remainingUsd: async () => 100, models: () => ["perplexity/sonar"] };
    const r = await sch.runDueVisibilitySchedules(NOW, { start: (id, o) => svc.startRun(id, o, deps), quote: (id) => svc.getQuote(id, deps) });
    expect(r).toMatchObject({ started: 1, failed: 0 });
    const p = await plan(s.id);
    expect(p.lastError).toBeNull();
    expect(p.lastRunId).toBeTruthy();
    await svc.waitForRun(p.lastRunId!);
    expect(await db.prisma.seoAiVisibilityRun.count({ where: { id: p.lastRunId! } })).toBe(1);
    expect(search).toHaveBeenCalled();
  });

  it("intégration réelle : sans invite, startRun refuse et son message est conservé", async () => {
    const s = await mkSite();
    await mkPlan(s.id);
    const deps: VisibilityDeps = { search: vi.fn(), getAiState: () => ({ configured: true, model: "t", message: null }), remainingUsd: async () => 100, models: () => ["perplexity/sonar"] };
    const r = await sch.runDueVisibilitySchedules(NOW, { start: (id, o) => svc.startRun(id, o, deps), quote: (id) => svc.getQuote(id, deps) });
    expect(r).toMatchObject({ started: 0, failed: 1 });
    expect((await plan(s.id)).lastError).toBeTruthy();
    expect(deps.search).not.toHaveBeenCalled();
  });
});
