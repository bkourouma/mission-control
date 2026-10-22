import { appendFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openTestDb, resetAuditTables, seedAudit, seedLinks, seedPages, seedSite, seedSiteFacts, type TestDb } from "./checks-logic-dbkit";
import { makeFacts } from "./checks-logic-testkit";
import type { PageRow } from "./checks-logic-types";

/** finalizeAudit et reevaluateAudit contre une VRAIE base SQLite temporaire (migrations réelles). */

let t: TestDb;
let run: typeof import("./checks-run");
let siteId: string;
let auditId: string;

const H = "https://exemple.com";
/** Seuil du plus long bloc continu de la boucle d'événements (ms) : large pour ne pas être fragile sur une machine chargée. */
const MAX_BLOCK_MS = 1000;

beforeAll(async () => {
  t = await openTestDb("mc-checks-run-");
  run = await import("./checks-run");
}, 60_000);

afterAll(async () => {
  await t?.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await resetAuditTables(t);
  siteId = (await seedSite(t)).id;
  auditId = (await seedAudit(t, siteId)).id;
});

const prisma = () => t.db.prisma;
const getAudit = (id = auditId) => prisma().siteAudit.findUniqueOrThrow({ where: { id } });
const issues = (id = auditId) => prisma().auditIssue.findMany({ where: { auditId: id }, orderBy: { id: "asc" } });
const idsOf = async (id = auditId) => (await issues(id)).map((i) => i.checkId);
const countsOf = async (id = auditId) => {
  const rows = await issues(id);
  return {
    ERROR: rows.filter((r) => r.severity === "ERROR").length,
    WARNING: rows.filter((r) => r.severity === "WARNING").length,
    NOTICE: rows.filter((r) => r.severity === "NOTICE").length,
  };
};
const plain = async () => (await issues()).map(({ checkId, pageId, severity, detail }) => ({ checkId, pageId, severity, detail }));

/** Un site sain : accueil + 3 pages qui se lient toutes entre elles, faits sains. */
async function seedHealthy(over: Partial<PageRow>[] = []) {
  const urls = [`${H}/`, `${H}/a`, `${H}/b`, `${H}/c`];
  const ids = await seedPages(
    t,
    auditId,
    urls.map((url, i) => ({ url, depth: i === 0 ? 0 : 1, title: `Titre unique et suffisamment long de la page ${i}`, titleLength: 52, h1: `Titre principal ${i}`, metaDescription: `Description unique et assez longue de la page numéro ${i} pour les résultats de recherche.`, metaDescriptionLength: 90, ...(i === 0 ? { schemaTypes: ["Organization"] } : {}), ...(over[i] ?? {}) })),
  );
  const links = urls.flatMap((from) => urls.filter((to) => to !== from).map((to) => ({ fromUrl: from, toUrl: to, toPageUrl: to })));
  await seedLinks(t, auditId, ids, links);
  await seedSiteFacts(t, auditId, makeFacts());
  return ids;
}

