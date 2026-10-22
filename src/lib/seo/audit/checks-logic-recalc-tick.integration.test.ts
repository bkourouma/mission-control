import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedSite, type TestDb } from "./checks-logic-dbkit";

/** runReevaluationTick contre une VRAIE base SQLite temporaire (le moteur checks-run est simulé). */
const reevaluateAudit = vi.hoisted(() => vi.fn<(auditId: string) => Promise<void>>(async () => undefined));
vi.mock("./checks-run", () => ({ reevaluateAudit, finalizeAudit: vi.fn() }));

let t: TestDb;
let tick: typeof import("./checks-logic-recalc-tick");

beforeAll(async () => {
  t = await openTestDb("mc-recalc-tick-");
  tick = await import("./checks-logic-recalc-tick");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
  reevaluateAudit.mockReset().mockResolvedValue(undefined);
  tick.resetReevaluationFailures();
});
afterEach(() => vi.restoreAllMocks());

const at = (ms: number) => new Date(Date.UTC(2026, 9, 21, 12, 0, 0) + ms);
const requestedAt = async (id: string) => (await t.db.prisma.siteAudit.findUniqueOrThrow({ where: { id }, select: { reevaluateRequestedAt: true } })).reevaluateRequestedAt;
const request = (id: string, when: Date) => t.db.prisma.siteAudit.update({ where: { id }, data: { reevaluateRequestedAt: when } });

