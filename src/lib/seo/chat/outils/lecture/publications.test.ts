import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lirePublicationsSeo } from "./publications";
import { creerBaseTest, donneesDe, echecDe, ilYaJours, lancerComplet, type BaseTest } from "./test-utils";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
type Obj = Record<string, unknown>;
interface Sortie {
  vue: string;
  parStatut?: Record<string, number>;
  parEtat?: Record<string, number>;
  publications?: Liste<{ titre: string | null; statut: string; erreur: string | null; siteId: string }>;
  observations?: Liste<{ etat: string; bonneVersionEnLigne: boolean | null; constatsEnEchec: number; premiersEchecs: Obj[]; commit: string }>;
  mesures?: Liste<{ recommandation: string | null; verdict: string | null; avant: { clics: number | null }; apres: { clics: number | null }; variationClicsPct: number | null }>;
  preuves?: Liste<{ recommandation: string | null; eligible: boolean }>;
  objectifs?: Liste<{ nom: string; actif: boolean }>;
  faits?: Liste<{ enonce: string; perime: boolean }> & { perimes: number };
  collectes?: Liste<{ type: string; statut: string; erreur: string | null }>;
  planifications?: Liste<{ type: string; active: boolean; derniereErreur: string | null }>;
}

const entrees = { siteId: null, vue: "publications", statut: null, jours: null, limite: null };
const JETON = "LEASE-TOKEN-SECRET-123";
const CLE = "ACTIVE-KEY-SECRET-456";

let base: BaseTest;
let alpha: string;
let beta: string;
let vide: string;
let reco: string;

beforeAll(async () => {
  base = await creerBaseTest("publications");
  const p = base.prisma;
  alpha = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
  vide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;

  const doc = await p.seoWritingDocument.create({ data: { siteId: alpha, siteDomain: "alpha.test", keyword: "plomberie", title: "Article publié", content: "<p>x</p>" } });
  await p.seoPublication.create({ data: { siteId: alpha, documentId: doc.id, postId: 42, contentHash: "HASH-PRIVE", status: "VERIFIED", publishedAt: ilYaJours(2), verifiedAt: ilYaJours(2) } });
  const docB = await p.seoWritingDocument.create({ data: { siteId: beta, siteDomain: "beta.test", keyword: "b", title: "Article Beta", content: "<p>x</p>" } });
  await p.seoPublication.create({ data: { siteId: beta, documentId: docB.id, postId: 7, contentHash: "h", status: "NEEDS_REVIEW", error: "Article modifié dans WordPress" } });

  await p.seoDeploymentObservation.create({
    data: {
      siteId: alpha,
      repo: "org/alpha",
      commitSha: "a".repeat(40),
      runId: "1",
      runUrl: "https://github.test/run/1",
      state: "REGRESSION",
      leaseToken: JETON,
      attempts: 2,
      checkedAt: ilYaJours(2),
      createdAt: ilYaJours(2),
      report: JSON.stringify({ shaExpected: "a".repeat(40), shaObserved: "b".repeat(40), findings: [{ check: "PAGE_STATUS", url: "https://alpha.test/", ok: false, message: "Page en erreur 500" }, { check: "ROBOTS", url: "https://alpha.test/robots.txt", ok: true, message: "ok" }], snapshot: { gros: "x".repeat(5000) } }),
    },
  });
  await p.seoDeploymentObservation.create({ data: { siteId: alpha, repo: "org/alpha", commitSha: "c".repeat(40), runId: "2", runUrl: "https://github.test/run/2", state: "WAITING", createdAt: ilYaJours(0.5) } });

  reco = (await p.seoRecommendation.create({ data: { siteId: alpha, source: "AUDIT", fingerprint: "pub-1", title: "Réécrire la page tarifs" } })).id;
  await p.seoOutcome.create({
    data: {
      recommendationId: reco,
      siteId: alpha,
      horizonDays: 28,
      state: "BENEFIT",
      baselineAt: ilYaJours(40),
      appliedAt: ilYaJours(35),
      measuredAt: ilYaJours(1),
      snapshot: "{}",
      assessment: JSON.stringify({ state: "BENEFIT", baseline: { clicks: 100, impressions: 2000, position: 8.4 }, observed: { clicks: 130, impressions: 2400, position: 6.9 }, clickChange: 0.3, controlClickChange: 0.05 }),
    },
  });
  await p.seoOutcome.create({ data: { recommendationId: reco, siteId: alpha, horizonDays: 7, state: "MEASURING", baselineAt: ilYaJours(40), snapshot: "{}", assessment: JETON } });
  await p.seoEvidence.create({
    data: { recommendationId: reco, siteId: alpha, fingerprint: "f1", source: "GSC", observedAt: ilYaJours(3), expiresAt: ilYaJours(-10), hypothesis: "Titre trop long", confidence: 0.7, risk: "LOW", expectedImpact: "+10 % de clics", successCriterion: "Clics en hausse", eligible: true, blockers: "[]", facts: "{\"brut\":\"FAITS-BRUTS\"}", capturedAt: ilYaJours(3) },
  });

  await p.seoBusinessGoal.createMany({ data: [{ siteId: alpha, name: "Demandes de devis", metric: "LEADS", targetValue: 50, valuePerResult: 200 }, { siteId: alpha, name: "Ancien objectif", metric: "CALLS", enabled: false }] });
  await p.seoBusinessFact.createMany({
    data: [
      { siteId: alpha, kind: "OFFER", statement: "Intervention sous 24 h", source: "Dirigeant", validatedAt: ilYaJours(20), reviewAt: new Date("2027-06-01T00:00:00Z") },
      { siteId: alpha, kind: "PRICE", statement: "Tarif ancien", source: "Site", reviewAt: ilYaJours(5) },
    ],
  });

  await p.seoCollectionJob.create({ data: { siteId: alpha, kind: "POSITIONS", status: "FAILED", stage: "COLLECT", attempts: 3, error: "Quota dépassé", activeKey: CLE, leaseToken: JETON, payload: "{\"secret\":\"PAYLOAD-BRUT\"}", result: "{\"r\":\"RESULTAT-BRUT\"}", createdAt: ilYaJours(1) } });
  await p.seoCollectionJob.create({ data: { siteId: alpha, kind: "AUDIT", status: "QUEUED", createdAt: ilYaJours(0.2) } });
  await p.seoCollectionSchedule.create({ data: { siteId: alpha, kind: "POSITIONS", enabled: true, intervalHours: 168, maxCostUsd: 1.5, lastError: "Échec du dernier passage" } });
}, 120_000);