describe("finalizeAudit", () => {
  it("lève une erreur claire pour un audit inconnu", async () => {
    await expect(run.finalizeAudit("inconnu")).rejects.toThrow("Audit introuvable : inconnu");
    await expect(run.reevaluateAudit("inconnu")).rejects.toThrow("Audit introuvable");
  });

  it("audit sain : aucun problème grave, SUCCESS, finishedAt, score 100, linkRank écrit", async () => {
    await seedHealthy();
    await prisma().auditPage.updateMany({ where: { auditId }, data: { linkRank: null } });
    await prisma().siteAudit.update({ where: { id: auditId }, data: { pagesCrawled: 4 } });
    await run.finalizeAudit(auditId);
    const a = await getAudit();
    expect(a.status).toBe("SUCCESS");
    expect(a.finishedAt).not.toBeNull();
    expect(a.healthScore).toBe(100);
    expect(a.pagesCrawled).toBe(4);
    const counts = await countsOf();
    expect(counts.ERROR).toBe(0);
    expect(counts.WARNING).toBe(0);
    expect([a.errorCount, a.warningCount, a.noticeCount]).toEqual([counts.ERROR, counts.WARNING, counts.NOTICE]);
    const ranks = (await prisma().auditPage.findMany({ where: { auditId } })).map((p) => p.linkRank);
    expect(ranks).toHaveLength(4);
    expect(ranks.every((r) => r !== null)).toBe(true);
  });

  it("audit sans page : score nul, SUCCESS, aucun plantage", async () => {
    await run.finalizeAudit(auditId);
    const a = await getAudit();
    expect(a.status).toBe("SUCCESS");
    expect(a.healthScore).toBeNull();
    expect(await issues()).toEqual([]);
  });

  it("audit défaillant : 404, titre manquant, doublons, orpheline, lien cassé, robots.txt, site, PageSpeed, profondeur", async () => {
    const ids = await seedPages(t, auditId, [
      { url: `${H}/`, depth: 0, title: "Accueil du site exemple très complet et lisible", titleLength: 46, h1: "Accueil" },
      { url: `${H}/404`, depth: 1, statusCode: 404, title: null, titleLength: 0, metaDescription: null, metaDescriptionLength: 0, h1: null, h1Count: 0, indexable: false, contentHash: null },
      { url: `${H}/sans-titre`, depth: 1, title: null, titleLength: 0, h1: "Sans titre" },
      { url: `${H}/dup1`, depth: 1, title: "Un titre en double sur deux pages différentes", titleLength: 45, h1: "Dup un" },
      { url: `${H}/dup2`, depth: 1, title: "Un titre en double sur deux pages différentes", titleLength: 45, h1: "Dup deux" },
      { url: `${H}/orpheline`, depth: null, inlinks: 0, inSitemap: true, title: "Une page orpheline mais avec un titre correct", titleLength: 45, h1: "Orpheline" },
      { url: `${H}/profonde`, depth: 5, title: "Une page très profonde dans l'arborescence", titleLength: 42, h1: "Profonde" },
      { url: `${H}/cassee`, depth: 1, brokenLinksOut: 1, title: "Une page qui porte un lien interne cassé ici", titleLength: 44, h1: "Cassée" },
      { url: `${H}/bloquee`, depth: 1, blockedByRobots: true, statusCode: null, fetchError: null, indexable: false, title: null, titleLength: null, h1: null, h1Count: 0, contentHash: null },
    ]);
    await seedLinks(t, auditId, ids, [
      { fromUrl: `${H}/`, toUrl: `${H}/cassee`, toPageUrl: `${H}/cassee` },
      { fromUrl: `${H}/cassee`, toUrl: `${H}/disparue`, toPageUrl: undefined, isInternal: true, toStatus: 404 },
    ]);
    await seedSiteFacts(t, auditId, makeFacts({ robotsTxt: { present: false, valid: false, text: null }, certificate: { valid: false, validUntil: new Date(Date.now() - 86_400_000) } }));
    const day = (await getAudit()).startedAt!.toISOString().slice(0, 10);
    await prisma().pageSpeedMeasure.create({ data: { siteId, auditId, url: `${H}/dup1`, device: "MOBILE", date: day, labScore: 20 } });

    await run.finalizeAudit(auditId);
    const rows = await issues();
    const byCheck = (id: string) => rows.filter((r) => r.checkId === id);
    const pageOf = (url: string) => ids.get(url);

    expect(byCheck("page-http-4xx").map((r) => r.pageId)).toEqual([pageOf(`${H}/404`)]);
    expect(byCheck("title-missing").map((r) => r.pageId)).toContain(pageOf(`${H}/sans-titre`));
    expect(byCheck("title-duplicate").map((r) => r.pageId).sort()).toEqual([pageOf(`${H}/dup1`)!, pageOf(`${H}/dup2`)!].sort());
    expect(byCheck("page-orphan").map((r) => r.pageId)).toEqual([pageOf(`${H}/orpheline`)]);
    expect(byCheck("page-too-deep").map((r) => r.pageId)).toEqual([pageOf(`${H}/profonde`)]);
    expect(byCheck("internal-link-broken").map((r) => r.pageId)).toEqual([pageOf(`${H}/cassee`)]);
    expect(byCheck("pagespeed-score-low").map((r) => r.pageId)).toEqual([pageOf(`${H}/dup1`)]);
    expect(byCheck("robots-missing")).toHaveLength(1);
    expect(byCheck("robots-missing")[0].pageId).toBeNull();
    expect(byCheck("cert-expired")).toHaveLength(1);
    // La page bloquée par robots.txt ne déclenche ni 4xx ni titre manquant.
    const blocked = rows.filter((r) => r.pageId === pageOf(`${H}/bloquee`)).map((r) => r.checkId);
    expect(blocked).not.toContain("page-http-4xx");
    expect(blocked).not.toContain("title-missing");

    for (const r of rows) if (r.detail !== null) expect(() => JSON.parse(r.detail as string)).not.toThrow();

    // Compteurs = lignes par niveau effectif (occurrences), problèmes de site compris.
    const a = await getAudit();
    const counts = await countsOf();
    expect([a.errorCount, a.warningCount, a.noticeCount]).toEqual([counts.ERROR, counts.WARNING, counts.NOTICE]);
    expect(a.errorCount).toBeGreaterThanOrEqual(4);

    // Score : 8 pages explorées (la bloquée est hors score) ; pages portant au moins une ERREUR de page.
    // (la page bloquée peut porter un problème, ici « page importante bloquée », mais n'entre pas dans le score)
    expect(blocked).toContain("robots-blocks-important-page");
    const errorPages = new Set(rows.filter((r) => r.severity === "ERROR" && r.pageId !== null && r.pageId !== pageOf(`${H}/bloquee`)).map((r) => r.pageId));
    const expected = Math.min(Math.round(((8 - errorPages.size) / 8) * 1000) / 10, 99.9);
    expect(a.healthScore).toBe(expected);
    expect(a.healthScore).toBeLessThan(100);
  });

  it("ne crée aucun problème pour un contrôle désactivé", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.finalizeAudit(auditId);
    expect(await idsOf()).toContain("page-http-4xx");
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: false } });
    await run.reevaluateAudit(auditId);
    expect(await idsOf()).not.toContain("page-http-4xx");
  });

  it("applique le niveau surchargé dans AuditIssue", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: true, severity: "NOTICE" } });
    await run.finalizeAudit(auditId);
    const row = (await issues()).find((r) => r.checkId === "page-http-4xx");
    expect(row?.severity).toBe("NOTICE");
    expect((await getAudit()).noticeCount).toBeGreaterThanOrEqual(1);
  });

  it("écrit les contrôles personnalisés sous custom:<id>", async () => {
    await seedHealthy();
    const custom = await prisma().siteCustomCheck.create({
      data: { siteId, name: "Accueil", severity: "WARNING", enabled: true, filter: JSON.stringify({ combinator: "and", children: [{ field: "depth", op: "eq", value: 0 }] }) },
    });
    await run.finalizeAudit(auditId);
    const rows = (await issues()).filter((r) => r.checkId === `custom:${custom.id}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].severity).toBe("WARNING");
  });

  it("n'écrit rien pour les contrôles informatifs", async () => {
    await seedHealthy([{ responseMs: 100, schemaTypes: ["Article"] }]);
    await run.finalizeAudit(auditId);
    const ids = await idsOf();
    for (const informational of ["response-fast", "response-correct", "schema-types-detected"]) expect(ids).not.toContain(informational);
  });

  it("apparie la mesure PageSpeed à la page malgré la barre finale, la casse de l'hôte et le fragment", async () => {
    await seedHealthy();
    const day = (await getAudit()).startedAt!.toISOString().slice(0, 10);
    await prisma().pageSpeedMeasure.create({ data: { siteId, auditId, url: "https://EXEMPLE.com/a/#haut", device: "MOBILE", date: day, labScore: 10 } });
    await run.finalizeAudit(auditId);
    expect(await idsOf()).toContain("pagespeed-score-low");
  });

  it("sans mesure PageSpeed, aucun problème PageSpeed", async () => {
    await seedHealthy();
    await run.finalizeAudit(auditId);
    expect((await idsOf()).filter((id) => id.startsWith("pagespeed-"))).toEqual([]);
  });

  it("est idempotent : deux appels donnent les mêmes problèmes et compteurs, un seul jeu de lignes", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }, { title: null, titleLength: 0 }]);
    await run.finalizeAudit(auditId);
    const first = await plain();
    const a1 = await getAudit();
    await run.finalizeAudit(auditId);
    const second = await plain();
    const a2 = await getAudit();
    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual(first);
    expect([a2.errorCount, a2.warningCount, a2.noticeCount, a2.healthScore]).toEqual([a1.errorCount, a1.warningCount, a1.noticeCount, a1.healthScore]);
  });

  it("deux appels simultanés sur le même audit ne créent aucun doublon", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }, { title: null, titleLength: 0 }]);
    await run.finalizeAudit(auditId);
    const reference = (await idsOf()).sort();
    await Promise.all([run.finalizeAudit(auditId), run.reevaluateAudit(auditId), run.finalizeAudit(auditId)]);
    expect((await idsOf()).sort()).toEqual(reference);
  });
});

describe("finalizeAudit : audit qui n'est plus RUNNING", () => {
  it.each(["CANCELED", "FAILED"] as const)("audit %s : rien n'est calculé ni modifié, aucune exception", async (status) => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.reevaluateAudit(auditId);
    const oldIssues = await plain();
    expect(oldIssues.length).toBeGreaterThan(0);
    const fin = new Date("2026-09-01T00:00:00Z");
    await prisma().siteAudit.update({ where: { id: auditId }, data: { status, finishedAt: fin } });
    const before = await getAudit();
    const ranksBefore = (await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } })).map((p) => p.linkRank);
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: false } });

    await expect(run.finalizeAudit(auditId)).resolves.toBeUndefined();

    expect(await getAudit()).toEqual(before);
    expect(await plain()).toEqual(oldIssues);
    expect((await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } })).map((p) => p.linkRank)).toEqual(ranksBefore);
  });

  it("audit déjà SUCCESS : problèmes anciens conservés, finishedAt inchangé", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.reevaluateAudit(auditId);
    const oldIssues = await plain();
    const fin = new Date("2026-09-01T00:00:00Z");
    await prisma().siteAudit.update({ where: { id: auditId }, data: { status: "SUCCESS", finishedAt: fin } });
    const before = await getAudit();
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: false } });
    await expect(run.finalizeAudit(auditId)).resolves.toBeUndefined();
    const after = await getAudit();
    expect(after.finishedAt?.getTime()).toBe(fin.getTime());
    expect(after).toEqual(before);
    expect(await plain()).toEqual(oldIssues);
  });

  it("course : audit annulé pendant le calcul, le statut CANCELED n'est pas écrasé (fenêtre résiduelle documentée)", async () => {
    await seedHealthy();
    const orig = prisma().$transaction.bind(prisma()) as (ops: unknown[]) => Promise<unknown>;
    vi.spyOn(prisma(), "$transaction").mockImplementation((async (ops: unknown[]) => {
      await prisma().siteAudit.update({ where: { id: auditId }, data: { status: "CANCELED" } });
      return orig(ops);
    }) as never);
    await run.finalizeAudit(auditId);
    const a = await getAudit();
    expect(a.status).toBe("CANCELED");
    expect(a.finishedAt).toBeNull();
    expect(a.healthScore).toBeNull();
  });
});

describe("invariant : finalize et reevaluate jugent les mêmes nombres", () => {
  const N = 40;
  /**
   * Graphe de 40 pages indexables HTML : l'accueil lie tout le monde ; la page i (i >= 1) lie la page i+1 et quelques pages
   * "populaires" (multiples de 1 + i % 5). Les popularités sont étagées : des LinkRank tombent des deux côtés du seuil de 10.
   * `truncated` : la page 3 déclare plus de liens internes que ceux enregistrés (plafonnement du robot).
   */
  async function seedGraph(truncated: boolean) {
    const urls = Array.from({ length: N }, (_, i) => (i === 0 ? `${H}/` : `${H}/p${i}`));
    const targetsOf = (i: number): number[] => {
      if (i === 0) return urls.map((_, j) => j).filter((j) => j !== 0);
      const set = new Set<number>([(i % (N - 1)) + 1, 0]);
      for (let k = 1; k <= 1 + (i % 4); k++) set.add(1 + ((i * k * 7) % 12));
      set.delete(i);
      return [...set];
    };
    const ids = await seedPages(
      t,
      auditId,
      urls.map((url, i) => ({
        url,
        depth: i === 0 ? 0 : 1 + (i % 3),
        title: `Titre unique et suffisamment long de la page ${i}`,
        titleLength: 52,
        h1: `Titre principal ${i}`,
        metaDescription: `Description unique et assez longue de la page numéro ${i} pour les résultats de recherche.`,
        metaDescriptionLength: 90,
        linkRank: null,
        internalLinksOut: targetsOf(i).length + (truncated && i === 3 ? 25 : 0),
        ...(i === 0 ? { schemaTypes: ["Organization"] } : {}),
        ...(i % 9 === 4 ? { title: null, titleLength: 0 } : {}),
        ...(i % 11 === 5 ? { statusCode: 404, indexable: false } : {}),
      })),
    );
    await seedLinks(t, auditId, ids, urls.flatMap((from, i) => targetsOf(i).map((j) => ({ fromUrl: from, toUrl: urls[j], toPageUrl: urls[j] }))));
    await seedSiteFacts(t, auditId, makeFacts());
    return ids;
  }

  /** Photographie comparable : problèmes (triés), compteurs, score. */
  const snapshot = async () => {
    const rows = (await issues()).map(({ checkId, pageId, severity, detail }) => ({ checkId, pageId, severity, detail }));
    rows.sort((a, b) => (a.checkId + (a.pageId ?? 0)).localeCompare(b.checkId + (b.pageId ?? 0)) || (a.detail ?? "").localeCompare(b.detail ?? ""));
    const a = await getAudit();
    return { rows, counts: [a.errorCount, a.warningCount, a.noticeCount], score: a.healthScore };
  };

  it("linksTruncated faux : même ensemble de problèmes, mêmes compteurs et score ; linkrank-very-low se déclenche réellement", async () => {
    await seedGraph(false);
    await run.finalizeAudit(auditId);
    const afterFinalize = await snapshot();
    const ranks = (await prisma().auditPage.findMany({ where: { auditId, indexable: true, statusCode: 200 } })).map((p) => p.linkRank as number);
    // Le jeu prouve quelque chose : des pages sous le seuil, d'autres au-dessus, et des problèmes écrits.
    const low = afterFinalize.rows.filter((r) => r.checkId === "linkrank-very-low");
    expect(low.length).toBeGreaterThan(0);
    expect(ranks.some((r) => r >= 10 && r < 25)).toBe(true);
    expect(ranks.filter((r) => r < 10)).toHaveLength(low.length);
    expect(low.length).toBeLessThan(ranks.length);

    await run.reevaluateAudit(auditId);
    expect(await snapshot()).toEqual(afterFinalize);
  });

  it("linksTruncated vrai : même ensemble de problèmes (linkrank-very-low muet dans les deux cas)", async () => {
    await seedGraph(true);
    await run.finalizeAudit(auditId);
    const afterFinalize = await snapshot();
    expect(afterFinalize.rows.some((r) => r.checkId === "linkrank-very-low")).toBe(false);
    expect(afterFinalize.rows.length).toBeGreaterThan(0);
    await run.reevaluateAudit(auditId);
    expect(await snapshot()).toEqual(afterFinalize);
  });

  it("finalize, changement d'un contrôle sans rapport, reevaluate, retour au niveau par défaut, reevaluate : l'ensemble initial est restitué", async () => {
    await seedGraph(false);
    await run.finalizeAudit(auditId);
    const initial = await snapshot();

    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "title-missing", enabled: true, severity: "NOTICE" } });
    await run.reevaluateAudit(auditId);
    const changed = await snapshot();
    expect(changed).not.toEqual(initial);
    expect(changed.rows.filter((r) => r.checkId === "linkrank-very-low")).toEqual(initial.rows.filter((r) => r.checkId === "linkrank-very-low"));

    await prisma().siteCheckOverride.deleteMany({ where: { siteId, checkId: "title-missing" } });
    await run.reevaluateAudit(auditId);
    expect(await snapshot()).toEqual(initial);
  });

  it("le LinkRank enregistré est celui qui a servi à juger (aller-retour par la colonne sans perte)", async () => {
    await seedGraph(false);
    await run.finalizeAudit(auditId);
    const stored = (await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } })).map((p) => p.linkRank);
    const { computeLinkRankValues } = await import("./linkrank");
    const fresh = await computeLinkRankValues(auditId);
    expect(stored).toEqual(Array.from(fresh.scores));
  });
});

describe("finalizeAudit : état relu avant la transaction", () => {
  /** Exécute `action` une fois, au moment où le calcul atteint l'étape « totaux » (comptage des pages), c'est-à-dire PENDANT le calcul. */
  function duringComputation(action: () => Promise<unknown>) {
    const delegate = prisma().auditPage as unknown as { count: (...a: unknown[]) => Promise<number> };
    const orig = delegate.count.bind(delegate);
    return vi.spyOn(delegate, "count").mockImplementationOnce(async (...a: unknown[]) => {
      await action();
      return orig(...a);
    });
  }

  it("audit annulé PENDANT le calcul : rien n'est écrit, anciens problèmes et statut CANCELED conservés, sans exception", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.reevaluateAudit(auditId);
    const oldIssues = await plain();
    expect(oldIssues.length).toBeGreaterThan(0);
    const ranksBefore = (await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } })).map((p) => p.linkRank);
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: false } });
    duringComputation(() => prisma().siteAudit.update({ where: { id: auditId }, data: { status: "CANCELED" } }));

    await expect(run.finalizeAudit(auditId)).resolves.toBeUndefined();

    const a = await getAudit();
    expect(a.status).toBe("CANCELED");
    expect(a.finishedAt).toBeNull();
    expect(await plain()).toEqual(oldIssues);
    expect((await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } })).map((p) => p.linkRank)).toEqual(ranksBefore);
  });

  it("audit purgé PENDANT une réévaluation : même refus qu'au début, anciens problèmes intacts", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.reevaluateAudit(auditId);
    const oldIssues = await plain();
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: false } });
    duringComputation(() => prisma().siteAudit.update({ where: { id: auditId }, data: { detailsPurgedAt: new Date() } }));

    await expect(run.reevaluateAudit(auditId)).rejects.toThrow("n'est plus conservé");

    expect(await plain()).toEqual(oldIssues);
  });

  it("audit purgé avant la réévaluation : refus immédiat avec le même message", async () => {
    await seedHealthy();
    await prisma().siteAudit.update({ where: { id: auditId }, data: { detailsPurgedAt: new Date() } });
    await expect(run.reevaluateAudit(auditId)).rejects.toThrow("Le détail de cet audit n'est plus conservé : il ne peut pas être réévalué.");
  });
});

describe("finalizeAudit : la boucle d'événements n'est pas bloquée", () => {
  it("3 000 pages : le plus long bloc continu entre deux tours reste court", async () => {
    const H2 = "https://moyen.com";
    const base = Array.from({ length: 3000 }, (_, i) => ({ url: i === 0 ? `${H2}/` : `${H2}/p${i}`, depth: i === 0 ? 0 : 1 + (i % 4), title: `Titre unique de la page ${i}`, titleLength: 30, h1: `H1 ${i}`, contentHash: `h${i}` }));
    const { encodeAuditPage } = await import("./checks-logic-codec");
    const { makePage } = await import("./checks-logic-testkit");
    for (let i = 0; i < base.length; i += 500) {
      await prisma().auditPage.createMany({ data: base.slice(i, i + 500).map((p) => encodeAuditPage(auditId, makePage(p))) });
    }
    await seedSiteFacts(t, auditId, makeFacts());

    let last = performance.now();
    let maxGap = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - last);
      last = now;
    }, 5);
    try {
      await run.finalizeAudit(auditId);
    } finally {
      clearInterval(timer);
    }
    const retained = Math.round(maxGap);
    // Chiffre documenté : voir le banc de volume (checks-run.perf.test.ts) pour 10 000 pages.
    const line = `plus long bloc de la boucle d'événements pendant finalizeAudit (3 000 pages) : ${retained} ms`;
    console.info(line);
    if (process.env.SEO_PERF_OUT) appendFileSync(process.env.SEO_PERF_OUT, `${line}
`);
    expect((await getAudit()).status).toBe("SUCCESS");
    expect(maxGap).toBeLessThan(MAX_BLOCK_MS);
  }, 120_000);
});

