import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedSite, type TestDb } from "../audit/checks-logic-dbkit";

/**
 * Inspection automatique, de bout en bout contre une base SQLite temporaire : passage horaire (mise en file) → exécution
 * par la file des collectes → passage des alertes. AUCUN appel réseau : le client Search Console est simulé.
 */

const gsc = vi.hoisted(() => ({
  configured: true,
  calls: [] as Array<{ method: string; url: string; body: unknown }>,
  result: {} as Record<string, unknown>,
  /** Réponse propre à une adresse inspectée (sinon `result`). */
  byUrl: {} as Record<string, Record<string, unknown>>,
}));

vi.mock("@/lib/gsc", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/gsc")>();
  return {
    ...real,
    sharedGscClient: () =>
      gsc.configured
        ? {
            serviceAccount: "test@exemple.iam.gserviceaccount.com",
            request: async (method: string, url: string, body?: unknown) => {
              gsc.calls.push({ method, url, body });
              const inspected = (body as { inspectionUrl?: string } | undefined)?.inspectionUrl ?? "";
              return { inspectionResult: { indexStatusResult: gsc.byUrl[inspected] ?? gsc.result } } as never;
            },
          }
        : null,
  };
});

const EXCLUDED = {
  verdict: "NEUTRAL",
  coverageState: "Explorée, actuellement non indexée",
  robotsTxtState: "ALLOWED",
  indexingState: "INDEXING_ALLOWED",
  lastCrawlTime: "2026-10-16T10:39:15Z",
  pageFetchState: "SUCCESSFUL",
  googleCanonical: "https://exemple.com/",
  userCanonical: "https://exemple.com/",
};

let t: TestDb;
let schedule: typeof import("./schedule");
let collectes: typeof import("@/lib/seo/operations/collectes");
let alerts: typeof import("@/lib/seo/alerts/indexation-tick");

