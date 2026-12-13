import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lireDocumentsRedaction, lireOriginalite } from "./redaction";
import { creerBaseTest, donneesDe, echecDe, ilYaJours, lancerComplet, type BaseTest } from "./test-utils";

interface Liste<T> {
  total: number;
  affiches: number;
  tronque: boolean;
  elements: T[];
}
interface Doc {
  id: string;
  titre: string | null;
  statut: string;
  nombreMots: number;
  originalite: { score: number; niveau: string; perime: boolean } | null;
}
interface SortieListe {
  documents: Liste<Doc>;
  parStatut: Record<string, number>;
  strategiesContenu: Liste<{ statut: string; sujets: number | null }> | null;
  planEditorial: { total: number; actifs: number; recents: unknown[] } | null;
}
interface SortieDetail {
  document: { titre: string; nombreMots: number; extraitTexte: string };
  originalite: { dernierPassage: { score: number; perime: boolean } | null; historique: unknown[] };
  versions: Liste<{ tailleCaracteres: number; extrait: string }>;
}
interface SortieOriginalite {
  dernierScan: { statut: string } | null;
  analyse: { pagesTotal: number; pagesNotees: number; pagesIllisibles: number; scoreMoyen: number; repartitionParNiveau: Record<string, number> } | null;
  pagesLesMoinsOriginales: Liste<{ adresse: string; score: number; doublons: number }>;
}

const docEntrees = { siteId: null, documentId: null, recherche: null, statut: null, type: null, limite: null };
const origEntrees = { siteId: null, niveau: null, limite: null };

let base: BaseTest;
let alpha: string;
let beta: string;
let vide: string;
let docA: string;

beforeAll(async () => {
  base = await creerBaseTest("redaction");
  const p = base.prisma;
  alpha = (await p.site.create({ data: { name: "Alpha", domain: "alpha.test", scopeValue: "alpha.test" } })).id;
  beta = (await p.site.create({ data: { name: "Beta", domain: "beta.test", scopeValue: "beta.test" } })).id;
  vide = (await p.site.create({ data: { name: "Vide", domain: "vide.test", scopeValue: "vide.test" } })).id;

  const a = await p.seoWritingDocument.create({ data: { siteId: alpha, siteDomain: "alpha.test", keyword: "plomberie lyon", title: "Guide plomberie", status: "IN_REVIEW", content: "<h1>Plomberie</h1><p>un deux trois quatre cinq</p>", updatedAt: ilYaJours(1) } });
  docA = a.id;
  await p.seoWritingDocument.create({ data: { siteId: alpha, siteDomain: "alpha.test", keyword: "chauffage", title: "Chauffage", status: "DRAFT", content: "<p>deux mots</p>", updatedAt: ilYaJours(2) } });
  await p.seoWritingDocument.create({ data: { siteId: beta, siteDomain: "beta.test", keyword: "secret-beta", title: "Document de Beta", status: "DRAFT", content: "<p>texte</p>" } });
  await p.seoOriginalityRun.create({ data: { documentId: docA, contentHash: "h1", score: 40, level: "low", report: "{\"secret\":\"RAPPORT-BRUT\"}", createdAt: ilYaJours(5) } });
  await p.seoOriginalityRun.create({ data: { documentId: docA, contentHash: "h2", score: 82, level: "good", report: "{}", createdAt: ilYaJours(3) } });
  await p.seoWritingVersion.create({ data: { documentId: docA, kind: "AI_GENERATION", label: "Génération", title: "v1", content: `<p>${"mot ".repeat(400)}</p>`, createdAt: ilYaJours(4) } });
  await p.seoWritingVersion.create({ data: { documentId: docA, kind: "MANUAL_SAVE", title: "v2", content: "<p>court</p>", createdAt: ilYaJours(3) } });
  await p.seoContentStrategy.create({ data: { siteId: alpha, seeds: "[\"plomberie\"]", locationCode: 2250, languageCode: "fr", status: "DONE", result: JSON.stringify({ seeds: [], topics: [{ id: "a" }, { id: "b" }], unassigned: [] }), costUsd: 0.12, completedAt: ilYaJours(1) } });
  await p.seoEditorialPlan.create({ data: { siteId: alpha, fingerprint: "fp1", action: "CREATE", keyword: "plomberie lyon", manifestPath: "x", expiresAt: new Date("2027-01-01T00:00:00Z") } });
  await p.seoEditorialPlan.create({ data: { siteId: alpha, fingerprint: "fp2", action: "MERGE", keyword: "vieux", manifestPath: "x", expiresAt: ilYaJours(10) } });

  const scan = await p.seoPageOriginalityScan.create({ data: { siteId: alpha, status: "DONE", origin: "sitemap", pagesPlanned: 4, pagesRead: 3, pagesScored: 3, startedAt: ilYaJours(2), finishedAt: ilYaJours(2) } });
  await p.seoPageOriginality.createMany({
    data: [
      { scanId: scan.id, url: "https://alpha.test/a", title: "A", wordCount: 300, score: 30, level: "low", duplicates: "[{\"u\":1},{\"u\":2}]" },
      { scanId: scan.id, url: "https://alpha.test/b", title: "B", wordCount: 500, score: 60, level: "watch" },
      { scanId: scan.id, url: "https://alpha.test/c", title: "C", wordCount: 800, score: 90, level: "good" },
      { scanId: scan.id, url: "https://alpha.test/d", title: null, score: null, readError: "illisible" },
    ],
  });
  await p.seoPageOriginalityScan.create({ data: { siteId: alpha, status: "RUNNING", origin: "audit", pagesPlanned: 10, startedAt: ilYaJours(0.1) } });
  await p.seoPageOriginalityScan.create({ data: { siteId: beta, status: "FAILED", origin: "audit", error: "Site injoignable" } });
}, 120_000);

