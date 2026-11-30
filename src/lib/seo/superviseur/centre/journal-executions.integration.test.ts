import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/** Journal des exécutions du centre contre une VRAIE base SQLite temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const NOW = new Date("2026-11-30T12:00:00.000Z");
const ilYa = (min: number) => new Date(NOW.getTime() - min * 60_000);

let dir: string;
let db: typeof import("@/lib/db");
let j: typeof import("./journal-executions");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-journal-"));
  const url = toUrl(join(dir, "journal.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  j = await import("./journal-executions");
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  await db.prisma.seoCentreExecution.deleteMany();
  await db.prisma.site.deleteMany();
});

const mkSite = (domain: string) => db.prisma.site.create({ data: { name: domain, domain, scopeValue: domain } });
const ligne = (id: string) => db.prisma.seoCentreExecution.findUniqueOrThrow({ where: { id } });

describe("cycle de vie d'une ligne", () => {
  it("enregistre, complète, clôt (idempotent) et retire", async () => {
    const s = await mkSite("a.test");
    const e = await j.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", startedAt: ilYa(10) });
    expect(e).toMatchObject({ status: "EN_COURS", attempt: 1, refId: null, finishedAt: null });

    const maj = await j.majExecution(e.id, { status: "EN_FILE", refId: "run-1", message: "  En attente  " });
    expect(maj).toMatchObject({ status: "EN_FILE", refId: "run-1", message: "En attente" });

    const clos = await j.cloreExecution(e.id, { status: "OK", message: "Terminé", costUsd: 0.1, finishedAt: ilYa(5) });
    expect(clos).toMatchObject({ status: "OK", costUsd: 0.1 });
    // Idempotent : une 2e clôture, ou une mise à jour tardive, ne change rien.
    expect(await j.cloreExecution(e.id, { status: "ECHEC", message: "tardif" })).toBeNull();
    expect(await j.majExecution(e.id, { status: "EN_COURS" })).toBeNull();
    expect(await ligne(e.id)).toMatchObject({ status: "OK", message: "Terminé" });

    await j.retirerExecution(e.id);
    expect(await db.prisma.seoCentreExecution.count()).toBe(0);
    await j.retirerExecution(e.id); // sans effet
  });

  it("borne le message à 300 caractères", async () => {
    const s = await mkSite("a.test");
    const e = await j.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "AUTO", message: "x".repeat(500) });
    expect(e.message).toHaveLength(j.MESSAGE_EXECUTION_MAX);
    expect(e.message?.endsWith("…")).toBe(true);
  });

  it("prochaineTentative : une relance reprend le dernier attempt + 1, sinon 1", async () => {
    const s = await mkSite("a.test");
    expect(await j.prochaineTentative(s.id, "AUDIT_TECHNIQUE", "RELANCE")).toBe(1);
    const e = await j.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "AUTO", attempt: 2, startedAt: ilYa(30) });
    await j.cloreExecution(e.id, { status: "ECHEC", message: "Échec" });
    expect(await j.prochaineTentative(s.id, "AUDIT_TECHNIQUE", "RELANCE")).toBe(3);
    expect(await j.prochaineTentative(s.id, "AUDIT_TECHNIQUE", "MANUEL")).toBe(1);
    expect(await j.prochaineTentative(s.id, "AGENT_SEO", "RELANCE")).toBe(1);
    expect((await j.derniereExecution(s.id, "AUDIT_TECHNIQUE"))?.id).toBe(e.id);
  });
});

describe("synchroniserExecutions", () => {
  it("clôt d'après un audit réel terminé ou en échec, et suit le passage EN_FILE -> EN_COURS", async () => {
    const s = await mkSite("a.test");
    const mkAudit = (status: "SUCCESS" | "FAILED" | "RUNNING", extra: object = {}) => db.prisma.siteAudit.create({ data: { siteId: s.id, status, trigger: "MANUAL", ...extra } });
    const ok = await mkAudit("SUCCESS", { healthScore: 90, errorCount: 1, finishedAt: ilYa(2) });
    const ko = await mkAudit("FAILED", { error: "Site injoignable", finishedAt: ilYa(2) });
    const run = await mkAudit("RUNNING");
    const lancer = (refId: string, status: "EN_FILE" | "EN_COURS" = "EN_COURS") =>
      j.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", status, refId, startedAt: ilYa(20) });
    const eOk = await lancer(ok.id);
    const eKo = await lancer(ko.id);
    const eRun = await lancer(run.id, "EN_FILE");

    const r = await j.synchroniserExecutions({ now: NOW });
    expect(r).toEqual({ examinees: 3, misesAJour: 3 });
    expect(await ligne(eOk.id)).toMatchObject({ status: "OK", message: "score de santé 90, 1 erreur" });
    expect((await ligne(eOk.id)).finishedAt).toEqual(ilYa(2));
    expect(await ligne(eKo.id)).toMatchObject({ status: "ECHEC", message: "Site injoignable" });
    expect(await ligne(eRun.id)).toMatchObject({ status: "EN_COURS", finishedAt: null });

    // Rejouer ne change plus rien.
    expect(await j.synchroniserExecutions({ now: NOW })).toEqual({ examinees: 1, misesAJour: 0 });
  });

  it("abandonne une ligne sans refId périmée, garde une ligne récente", async () => {
    const s = await mkSite("a.test");
    const vieille = await j.enregistrerExecution({ siteId: s.id, actionId: "VITESSE_PAGESPEED", trigger: "AUTO", startedAt: ilYa(4 * 60) });
    const recente = await j.enregistrerExecution({ siteId: s.id, actionId: "BACKLINKS_RELEVE", trigger: "AUTO", startedAt: ilYa(20) });
    const r = await j.synchroniserExecutions({ now: NOW });
    expect(r).toEqual({ examinees: 2, misesAJour: 1 });
    expect(await ligne(vieille.id)).toMatchObject({ status: "ECHEC" });
    expect((await ligne(vieille.id)).message).toContain("interrompue");
    expect(await ligne(recente.id)).toMatchObject({ status: "EN_COURS" });
  });

  it("run introuvable : délai de grâce de 10 min, puis échec lisible", async () => {
    const s = await mkSite("a.test");
    const frais = await j.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", refId: "fantome-1", startedAt: ilYa(3) });
    const ancien = await j.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", refId: "fantome-2", startedAt: ilYa(15) });
    await j.synchroniserExecutions({ now: NOW });
    expect((await ligne(frais.id)).status).toBe("EN_COURS");
    const a = await ligne(ancien.id);
    expect(a.status).toBe("ECHEC");
    expect(a.message).toContain("introuvable");
    expect(a.finishedAt).toEqual(NOW);
  });

  it("lecture des runs en échec : aucune ligne n'est close (ni « introuvable », ni abandon)", async () => {
    const s = await mkSite("a.test");
    const ancien = await j.enregistrerExecution({ siteId: s.id, actionId: "AUDIT_TECHNIQUE", trigger: "MANUEL", refId: "fantome", startedAt: ilYa(60) });
    const espion = vi.spyOn(db.prisma.siteAudit, "findMany").mockRejectedValue(new Error("base indisponible"));
    const erreurs = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await j.synchroniserExecutions({ now: NOW })).toEqual({ examinees: 1, misesAJour: 0 });
    } finally {
      espion.mockRestore();
      erreurs.mockRestore();
    }
    expect(await ligne(ancien.id)).toMatchObject({ status: "EN_COURS", finishedAt: null });
    // La lecture redevenue possible : le run est bien introuvable, la ligne est close.
    await j.synchroniserExecutions({ now: NOW });
    expect((await ligne(ancien.id)).status).toBe("ECHEC");
  });

  it("filtre par siteIds et respecte la limite", async () => {
    const a = await mkSite("a.test");
    const b = await mkSite("b.test");
    const ea = await j.enregistrerExecution({ siteId: a.id, actionId: "VITESSE_PAGESPEED", trigger: "AUTO", startedAt: ilYa(5 * 60) });
    const eb = await j.enregistrerExecution({ siteId: b.id, actionId: "VITESSE_PAGESPEED", trigger: "AUTO", startedAt: ilYa(5 * 60) });
    const r = await j.synchroniserExecutions({ now: NOW, siteIds: [a.id] });
    expect(r).toEqual({ examinees: 1, misesAJour: 1 });
    expect((await ligne(ea.id)).status).toBe("ECHEC");
    expect((await ligne(eb.id)).status).toBe("EN_COURS");
    expect(await j.synchroniserExecutions({ now: NOW, limite: 0 })).toEqual({ examinees: 0, misesAJour: 0 });
  });
});