beforeAll(async () => {
  t = await openTestDb("mc-inspection-auto-");
  schedule = await import("./schedule");
  collectes = await import("@/lib/seo/operations/collectes");
  alerts = await import("@/lib/seo/alerts/indexation-tick");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

const prisma = () => t.db.prisma;

beforeEach(async () => {
  gsc.configured = true;
  gsc.calls = [];
  gsc.result = EXCLUDED;
  gsc.byUrl = {};
  await prisma().seoAlert.deleteMany();
  await prisma().seoSiteAlertSettings.deleteMany();
  await prisma().seoCollectionJob.deleteMany();
  await prisma().seoKeyword.deleteMany();
  await resetAuditTables(t);
});

const inspections = (siteId: string) => prisma().seoCollectionJob.findMany({ where: { siteId, kind: "URL_INSPECTION" }, orderBy: { createdAt: "asc" } });

describe("inspection automatique de l'accueil", () => {
  it("inspection mise en file, exécutée, enregistrée « exclue » → alerte créée au passage suivant", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });

    expect(await schedule.scheduleIndexationInspections()).toBe(1);
    const [queued] = await inspections(site.id);
    expect(queued.status).toBe("QUEUED");
    expect(JSON.parse(queued.payload)).toEqual({ url: "https://exemple.com/", origin: "AUTO_WEEKLY" });

    // Deuxième passage pendant que la tâche attend : aucun doublon.
    expect(await schedule.scheduleIndexationInspections()).toBe(0);
    expect(await inspections(site.id)).toHaveLength(1);
    expect(gsc.calls).toHaveLength(0); // le passage ne fait que mettre en file

    // La file des collectes exécute l'inspection avec le client simulé.
    expect((await collectes.collectionTick()).processed).toBe(1);
    expect(gsc.calls).toHaveLength(1);
    expect(gsc.calls[0].body).toMatchObject({ inspectionUrl: "https://exemple.com/", siteUrl: "sc-domain:exemple.com" });
    const [done] = await inspections(site.id);
    expect(done.status).toBe("DONE");

    // Passage d'alertes suivant : alerte « Page importante non indexée » sur l'accueil.
    expect(await alerts.seoIndexationAlertsTick()).toBe(1);
    const created = await prisma().seoAlert.findMany({ where: { siteId: site.id } });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: "page_not_indexed", severity: "critical", status: "OPEN", subject: "https://exemple.com/" });

    // L'accueil vient d'être inspecté : rien à revérifier avant 7 jours.
    expect(await schedule.scheduleIndexationInspections()).toBe(0);
    const inEightDays = new Date(Date.now() + 8 * 86_400_000);
    expect(await schedule.scheduleIndexationInspections({ now: inEightDays })).toBe(1);
    expect(gsc.calls).toHaveLength(1);
  });

  it("une page indexée ne crée aucune alerte", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    gsc.result = { ...EXCLUDED, verdict: "PASS", coverageState: "Envoyée et indexée" };
    await schedule.scheduleIndexationInspections();
    await collectes.collectionTick();
    expect(await alerts.seoIndexationAlertsTick()).toBe(0);
    expect(await prisma().seoAlert.count({ where: { siteId: site.id } })).toBe(0);
  });

  it("site archivé, sans propriété ou avec une propriété inutilisable : ignoré sans erreur ni journal", async () => {
    await seedSite(t, { domain: "archive.com", scopeValue: "archive.com", gscProperty: "sc-domain:archive.com", archivedAt: new Date() });
    await seedSite(t, { domain: "sans.com", scopeValue: "sans.com" });
    await seedSite(t, { domain: "http.com", scopeValue: "http.com", gscProperty: "http://http.com/" });
    await seedSite(t, { domain: "autre.com", scopeValue: "autre.com", gscProperty: "https://pas-le-meme.com/" });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const logs = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await schedule.scheduleIndexationInspections()).toBe(0);
      expect(errors).not.toHaveBeenCalled();
      expect(logs).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      logs.mockRestore();
    }
    expect(await prisma().seoCollectionJob.count()).toBe(0);
  });

  it("Search Console non configurée côté serveur : aucun site n'est lu, rien n'est mis en file", async () => {
    await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    gsc.configured = false;
    expect(await schedule.scheduleIndexationInspections()).toBe(0);
    expect(await prisma().seoCollectionJob.count()).toBe(0);
  });

  it("propriété « préfixe d'URL » en HTTPS : inspection sous son origine", async () => {
    const site = await seedSite(t, { gscProperty: "https://www.exemple.com/" });
    expect(await schedule.scheduleIndexationInspections()).toBe(1);
    const [queued] = await inspections(site.id);
    expect(JSON.parse(queued.payload).url).toBe("https://www.exemple.com/");
  });

  it("après un échec, pas de nouvelle tentative pour la page avant 24 heures", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    const finishedAt = new Date();
    await prisma().seoCollectionJob.create({
      data: { siteId: site.id, kind: "URL_INSPECTION", status: "FAILED", payload: JSON.stringify({ url: "https://exemple.com/" }), finishedAt, error: "Erreur" },
    });
    expect(await schedule.scheduleIndexationInspections({ now: new Date(finishedAt.getTime() + 23 * 3_600_000) })).toBe(0);
    expect(await schedule.scheduleIndexationInspections({ now: new Date(finishedAt.getTime() + 25 * 3_600_000) })).toBe(1);
  });

  it("21 inspections sur 7 jours (manuelles comprises) : plus rien n'est mis en file", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    await prisma().seoCollectionJob.createMany({
      data: Array.from({ length: 21 }, (_, i) => ({
        siteId: site.id,
        kind: "URL_INSPECTION",
        status: "DONE",
        payload: JSON.stringify({ url: `https://exemple.com/autre-${i}` }),
        finishedAt: new Date(),
      })),
    });
    expect(await schedule.scheduleIndexationInspections()).toBe(0);
    expect(await prisma().seoCollectionJob.count({ where: { status: "QUEUED" } })).toBe(0);
  });

  it("une inspection manuelle déjà en file pour une autre page bloque la mise en file sans erreur (unicité de la file)", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    const queue = await import("@/lib/seo/operations/queue");
    await queue.enqueueCollection({ siteId: site.id, kind: "URL_INSPECTION", payload: { url: "https://exemple.com/contact" } }, prisma());
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await schedule.scheduleIndexationInspections()).toBe(0);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
    expect(await inspections(site.id)).toHaveLength(1);
  });

  it("propriété refusée : après 3 échecs automatiques de suite (le dernier depuis moins de 24 h), rien n'est planifié", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    const now = new Date();
    await prisma().seoCollectionJob.createMany({
      data: [1, 2, 3].map((h) => ({
        siteId: site.id,
        kind: "URL_INSPECTION",
        status: "FAILED",
        payload: JSON.stringify({ url: `https://exemple.com/page-${h}`, origin: "AUTO_WEEKLY" }),
        createdAt: new Date(now.getTime() - h * 3_600_000 - 60_000),
        finishedAt: new Date(now.getTime() - h * 3_600_000),
        error: "Accès refusé",
      })),
    });
    expect(await schedule.scheduleIndexationInspections({ now })).toBe(0);
    // 24 heures après le dernier échec : une nouvelle tentative.
    expect(await schedule.scheduleIndexationInspections({ now: new Date(now.getTime() + 24 * 3_600_000) })).toBe(1);
  });
});