describe("runReevaluationTick", () => {
  it("sans demande : 0 et le moteur n'est pas appelé", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, { status: "SUCCESS" });
    expect(await tick.runReevaluationTick()).toBe(0);
    expect(reevaluateAudit).not.toHaveBeenCalled();
  });

  it("réévalue l'audit demandé puis remet la colonne à nul", async () => {
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(0) });
    expect(await tick.runReevaluationTick()).toBe(1);
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
    expect(reevaluateAudit).toHaveBeenCalledWith(a.id);
    expect(await requestedAt(a.id)).toBeNull();
    expect(await tick.runReevaluationTick()).toBe(0);
    expect(reevaluateAudit).toHaveBeenCalledTimes(1);
  });

  it("une demande arrivée PENDANT le calcul est conservée puis retraitée au tick suivant", async () => {
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(0) });
    reevaluateAudit.mockImplementationOnce(async (id) => {
      await request(id, at(5_000)); // nouvelle demande pendant le calcul
    });
    expect(await tick.runReevaluationTick()).toBe(1);
    expect((await requestedAt(a.id))?.getTime()).toBe(at(5_000).getTime());
    expect(await tick.runReevaluationTick()).toBe(1);
    expect(reevaluateAudit).toHaveBeenCalledTimes(2);
    expect(await requestedAt(a.id)).toBeNull();
  });

  it("audit purgé : demande effacée sans calcul, une ligne de journal sans fuite", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS", detailsPurgedAt: new Date(), reevaluateRequestedAt: at(0) });
    expect(await tick.runReevaluationTick()).toBe(0);
    expect(reevaluateAudit).not.toHaveBeenCalled();
    expect(await requestedAt(a.id)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.join(" "))).toContain(a.id);
  });

  it.each(["RUNNING", "FAILED", "CANCELED"])("audit %s : demande effacée sans calcul, avec une ligne de journal", async (status) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status, reevaluateRequestedAt: at(0) });
    expect(await tick.runReevaluationTick()).toBe(0);
    expect(reevaluateAudit).not.toHaveBeenCalled();
    expect(await requestedAt(a.id)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("erreur transitoire : la demande est conservée, reprise au tick suivant, abandonnée au 3e échec consécutif avec une ligne claire", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const site = await seedSite(t);
    const bad = await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(0) });
    const good = await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(1_000) });
    const secret = new Error("SQLITE_BUSY: database is locked /secret/base.db at pile (fichier.ts:1)");
    secret.name = "PrismaClientKnownRequestError";
    reevaluateAudit.mockImplementation(async (id) => {
      if (id === bad.id) throw secret;
    });
    // 1er échec : demande conservée ; l'audit suivant est traité et sa demande effacée.
    expect(await tick.runReevaluationTick()).toBe(2);
    expect(reevaluateAudit.mock.calls.map((c) => c[0])).toEqual([bad.id, good.id]);
    expect(await requestedAt(bad.id)).not.toBeNull();
    expect(await requestedAt(good.id)).toBeNull();
    // 2e échec : toujours conservée.
    expect(await tick.runReevaluationTick()).toBe(1);
    expect(await requestedAt(bad.id)).not.toBeNull();
    // 3e échec consécutif : abandonnée.
    expect(await tick.runReevaluationTick()).toBe(1);
    expect(await requestedAt(bad.id)).toBeNull();
    expect(reevaluateAudit.mock.calls.filter((c) => c[0] === bad.id)).toHaveLength(3);
    const lines = err.mock.calls.map((c) => String(c.join(" ")));
    const abandon = lines.filter((l) => l.includes("abandonnée après 3 échecs"));
    expect(abandon).toHaveLength(1);
    expect(abandon[0]).toContain(bad.id);
    for (const l of lines) expect(l).not.toMatch(/SQLITE|secret|base\.db|pile/);
    expect(lines.filter((l) => l.includes("PrismaClientKnownRequestError"))).toHaveLength(3);
    // Plus rien à traiter.
    expect(await tick.runReevaluationTick()).toBe(0);
    expect(reevaluateAudit).toHaveBeenCalledTimes(3 + 1);
  });

  it("un succès remet le compteur d'échecs à zéro", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(0) });
    reevaluateAudit.mockRejectedValueOnce(new Error("occupé")).mockRejectedValueOnce(new Error("occupé")).mockResolvedValueOnce(undefined);
    await tick.runReevaluationTick();
    await tick.runReevaluationTick();
    expect(await requestedAt(a.id)).not.toBeNull();
    await tick.runReevaluationTick(); // succès : demande effacée, compteur remis à zéro
    expect(await requestedAt(a.id)).toBeNull();
    await request(a.id, at(5_000));
    reevaluateAudit.mockRejectedValue(new Error("occupé"));
    await tick.runReevaluationTick();
    await tick.runReevaluationTick();
    expect(await requestedAt(a.id)).not.toBeNull(); // 2 échecs seulement depuis le succès
  });

  it("erreur permanente (détail purgé ou audit introuvable) : demande effacée tout de suite", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const site = await seedSite(t);
    const a = await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(0) });
    reevaluateAudit.mockRejectedValueOnce(new Error("Le détail de cet audit n'est plus conservé : il ne peut pas être réévalué."));
    expect(await tick.runReevaluationTick()).toBe(1);
    expect(await requestedAt(a.id)).toBeNull();
  });

  it("n'écrit jamais le texte brut d'une erreur qui n'est pas une Error", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const site = await seedSite(t);
    await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(0) });
    reevaluateAudit.mockRejectedValueOnce("texte brut /etc/passwd");
    await expect(tick.runReevaluationTick()).resolves.toBe(1);
    expect(String(err.mock.calls[0]?.join(" "))).not.toContain("passwd");
  });

  it("plusieurs audits : séquentiels, la plus ancienne demande d'abord", async () => {
    const site = await seedSite(t);
    const site2 = await seedSite(t);
    const newer = await seedAudit(t, site.id, { status: "SUCCESS", reevaluateRequestedAt: at(9_000) });
    const older = await seedAudit(t, site2.id, { status: "SUCCESS", reevaluateRequestedAt: at(1_000) });
    const middle = await seedAudit(t, site2.id, { status: "SUCCESS", reevaluateRequestedAt: at(4_000) });
    await seedAudit(t, site.id, { status: "SUCCESS" }); // sans demande : ignoré
    let running = 0;
    let maxRunning = 0;
    reevaluateAudit.mockImplementation(async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
    });
    expect(await tick.runReevaluationTick()).toBe(3);
    expect(reevaluateAudit.mock.calls.map((c) => c[0])).toEqual([older.id, middle.id, newer.id]);
    expect(maxRunning).toBe(1);
    for (const a of [newer, older, middle]) expect(await requestedAt(a.id)).toBeNull();
  });

  it("ne lève jamais, même si la base est inaccessible", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const spy = vi.spyOn(t.db.prisma.siteAudit, "findMany").mockRejectedValueOnce(new Error("C:\\secret"));
    await expect(tick.runReevaluationTick()).resolves.toBe(0);
    spy.mockRestore();
    expect(String(err.mock.calls[0]?.join(" "))).not.toContain("secret");
  });
});
