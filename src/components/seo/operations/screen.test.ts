import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OperationsScreen, automaticInspectionText } from "./screen";

const texteRendu = (html: string) => html.replace(/<[^>]+>/g, " ");
const CODE_BRUT = /\b[A-Z0-9]+_[A-Z0-9_]+\b/;
const iso = "2026-12-01T10:00:00.000Z";

const donnees = {
  site: { id: "s1", name: "Site", domain: "exemple.fr" },
  readiness: { technology: "NEXTJS", checkedAt: iso, blockers: JSON.stringify(["Jeton GitHub de lecture absent"]), connections: JSON.stringify({ cms: "WORDPRESS", etat: "REPO_NOT_LINKED" }) },
  capabilities: [{ capability: "CODE", enabled: true }],
  facts: [], goals: [{ id: "g1", name: "Objectif", metric: "QUALIFIED_LEADS", targetValue: 3 }],
  documents: [{ id: "d1", title: "Brouillon", wpStatus: "draft" }],
  publications: [{ id: "p1", postId: 7, status: "NEEDS_REVIEW", error: "WORKFLOW_FAILED" }],
  robots: [],
  indexationCoverage: [{ url: "https://exemple.fr/", path: "/", indexedVerdict: "PASS", auditStatus: 200, botCount: 1, signals: ["JAVASCRIPT_ADDED_NOINDEX"], limitations: ["GSC_INVENTORY_UNAVAILABLE"] }],
  businessSources: [{ id: "b1", metric: "FORM_SUBMISSIONS", kind: "WEBHOOK", state: "NOT_CONFIGURED", definition: "d", enabled: true, eventName: "envoi", reviewAt: iso, lastError: "BUSINESS_SOURCE_STALE" }],
  editorialPlans: [{ id: "e1", keyword: "mot", action: "INTERNAL_LINKS", expiresAt: iso, targetUrl: null, sourceUrls: "[]", redirects: "[]", evidence: JSON.stringify({ source: "SEARCH_CONSOLE" }) }],
  policy: { active: false, paused: false, mergeActive: false, inactiveReason: "REPO_NOT_LINKED", mergeInactiveReason: "REPO_NOT_LINKED" },
  pageWatch: { total: 0, claimedToday: 0, dailyLimit: 10, pages: [] },
  diagnostics: [{ id: "r1", title: "Reco", diagnosis: { status: "SINGLE_HYPOTHESIS", confidence: 0.5, evidence: ["PAGE_FETCH_FAILED"], missing: [] }, hypotheses: ["DEMAND_OR_INDEXATION"], business: [], conflicts: [] }],
  collections: [{ id: "c1", kind: "URL_INSPECTION", status: "FAILED", stage: "MODEL_UNAVAILABLE", error: "QUOTA_EXHAUSTED", result: JSON.stringify({ etat: "SUCCESS", motif: "TOO_EARLY" }), createdAt: iso, finishedAt: null }],
  schedules: [{ id: "sc1", kind: "SEO_AUDIT", enabled: true, intervalHours: 168, lastError: "QUOTA_EXHAUSTED" }],
  evidence: [{ id: "ev1", source: "SEARCH_CONSOLE", eligible: true, observedAt: iso, expiresAt: iso, confidence: 0.5, hypothesis: "RANKING_OR_COMPETITION", facts: "{}", blockers: JSON.stringify(["REVIEW_EXPIRED"]), expectedImpact: "", successCriterion: "" }],
  outcomes: [{ id: "o1", horizonDays: 7, state: "NO_OBSERVED_EFFECT", measuredAt: iso, dueAt: iso, assessment: JSON.stringify({ verdict: "INSUFFICIENT_DATA" }), snapshot: null }],
  deployments: [{ id: "dp1", repo: "a/b", commitSha: "abcdef123456", state: "WORKFLOW_FAILED", report: JSON.stringify({ etat: "ROLLED_BACK" }) }],
  sources: [{ id: "sy1", source: "GA4", status: "SUCCESS", startedAt: iso, finishedAt: iso }, { id: "sy2", source: "GSC", status: "RETRYING", startedAt: iso, finishedAt: null }],
  metrics: { verified: 0, autonomousVerified: 0, reopenedByUser: 0, measurementsObtained: 0, cachedCollections: 0, failed: 0, rolledBack: 0, costPerVerifiedActionUsd: null, measurementNote: "Note." },
} as never;

