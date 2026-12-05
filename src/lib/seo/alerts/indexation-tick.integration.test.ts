import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, resetAuditTables, seedSite, type TestDb } from "../audit/checks-logic-dbkit";

/**
 * Alerte « Page importante non indexée » contre une base SQLite temporaire. Aucun appel réseau : le tick lit les inspections
 * déjà enregistrées et n'en déclenche aucune.
 */

let t: TestDb;
let tick: typeof import("./indexation-tick");
let siteId: string;
const NOW = new Date("2026-12-05T14:00:00.000Z");

const SNAPSHOT = {
  url: "https://exemple.com/",
  observedAt: "2026-12-05T12:32:38.000Z",
  version: "GOOGLE_INDEXED_SNAPSHOT",
  verdict: "NEUTRAL",
  coverageState: "Explorée, actuellement non indexée",
  robotsTxtState: "ALLOWED",
  indexingState: "INDEXING_ALLOWED",
  lastCrawlTime: "2026-10-16T10:39:15Z",
  pageFetchState: "SUCCESSFUL",
  googleCanonical: "https://exemple.com/",
  userCanonical: "https://exemple.com/",
};

beforeAll(async () => {
  t = await openTestDb("mc-indexation-");
  tick = await import("./indexation-tick");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const prisma = () => t.db.prisma;

beforeEach(async () => {
  await prisma().seoAlert.deleteMany();
  await prisma().seoSiteAlertSettings.deleteMany();
  await prisma().seoCollectionJob.deleteMany();
  await prisma().seoKeyword.deleteMany();
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
});

async function inspect(data: Record<string, unknown>, finishedAt = new Date("2026-12-05T12:32:40.000Z")) {
  await prisma().seoCollectionJob.create({
    data: { siteId, kind: "URL_INSPECTION", status: "DONE", stage: "MEASURED", payload: JSON.stringify({ url: data.url }), result: JSON.stringify(data), finishedAt },
  });
}

describe("seoIndexationAlertsTick", () => {
  it("crée une alerte critique une seule fois, sans la répéter aux passages suivants", async () => {
    await inspect(SNAPSHOT);
    expect(await tick.seoIndexationAlertsTick({ now: NOW })).toBe(1);
    expect(await tick.seoIndexationAlertsTick({ now: new Date(NOW.getTime() + 30 * 60_000) })).toBe(0);
    expect(await tick.seoIndexationAlertsTick({ now: new Date(NOW.getTime() + 60 * 60_000) })).toBe(0);

    const alerts = await prisma().seoAlert.findMany({ where: { siteId } });
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: "page_not_indexed",
      severity: "critical",
      status: "OPEN",
      subject: "https://exemple.com/",
      title: "Page d'accueil exclue de l'index Google : Explorée, actuellement non indexée",
      notifiedAt: null,
    });
    expect(alerts[0].firstSeenAt.toISOString()).toBe(NOW.toISOString());
    expect(alerts[0].lastSeenAt.getTime()).toBe(NOW.getTime() + 60 * 60_000);
    // Aucune inspection n'a été demandée à Google par le tick.
    expect(await prisma().seoCollectionJob.count()).toBe(1);
  });

  it("une nouvelle inspection de la même page exclue met l'alerte à jour sans la dupliquer", async () => {
    await inspect(SNAPSHOT);
    await tick.seoIndexationAlertsTick({ now: NOW });
    await inspect({ ...SNAPSHOT, url: "https://www.exemple.com" }, new Date("2026-12-06T08:00:00.000Z"));
    expect(await tick.seoIndexationAlertsTick({ now: new Date("2026-12-06T09:00:00.000Z") })).toBe(0);
    expect(await prisma().seoAlert.count({ where: { siteId } })).toBe(1);
  });

  it("résout l'alerte quand Google indexe la page", async () => {
    await inspect(SNAPSHOT);
    await tick.seoIndexationAlertsTick({ now: NOW });
    await inspect({ ...SNAPSHOT, verdict: "PASS", coverageState: "Envoyée et indexée" }, new Date("2026-12-06T08:00:00.000Z"));
    expect(await tick.seoIndexationAlertsTick({ now: new Date("2026-12-06T09:00:00.000Z") })).toBe(1);
    const alert = await prisma().seoAlert.findFirstOrThrow({ where: { siteId } });
    expect(alert).toMatchObject({ status: "RESOLVED", autoResolved: true });
  });

  it("rien quand les alertes du site sont coupées (interrupteur général ou pages importantes)", async () => {
    await inspect(SNAPSHOT);
    await prisma().seoSiteAlertSettings.create({ data: { siteId, enabled: false } });
    expect(await tick.seoIndexationAlertsTick({ now: NOW })).toBe(0);
    expect(await prisma().seoAlert.count()).toBe(0);

    await prisma().seoSiteAlertSettings.update({ where: { siteId }, data: { enabled: true, pageError: false } });
    expect(await tick.seoIndexationAlertsTick({ now: NOW })).toBe(0);
    expect(await prisma().seoAlert.count()).toBe(0);
  });

  it("couper les alertes résout l'alerte déjà ouverte", async () => {
    await inspect(SNAPSHOT);
    await tick.seoIndexationAlertsTick({ now: NOW });
    await prisma().seoSiteAlertSettings.create({ data: { siteId, enabled: false } });
    expect(await tick.seoIndexationAlertsTick({ now: new Date(NOW.getTime() + 60_000) })).toBe(1);
    expect((await prisma().seoAlert.findFirstOrThrow({ where: { siteId } })).status).toBe("RESOLVED");
  });

  it("ignore les sites archivés et les sites jamais inspectés", async () => {
    await inspect(SNAPSHOT);
    await prisma().site.update({ where: { id: siteId }, data: { archivedAt: NOW } });
    const other = await seedSite(t, { name: "Autre", domain: "autre.com", scopeValue: "autre.com" });
    expect(await tick.seoIndexationAlertsTick({ now: NOW })).toBe(0);
    expect(await prisma().seoAlert.count()).toBe(0);
    expect(other.id).toBeTruthy();
  });
});
