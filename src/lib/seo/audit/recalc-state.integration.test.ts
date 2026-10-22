import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedSite, type TestDb } from "./checks-logic-dbkit";

/** Lecture de l'état « recalcul en cours » contre une VRAIE base SQLite temporaire. */

let t: TestDb;
let readRecalculating: typeof import("./recalc-state").readRecalculating;

beforeAll(async () => {
  t = await openTestDb("mc-recalc-state-");
  readRecalculating = (await import("./recalc-state")).readRecalculating;
}, 60_000);

afterAll(async () => {
  await t?.close();
});

beforeEach(async () => {
  await resetAuditTables(t);
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const done = (days: number, over: Record<string, unknown> = {}) => ({ status: "SUCCESS", startedAt: ago(days), finishedAt: ago(days), ...over });

describe("readRecalculating", () => {
  it("site inconnu : 404", async () => {
    await expect(readRecalculating("inconnu")).rejects.toMatchObject({ status: 404 });
  });

  it("aucun audit lisible : faux", async () => {
    const site = await seedSite(t);
    expect(await readRecalculating(site.id)).toBe(false);
    await seedAudit(t, site.id, { status: "RUNNING" });
    await seedAudit(t, site.id, done(1, { detailsPurgedAt: new Date() }));
    expect(await readRecalculating(site.id)).toBe(false);
  });

  it("dernier audit lisible : vrai avec une demande posée, faux sans", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, done(5, { reevaluateRequestedAt: new Date() }));
    const recent = await seedAudit(t, site.id, done(1));
    expect(await readRecalculating(site.id)).toBe(false);
    await t.db.prisma.siteAudit.update({ where: { id: recent.id }, data: { reevaluateRequestedAt: new Date() } });
    expect(await readRecalculating(site.id)).toBe(true);
  });

  it("ignore un audit plus récent mais purgé ou non terminé", async () => {
    const site = await seedSite(t);
    await seedAudit(t, site.id, done(5, { reevaluateRequestedAt: new Date() }));
    await seedAudit(t, site.id, done(1, { detailsPurgedAt: new Date() }));
    await seedAudit(t, site.id, { status: "RUNNING" });
    expect(await readRecalculating(site.id)).toBe(true);
  });

  it("audit explicite : sa propre demande, pas celle du dernier", async () => {
    const site = await seedSite(t);
    const old = await seedAudit(t, site.id, done(5, { reevaluateRequestedAt: new Date() }));
    const recent = await seedAudit(t, site.id, done(1));
    expect(await readRecalculating(site.id, old.id)).toBe(true);
    expect(await readRecalculating(site.id, recent.id)).toBe(false);
  });

  it("audit inconnu ou d'un autre site : 404 ; non terminé ou purgé : 409", async () => {
    const site = await seedSite(t);
    const other = await seedSite(t);
    const foreign = await seedAudit(t, other.id, done(1));
    const running = await seedAudit(t, site.id, { status: "RUNNING" });
    const purged = await seedAudit(t, site.id, done(2, { detailsPurgedAt: new Date() }));
    await expect(readRecalculating(site.id, "inconnu")).rejects.toMatchObject({ status: 404 });
    await expect(readRecalculating(site.id, foreign.id)).rejects.toMatchObject({ status: 404 });
    await expect(readRecalculating(site.id, running.id)).rejects.toMatchObject({ status: 409 });
    await expect(readRecalculating(site.id, purged.id)).rejects.toMatchObject({ status: 409 });
  });
});