describe("adresses alias (site servi en « www »)", () => {
  const REDIRECT = { ...EXCLUDED, coverageState: "Page avec redirection", googleCanonical: null, userCanonical: null, lastCrawlTime: null };
  const WWW_INDEXED = { ...EXCLUDED, verdict: "PASS", coverageState: "Envoyée et indexée", googleCanonical: "https://www.exemple.com/", userCanonical: "https://www.exemple.com/" };

  async function cycle() {
    const queued = await schedule.scheduleIndexationInspections();
    if (queued) expect((await collectes.collectionTick()).processed).toBe(1);
    await alerts.seoIndexationAlertsTick();
    return queued;
  }

  it("alias puis adresse de référence indexée : page indexée, aucune alerte, aucun bandeau", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    gsc.byUrl = { "https://exemple.com/": REDIRECT, "https://www.exemple.com/": WWW_INDEXED };

    expect(await cycle()).toBe(1);
    expect(await prisma().seoAlert.count()).toBe(0);
    expect(await cycle()).toBe(1); // l'adresse de référence, en priorité
    const jobs = await inspections(site.id);
    expect(jobs.map((j) => JSON.parse(j.payload))).toEqual([
      { url: "https://exemple.com/", origin: "AUTO_WEEKLY" },
      { url: "https://www.exemple.com/", origin: "AUTO_REFERENCE" },
    ]);
    expect(await prisma().seoAlert.count()).toBe(0);

    const { getSiteIndexationStatus } = await import("./read");
    const { homeExclusionBanner } = await import("./labels");
    const status = await getSiteIndexationStatus(site.id);
    expect(status.home).toMatchObject({ state: "indexed", url: "https://www.exemple.com/" });
    expect(homeExclusionBanner(status)).toBeNull();
    // Plus rien à faire avant la revérification hebdomadaire, qui portera sur l'adresse de référence.
    expect(await cycle()).toBe(0);
    expect(gsc.calls).toHaveLength(2);
  });

  it("alias dont l'adresse de référence est exclue : alerte critique sur l'accueil", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    gsc.byUrl = { "https://exemple.com/": REDIRECT, "https://www.exemple.com/": { ...EXCLUDED, googleCanonical: "https://www.exemple.com/", userCanonical: "https://www.exemple.com/" } };
    expect(await cycle()).toBe(1);
    expect(await cycle()).toBe(1);
    const created = await prisma().seoAlert.findMany({ where: { siteId: site.id } });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: "page_not_indexed", severity: "critical", subject: "https://exemple.com/" });
  });

  it("canonique vers un autre site : exclue dès la première inspection, cause « canonique différente »", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    gsc.result = { ...EXCLUDED, googleCanonical: "https://autre-site.com/", userCanonical: "https://exemple.com/" };
    expect(await cycle()).toBe(1);
    const created = await prisma().seoAlert.findMany({ where: { siteId: site.id } });
    expect(created).toHaveLength(1);
    expect(created[0].detail).toContain("Google a retenu une autre adresse de référence (https://autre-site.com/)");
    expect(await cycle()).toBe(0); // aucune bascule vers un autre site
  });

  it("boucle d'alias : deux adresses qui se renvoient l'une à l'autre, pas de troisième inspection", async () => {
    const site = await seedSite(t, { gscProperty: "sc-domain:exemple.com" });
    gsc.result = REDIRECT;
    expect(await cycle()).toBe(1);
    expect(await cycle()).toBe(1);
    expect(await cycle()).toBe(0);
    expect(await cycle()).toBe(0);
    expect(gsc.calls).toHaveLength(2);
    expect(await prisma().seoAlert.count({ where: { siteId: site.id } })).toBe(0);
  });
});