describe("OperationsScreen : codes internes masqués", () => {
  const html = renderToStaticMarkup(createElement(OperationsScreen, { sites: [{ id: "s1", name: "Site" }], initialData: donnees }));
  const texte = texteRendu(html);
  it("aucun code MAJUSCULES_AVEC_TIRET_BAS dans le texte ni les attributs", () => {
    expect(texte).not.toMatch(CODE_BRUT);
    expect(html.replace(/ (?:class|id|name|value|for|key|type)="[^"]*"/g, "")).not.toMatch(CODE_BRUT);
  });
  it("ni SUCCESS ni GA4 / GSC bruts", () => {
    expect(texte).not.toMatch(/\bSUCCESS\b|\bGA4\b|\bGSC\b|\bFAILED\b|\bRETRYING\b/);
  });
  it("affiche les libellés français", () => {
    expect(texte).toContain("Autonomie suspendue");
    expect(texte).toContain("Dépôt non relié");
    expect(texte).toContain("Google Analytics · Réussie");
    expect(texte).toContain("Search Console · Nouvelle tentative prévue");
    expect(texte).toContain("Échouée");
    expect(texte).toContain("Next.js");
  });
});

describe("OperationsScreen : résultat de configuration", () => {
  it("affiche tel quel un jeton contenant des majuscules et des tirets bas", () => {
    const jeton = "Ab3-S6YG_PDI_xY";
    const resultat = { source: { id: "b1", eventName: "LEAD_FORM", status: "SUCCESS" }, token: jeton };
    const html = renderToStaticMarkup(createElement(OperationsScreen, { sites: [{ id: "s1", name: "Site" }], initialData: donnees, initialBusinessResult: resultat }));
    expect(html).toContain(jeton);
    expect(html).toContain("LEAD_FORM");
    expect(html).toContain("SUCCESS");
  });
});

describe("OperationsScreen : indexation présentée en clair", () => {
  const inspection = {
    url: "https://exemple.fr/",
    observedAt: "2026-12-05T12:32:38.000Z",
    version: "GOOGLE_INDEXED_SNAPSHOT",
    verdict: "NEUTRAL",
    coverageState: "Explorée, actuellement non indexée",
    robotsTxtState: "ALLOWED",
    indexingState: "INDEXING_ALLOWED",
    lastCrawlTime: "2026-10-16T10:39:15Z",
    pageFetchState: "SUCCESSFUL",
    googleCanonical: "https://exemple.fr/accueil",
    userCanonical: "https://exemple.fr/",
  };
  const avecInspection = {
    ...(donnees as Record<string, unknown>),
    collections: [{ id: "c2", kind: "URL_INSPECTION", status: "DONE", stage: "MEASURED", error: null, result: JSON.stringify(inspection), createdAt: iso, finishedAt: iso }],
    indexationCoverage: [
      {
        url: "https://exemple.fr/",
        path: "/",
        indexedVerdict: "NEUTRAL",
        indexedReason: "Explorée, actuellement non indexée",
        googleCanonical: "https://exemple.fr/",
        userCanonical: "https://exemple.fr/",
        indexedCrawlAt: "2026-10-16T10:39:15.000Z",
        inspectionAt: "2026-12-05T12:32:40.000Z",
        botLastAt: null,
        botCount: 0,
        auditStatus: 200,
        auditAt: "2026-12-04T10:00:00.000Z",
        auditNoindex: false,
        signals: ["AUDIT_STALE"],
        limitations: ["Croisement par chemin du même site."],
      },
    ],
  } as never;
  const html = renderToStaticMarkup(createElement(OperationsScreen, { sites: [{ id: "s1", name: "Site" }], initialSiteId: "s1", initialData: avecInspection }));
  const texte = texteRendu(html).replace(/&#x27;/g, "'").replace(/\s+/g, " ");
  // Texte hors des blocs « Données brutes » (repliés) : aucun code interne.
  const horsBrut = texteRendu(html.replace(/<details><summary[^>]*>Données brutes<\/summary>[\s\S]*?<\/details>/g, "")).replace(/\s+/g, " ");

  it("résultat d'inspection : libellés français, dates formatées, canonique comparée", () => {
    expect(texte).toContain("État dans Google Exclue de l’index");
    expect(texte).toContain("Raison donnée par Google Explorée, actuellement non indexée");
    expect(texte).toContain("Dernier passage du robot de Google 16 oct. 2026");
    expect(texte).toContain("Inspection du 5 déc. 2026");
    expect(texte).toContain("Lecture de la page par Google Page récupérée sans erreur");
    expect(texte).toContain("Exploration autorisée par robots.txt");
    expect(texte).toContain("Indexation autorisée par la page");
    expect(texte).toContain("Google a retenu https://exemple.fr/accueil comme adresse de référence (canonique), et non la vôtre : https://exemple.fr/.");
  });

  it("signaux et limites en clair, dates de la couverture formatées", () => {
    expect(texte).toContain("Raison donnée par Google : Explorée, actuellement non indexée");
    expect(texte).toContain("Points d’attention");
    expect(texte).toContain("Audit trop ancien");
    expect(texte).toContain("Inspection Search Console : 5 déc. 2026");
    expect(texte).toContain("Dernier passage du robot de Google (selon Search Console) : 16 oct. 2026");
    expect(texte).toContain("Google a retenu la même adresse de référence (canonique) que la vôtre : https://exemple.fr/.");
    expect(html).toContain('id="indexation"');
  });

  it("le JSON reste accessible dans des blocs « Données brutes » repliés, et rien d'autre ne montre de code brut", () => {
    expect(html.match(/<details><summary[^>]*>Données brutes<\/summary>/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("GOOGLE_INDEXED_SNAPSHOT");
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(horsBrut).not.toMatch(CODE_BRUT);
    expect(horsBrut).not.toContain("INDEXING_ALLOWED");
  });

  it("sans Search Console reliée, invite à relier une propriété pour la revérification automatique", () => {
    expect(texte).toContain("Reliez une propriété Search Console au site : l’accueil et les pages importantes seront alors revérifiés automatiquement chaque semaine.");
  });

  it("avec Search Console reliée, annonce la revérification hebdomadaire et la prochaine vérification de l'accueil", () => {
    const relie = { ...(avecInspection as Record<string, unknown>), site: { id: "s1", name: "Site", domain: "exemple.fr", searchConsoleLinked: true } } as never;
    const rendu = texteRendu(renderToStaticMarkup(createElement(OperationsScreen, { sites: [{ id: "s1", name: "Site" }], initialSiteId: "s1", initialData: relie })));
    expect(rendu.replace(/\s+/g, " ")).toContain("L’accueil et les pages importantes sont revérifiés automatiquement chaque semaine dans Search Console. Prochaine vérification de l’accueil :");
  });
});

describe("automaticInspectionText", () => {
  const now = new Date("2026-12-06T09:00:00.000Z");
  it("date de la prochaine vérification : 7 jours après la dernière inspection de l'accueil", () => {
    expect(automaticInspectionText({ searchConsoleLinked: true, homeInspectedAt: "2026-12-05T12:32:40.000Z", now })).toBe(
      "L’accueil et les pages importantes sont revérifiés automatiquement chaque semaine dans Search Console. Prochaine vérification de l’accueil : vers le 12 déc. 2026.",
    );
  });
  it("accueil jamais inspecté ou inspection trop ancienne : au prochain passage", () => {
    for (const homeInspectedAt of [null, "2026-11-20T10:00:00.000Z"]) {
      expect(automaticInspectionText({ searchConsoleLinked: true, homeInspectedAt, now })).toContain(
        "Prochaine vérification de l’accueil : au prochain passage automatique (dans l’heure).",
      );
    }
  });
  it("sans propriété reliée, aucune date n'est promise", () => {
    const out = automaticInspectionText({ searchConsoleLinked: false, homeInspectedAt: "2026-12-05T12:32:40.000Z", now });
    expect(out).toContain("Reliez une propriété Search Console");
    expect(out).not.toContain("Prochaine vérification");
  });
});