afterAll(async () => {
  await base.fermer();
});

describe("lire_documents_redaction", () => {
  it("liste les documents avec le dernier score d'originalité et la synthèse du site", async () => {
    const d = await donneesDe<SortieListe>(lireDocumentsRedaction, { ...docEntrees, siteId: alpha }, base.contexte());
    expect(d.documents.total).toBe(2);
    const guide = d.documents.elements.find((x) => x.id === docA);
    expect(guide?.nombreMots).toBeGreaterThanOrEqual(6);
    expect(guide?.originalite?.score).toBe(82);
    expect(typeof guide?.originalite?.perime).toBe("boolean");
    expect(d.parStatut).toEqual({ IN_REVIEW: 1, DRAFT: 1 });
    expect(d.strategiesContenu?.elements[0]).toMatchObject({ statut: "DONE", sujets: 2 });
    expect(d.planEditorial).toMatchObject({ total: 2, actifs: 1 });
  });

  it("filtre par statut", async () => {
    const d = await donneesDe<SortieListe>(lireDocumentsRedaction, { ...docEntrees, siteId: alpha, statut: "IN_REVIEW" }, base.contexte());
    expect(d.documents.elements.map((x) => x.id)).toEqual([docA]);
  });

  it("recherche dans titre et mot-clé, renvoie id et siteId (pour supprimer_document_redaction)", async () => {
    const d = await donneesDe<SortieListe>(lireDocumentsRedaction, { ...docEntrees, siteId: alpha, recherche: "PLOMB" }, base.contexte());
    expect(d.documents.elements.map((x) => x.id)).toEqual([docA]);
    expect((d.documents.elements[0] as unknown as { siteId: string }).siteId).toBe(alpha);
  });

  it("détaille un document avec ses versions tronquées", async () => {
    const d = await donneesDe<SortieDetail>(lireDocumentsRedaction, { ...docEntrees, siteId: alpha, documentId: docA }, base.contexte());
    expect(d.versions.total).toBe(2);
    expect(d.versions.elements.every((v) => v.extrait.length <= 300)).toBe(true);
    expect(d.versions.elements.some((v) => v.tailleCaracteres > 1000)).toBe(true);
    expect(d.originalite.historique).toHaveLength(2);
    expect(d.originalite.dernierPassage?.score).toBe(82);
  });

  it("répond vide pour un site sans document", async () => {
    const d = await donneesDe<SortieListe>(lireDocumentsRedaction, { ...docEntrees, siteId: vide }, base.contexte());
    expect(d.documents.total).toBe(0);
    expect(d.strategiesContenu?.total).toBe(0);
  });

  it("refuse un site inconnu et un document d'un autre site", async () => {
    expect((await echecDe(lireDocumentsRedaction, { ...docEntrees, siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
    expect((await echecDe(lireDocumentsRedaction, { ...docEntrees, documentId: docA }, base.contexte({ siteId: beta }))).code).toBe("INTROUVABLE");
  });

  it("borne la liste et respecte le site de la conversation", async () => {
    const tous = await donneesDe<SortieListe>(lireDocumentsRedaction, { ...docEntrees, limite: 1 }, base.contexte());
    expect(tous.documents.total).toBe(3);
    expect(tous.documents.affiches).toBe(1);
    expect(tous.documents.tronque).toBe(true);
    const b = await donneesDe<SortieListe>(lireDocumentsRedaction, docEntrees, base.contexte({ siteId: beta }));
    expect(b.documents.total).toBe(1);
    expect(JSON.stringify(b)).not.toContain("plomberie");
  });

  it("n'expose pas le rapport d'originalité brut et reste compact", async () => {
    for (let i = 0; i < 25; i++) {
      await base.prisma.seoWritingDocument.create({ data: { siteId: alpha, siteDomain: "alpha.test", keyword: `mot ${i}`, title: "T".repeat(500), content: "<p>x</p>" } });
    }
    const l = await lancerComplet(lireDocumentsRedaction, { ...docEntrees, siteId: alpha, limite: 20 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
    expect(l.texteModele).not.toContain("RAPPORT-BRUT");
    const detail = await lancerComplet(lireDocumentsRedaction, { ...docEntrees, documentId: docA }, base.contexte());
    expect(detail.texteModele).not.toContain("RAPPORT-BRUT");
  });
});

describe("lire_originalite", () => {
  it("résume le dernier scan terminé et les pires pages", async () => {
    const d = await donneesDe<SortieOriginalite>(lireOriginalite, { ...origEntrees, siteId: alpha }, base.contexte());
    expect(d.dernierScan?.statut).toBe("RUNNING");
    expect(d.analyse).toMatchObject({ pagesTotal: 4, pagesNotees: 3, pagesIllisibles: 1, scoreMoyen: 60 });
    expect(d.analyse?.repartitionParNiveau).toEqual({ low: 1, watch: 1, good: 1 });
    expect(d.pagesLesMoinsOriginales.elements[0]).toMatchObject({ adresse: "https://alpha.test/a", score: 30, doublons: 2 });
  });

  it("filtre par niveau et borne", async () => {
    const d = await donneesDe<SortieOriginalite>(lireOriginalite, { siteId: alpha, niveau: "good", limite: 1 }, base.contexte());
    expect(d.pagesLesMoinsOriginales.total).toBe(1);
    const t = await donneesDe<SortieOriginalite>(lireOriginalite, { siteId: alpha, niveau: null, limite: 1 }, base.contexte());
    expect(t.pagesLesMoinsOriginales).toMatchObject({ total: 3, affiches: 1, tronque: true });
  });

  it("répond vide sans scan terminé", async () => {
    const d = await donneesDe<SortieOriginalite>(lireOriginalite, { ...origEntrees, siteId: vide }, base.contexte());
    expect(d.analyse).toBeNull();
    const b = await donneesDe<SortieOriginalite>(lireOriginalite, { ...origEntrees, siteId: beta }, base.contexte());
    expect(b.analyse).toBeNull();
    expect(b.dernierScan?.statut).toBe("FAILED");
  });

  it("refuse un site inconnu ou absent, et respecte le site de la conversation", async () => {
    expect((await echecDe(lireOriginalite, { ...origEntrees, siteId: "nope" }, base.contexte())).code).toBe("INTROUVABLE");
    expect((await echecDe(lireOriginalite, origEntrees, base.contexte())).code).toBe("ENTREES_INVALIDES");
    const b = await donneesDe<SortieOriginalite>(lireOriginalite, origEntrees, base.contexte({ siteId: beta }));
    expect(b.analyse).toBeNull();
  });

  it("reste compact avec beaucoup de pages", async () => {
    const scan = await base.prisma.seoPageOriginalityScan.create({ data: { siteId: vide, status: "DONE", origin: "sitemap", startedAt: ilYaJours(1), finishedAt: ilYaJours(1) } });
    await base.prisma.seoPageOriginality.createMany({
      data: Array.from({ length: 80 }, (_, i) => ({ scanId: scan.id, url: `https://vide.test/${"p".repeat(300)}${i}`, title: "t".repeat(400), wordCount: 100, score: i, level: "low" })),
    });
    const l = await lancerComplet(lireOriginalite, { siteId: vide, niveau: null, limite: 20 }, base.contexte());
    expect(l.texteModele.length).toBeLessThan(12_000);
  });
});