afterAll(async () => {
  await base.fermer();
});

describe("lire_publications_seo", () => {
  it("vue publications : statut, titre de l'article, erreur", async () => {
    const d = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha }, base.contexte());
    expect(d.publications?.elements).toHaveLength(1);
    expect(d.publications?.elements[0]).toMatchObject({ titre: "Article publié", statut: "VERIFIED" });
    const tous = await donneesDe<Sortie>(lirePublicationsSeo, entrees, base.contexte());
    expect(tous.publications?.total).toBe(2);
    const filtre = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, statut: "NEEDS_REVIEW" }, base.contexte());
    expect(filtre.publications?.elements[0].erreur).toBe("Article modifié dans WordPress");
  });

  it("vue observations : version en ligne et constats en échec, sans jeton ni instantané", async () => {
    const d = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "observations" }, base.contexte());
    expect(d.observations?.total).toBe(2);
    const reg = d.observations?.elements.find((o) => o.etat === "REGRESSION");
    expect(reg).toMatchObject({ bonneVersionEnLigne: false, constatsEnEchec: 1, commit: "a".repeat(12) });
    expect(reg?.premiersEchecs[0]).toMatchObject({ controle: "PAGE_STATUS" });
    const attente = d.observations?.elements.find((o) => o.etat === "WAITING");
    expect(attente?.bonneVersionEnLigne).toBeNull();
    const l = await lancerComplet(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "observations" }, base.contexte());
    expect(l.texteModele).not.toContain(JETON);
    expect(l.texteModele).not.toContain("xxxxxxxxxx");
  });

  it("vue resultats : avant / après, ignore le jeton stocké pendant la mesure", async () => {
    const d = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "resultats" }, base.contexte());
    expect(d.mesures?.total).toBe(2);
    const m = d.mesures?.elements.find((x) => x.verdict === "BENEFIT");
    expect(m).toMatchObject({ recommandation: "Réécrire la page tarifs", avant: { clics: 100 }, apres: { clics: 130 }, variationClicsPct: 0.3 });
    expect(d.mesures?.elements.find((x) => x.verdict === null)?.avant.clics).toBeNull();
    expect(d.preuves?.elements[0]).toMatchObject({ recommandation: "Réécrire la page tarifs", eligible: true });
    const l = await lancerComplet(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "resultats" }, base.contexte());
    expect(l.texteModele).not.toContain(JETON);
    expect(l.texteModele).not.toContain("FAITS-BRUTS");
  });

  it("vue objectifs : objectifs et faits périmés", async () => {
    const d = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "objectifs" }, base.contexte());
    expect(d.objectifs?.total).toBe(2);
    expect(d.objectifs?.elements[0]).toMatchObject({ nom: "Demandes de devis", actif: true });
    expect(d.faits?.total).toBe(2);
    expect(d.faits?.perimes).toBe(1);
    expect(d.faits?.elements.find((f) => f.enonce === "Tarif ancien")?.perime).toBe(true);
  });

  it("vue collectes : file et planification sans jeton, clé ni charge utile", async () => {
    const d = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "collectes" }, base.contexte());
    expect(d.collectes?.total).toBe(2);
    expect(d.parStatut).toEqual({ FAILED: 1, QUEUED: 1 });
    expect(d.collectes?.elements.find((c) => c.statut === "FAILED")?.erreur).toBe("Quota dépassé");
    expect(d.planifications?.elements[0]).toMatchObject({ type: "POSITIONS", active: true, derniereErreur: "Échec du dernier passage" });
    const l = await lancerComplet(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "collectes" }, base.contexte());
    for (const secret of [JETON, CLE, "PAYLOAD-BRUT", "RESULTAT-BRUT"]) expect(l.texteModele).not.toContain(secret);
    const f = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "collectes", statut: "QUEUED" }, base.contexte());
    expect(f.collectes?.total).toBe(1);
  });

  it("n'expose pas l'empreinte de contenu des publications", async () => {
    const l = await lancerComplet(lirePublicationsSeo, { ...entrees, siteId: alpha }, base.contexte());
    expect(l.texteModele).not.toContain("HASH-PRIVE");
  });

  it("répond vide pour un site sans donnée, quelle que soit la vue", async () => {
    for (const vue of ["publications", "observations", "resultats", "objectifs", "collectes"]) {
      const d = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: vide, vue }, base.contexte());
      expect(d.vue).toBe(vue);
    }
    const o = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: vide, vue: "observations" }, base.contexte());
    expect(o.observations?.total).toBe(0);
  });

  it("refuse un site inconnu et respecte le site de la conversation", async () => {
    expect((await echecDe(lirePublicationsSeo, { ...entrees, siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
    const b = await donneesDe<Sortie>(lirePublicationsSeo, entrees, base.contexte({ siteId: beta }));
    expect(b.publications?.elements.map((p) => p.titre)).toEqual(["Article Beta"]);
    const o = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, vue: "observations" }, base.contexte({ siteId: beta }));
    expect(o.observations?.total).toBe(0);
    const g = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, vue: "objectifs" }, base.contexte({ siteId: beta }));
    expect(g.objectifs?.total).toBe(0);
  });

  it("borne les listes et la période", async () => {
    const d = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "observations", limite: 1 }, base.contexte());
    expect(d.observations).toMatchObject({ total: 2, affiches: 1, tronque: true });
    const court = await donneesDe<Sortie>(lirePublicationsSeo, { ...entrees, siteId: alpha, vue: "observations", jours: 1 }, base.contexte());
    expect(court.observations?.total).toBe(1);
  });

  it("reste compact avec beaucoup de données, pour chaque vue", async () => {
    const p = base.prisma;
    const long = "z".repeat(600);
    await p.seoCollectionJob.createMany({ data: Array.from({ length: 40 }, () => ({ siteId: vide, kind: "POSITIONS", status: "FAILED", error: long, createdAt: ilYaJours(1) })) });
    await p.seoCollectionSchedule.createMany({ data: ["AUDIT", "SPEED", "BACKLINKS", "AI_VISIBILITY", "PAGE_PROBE"].map((kind) => ({ siteId: vide, kind, lastError: long })) });
    await p.seoDeploymentObservation.createMany({
      data: Array.from({ length: 40 }, (_, i) => ({ siteId: vide, repo: "org/" + long.slice(0, 100), commitSha: "d".repeat(40), runId: `v${i}`, runUrl: "https://github.test/" + long, state: "REGRESSION", report: JSON.stringify({ findings: Array.from({ length: 6 }, () => ({ check: "PAGE_STATUS", url: "https://x.test/" + long, ok: false, message: long })) }), createdAt: ilYaJours(1) })),
    });
    await p.seoBusinessFact.createMany({ data: Array.from({ length: 40 }, () => ({ siteId: vide, kind: "OFFER", statement: long, source: long, reviewAt: ilYaJours(1) })) });
    await p.seoBusinessGoal.createMany({ data: Array.from({ length: 40 }, () => ({ siteId: vide, name: long, metric: "LEADS", pagePath: long })) });
    for (const vue of ["observations", "objectifs", "collectes"]) {
      const l = await lancerComplet(lirePublicationsSeo, { ...entrees, siteId: vide, vue, limite: 20 }, base.contexte());
      expect(l.texteModele.length, vue).toBeLessThan(12_000);
    }
  });
});