describe("écriture atomique", () => {
  it("échec en cours de transaction : ni SUCCESS, ni perte des anciens problèmes, ni LinkRank partiel", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }, { title: null, titleLength: 0 }]);
    await run.reevaluateAudit(auditId);
    const oldIssues = await plain();
    const before = await getAudit();
    expect(oldIssues.length).toBeGreaterThan(0);
    const ranksBefore = (await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } })).map((p) => p.linkRank);
    // Le résultat de finalize changerait : un contrôle désactivé.
    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: false } });

    // Échec RÉEL en fin de transaction : une dernière opération viole la clé étrangère (audit inexistant), après la
    // suppression, les créations, le LinkRank et la bascule SUCCESS, qui doivent donc être annulés ensemble.
    const orig = prisma().$transaction.bind(prisma()) as (ops: unknown[]) => Promise<unknown>;
    let seenDuring: unknown = null;
    vi.spyOn(prisma(), "$transaction").mockImplementation((async (ops: unknown[]) => {
      // Lecture faite PENDANT le calcul (avant la transaction) : l'ancien jeu complet est encore là.
      seenDuring = await plain();
      return orig([...ops, prisma().auditIssue.create({ data: { auditId: "audit-inexistant", checkId: "x", severity: "ERROR" } })]);
    }) as never);

    await expect(run.finalizeAudit(auditId)).rejects.toThrow();

    expect(seenDuring).toEqual(oldIssues);
    const after = await getAudit();
    expect(after.status).toBe("RUNNING");
    expect(after.finishedAt).toBeNull();
    expect([after.errorCount, after.warningCount, after.noticeCount, after.healthScore]).toEqual([before.errorCount, before.warningCount, before.noticeCount, before.healthScore]);
    expect(await plain()).toEqual(oldIssues);
    expect((await prisma().auditPage.findMany({ where: { auditId }, orderBy: { id: "asc" } })).map((p) => p.linkRank)).toEqual(ranksBefore);
  });

  it("une transaction qui rejette : l'erreur est relancée et l'ancien jeu reste intact ; l'appel suivant réussit", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.reevaluateAudit(auditId);
    const oldIssues = await plain();
    const spy = vi.spyOn(prisma(), "$transaction").mockRejectedValueOnce(new Error("panne simulée"));
    await expect(run.finalizeAudit(auditId)).rejects.toThrow("panne simulée");
    expect(await plain()).toEqual(oldIssues);
    expect((await getAudit()).status).toBe("RUNNING");
    spy.mockRestore();
    await run.finalizeAudit(auditId);
    expect((await getAudit()).status).toBe("SUCCESS");
  });

  it("réévaluation : même atomicité après un échec", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.reevaluateAudit(auditId);
    const oldIssues = await plain();
    vi.spyOn(prisma(), "$transaction").mockRejectedValueOnce(new Error("panne simulée"));
    await expect(run.reevaluateAudit(auditId)).rejects.toThrow("panne simulée");
    expect(await plain()).toEqual(oldIssues);
  });

  it("chronomètre l'étape « transaction »", async () => {
    await seedHealthy();
    await run.finalizeAudit(auditId);
    const timings = run.getLastRunTimings();
    expect(timings.transaction).toBeGreaterThanOrEqual(0);
    for (const step of ["linkRank", "environnement", "pages", "personnalises", "totaux", "problemes"]) expect(timings).toHaveProperty(step);
  });
});

describe("exceptions de contrôle", () => {
  it("un contrôle qui lève produit exactement un avertissement récapitulatif, sans donnée de page", async () => {
    await seedHealthy();
    const { PAGE_REGISTRY } = await import("./checks-logic-registry");
    vi.spyOn(PAGE_REGISTRY, "title-missing").mockImplementation(() => {
      throw new Error("contenu secret de la page");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await run.finalizeAudit(auditId);
    expect(warn).toHaveBeenCalledTimes(1);
    const message = String(warn.mock.calls[0][0]);
    expect(message).toContain(auditId);
    expect(message).toContain("title-missing (4)");
    expect(message).not.toContain("secret");
    expect(message).not.toContain(H);
    expect((await getAudit()).status).toBe("SUCCESS");
  });

  it("aucun avertissement quand aucun contrôle ne lève", async () => {
    await seedHealthy();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await run.finalizeAudit(auditId);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("reevaluateAudit", () => {
  it("recalcule problèmes et compteurs après un changement de surcharge, sans toucher statut ni finishedAt", async () => {
    await seedHealthy([{}, { statusCode: 404, indexable: false }]);
    await run.reevaluateAudit(auditId);
    let a = await getAudit();
    expect(a.status).toBe("RUNNING");
    expect(a.finishedAt).toBeNull();
    const before = a.errorCount;
    expect(before).toBeGreaterThanOrEqual(1);

    await prisma().siteCheckOverride.create({ data: { siteId, checkId: "page-http-4xx", enabled: true, severity: "NOTICE" } });
    await run.reevaluateAudit(auditId);
    a = await getAudit();
    expect(a.status).toBe("RUNNING");
    expect(a.finishedAt).toBeNull();
    expect(a.errorCount).toBe(before - 1);
    expect((await issues()).find((r) => r.checkId === "page-http-4xx")?.severity).toBe("NOTICE");
  });

  it("garde le finishedAt d'un audit terminé et ne recalcule pas le LinkRank", async () => {
    const fin = new Date("2026-10-01T00:00:00Z");
    await prisma().siteAudit.update({ where: { id: auditId }, data: { status: "SUCCESS", finishedAt: fin } });
    await seedHealthy();
    await prisma().auditPage.updateMany({ where: { auditId }, data: { linkRank: 12 } });
    await run.reevaluateAudit(auditId);
    const a = await getAudit();
    expect(a.status).toBe("SUCCESS");
    expect(a.finishedAt?.getTime()).toBe(fin.getTime());
    expect((await prisma().auditPage.findMany({ where: { auditId } })).every((p) => p.linkRank === 12)).toBe(true);
  });

  it("refuse un audit dont le détail est purgé", async () => {
    await prisma().siteAudit.update({ where: { id: auditId }, data: { detailsPurgedAt: new Date() } });
    await expect(run.reevaluateAudit(auditId)).rejects.toThrow("Le détail de cet audit n'est plus conservé : il ne peut pas être réévalué.");
    expect((await getAudit()).status).toBe("RUNNING");
  });

  it("audit sans page : score nul sans plantage", async () => {
    await run.reevaluateAudit(auditId);
    expect((await getAudit()).healthScore).toBeNull();
  });
});
