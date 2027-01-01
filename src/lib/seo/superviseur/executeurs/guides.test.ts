import { describe, expect, it } from "vitest";
import type { Recommendation } from "../types";
import { buildManualGuide, renderGuide } from "./guides";
import type { ExecSite } from "./types";

function rec(patch: Partial<Recommendation> = {}): Recommendation {
  return {
    id: "r1",
    siteId: "s1",
    source: "SUPERVISOR",
    sourceRef: null,
    fingerprint: "f",
    title: "Action",
    detail: "",
    rationale: "",
    pageUrl: null,
    priority: "MEDIUM",
    effort: "SMALL",
    kind: "EXTERNAL_MANUAL",
    status: "IN_PROGRESS",
    claudeRunId: null,
    prUrl: null,
    prNumber: null,
    prState: null,
    ciState: null,
    integrationState: null,
    previewUrl: null,
    integrationBranch: null,
    integrationSha: null,
    dismissReason: null,
    lastError: null,
    seenCount: 1,
    firstSeenAt: new Date(0),
    lastSeenAt: new Date(0),
    decidedAt: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    ...patch,
  };
}

function site(patch: Partial<ExecSite> = {}): ExecSite {
  return { id: "s1", name: "Site", domain: "exemple.fr", umamiWebsiteId: null, gscProperty: "sc-domain:exemple.fr", archivedAt: null, ...patch };
}

describe("buildManualGuide : catégories", () => {
  it.each([
    ["SITEMAP_GSC", "Soumettre le sitemap à Google", ""],
    ["INDEXATION_URL", "Demander l'indexation de la page", ""],
    ["FICHE_GOOGLE", "Compléter la fiche d'établissement", ""],
    ["FICHE_GOOGLE", "Mettre à jour Google Business Profile", ""],
    ["BING", "Configurer Bing Webmaster Tools", ""],
    ["BING", "Soumettre le sitemap", "à faire aussi dans Bing"],
    ["ANNUAIRE_LIEN", "Inscrire le site dans un annuaire", ""],
    ["ANNUAIRE_LIEN", "Obtenir des backlinks", ""],
    ["GENERIQUE", "Revoir la stratégie éditoriale", ""],
  ])("reconnaît %s (%s)", (categorie, title, detail) => {
    expect(buildManualGuide(rec({ title, detail }), site()).category).toBe(categorie);
  });

  it("ignore accents et casse", () => {
    expect(buildManualGuide(rec({ title: "DEMANDE D'INDEXATION", detail: "" }), site()).category).toBe("INDEXATION_URL");
    expect(buildManualGuide(rec({ title: "Fiche d’établissement", detail: "" }), site()).category).toBe("GENERIQUE");
    expect(buildManualGuide(rec({ title: "FICHE D'ÉTABLISSEMENT", detail: "" }), site()).category).toBe("FICHE_GOOGLE");
  });
});

describe("buildManualGuide : étapes et liens", () => {
  const categories = ["Soumettre le sitemap", "Demander l'indexation", "Fiche Google à corriger", "Bing", "Annuaire", "Autre chose"];

  it("donne 3 à 6 étapes, finit par le rappel, et n'utilise que des URL https", () => {
    for (const title of categories) {
      for (const g of [site(), site({ gscProperty: null })]) {
        const guide = buildManualGuide(rec({ title, pageUrl: "https://exemple.fr/a b?x=1&y=é" }), g);
        expect(guide.steps.length).toBeGreaterThanOrEqual(3);
        expect(guide.steps.length).toBeLessThanOrEqual(6);
        expect(guide.steps[guide.steps.length - 1]!.text).toBe("Revenez ici et cliquez sur Marquer comme fait.");
        for (const s of guide.steps) {
          if (s.url) {
            expect(s.url.startsWith("https://")).toBe(true);
            expect(s.url).not.toMatch(/[\s<>"é]/);
          }
        }
      }
    }
  });

  it("sitemap avec propriété : lien Search Console encodé et sitemap probable", () => {
    const guide = buildManualGuide(rec({ title: "Soumettre le sitemap" }), site());
    expect(guide.steps[0]!.url).toBe("https://search.google.com/search-console/sitemaps?resource_id=sc-domain%3Aexemple.fr");
    expect(guide.steps.some((s) => s.url === "https://exemple.fr/sitemap.xml")).toBe(true);
    expect(guide.steps.some((s) => s.text.includes("choisissez la propriété"))).toBe(false);
  });

  it("sitemap sans propriété : lien générique et étape de choix de la propriété", () => {
    const guide = buildManualGuide(rec({ title: "Soumettre le sitemap" }), site({ gscProperty: null }));
    expect(guide.steps[0]!.url).toBe("https://search.google.com/search-console");
    expect(guide.steps.some((s) => s.text.includes("choisissez la propriété"))).toBe(true);
  });

  it("indexation avec pageUrl : lien d'inspection encodé", () => {
    const guide = buildManualGuide(rec({ title: "Demander l'indexation", pageUrl: "https://exemple.fr/page?a=1&b=2" }), site());
    expect(guide.steps[0]!.url).toBe(
      "https://search.google.com/search-console/inspect?resource_id=sc-domain%3Aexemple.fr&id=https%3A%2F%2Fexemple.fr%2Fpage%3Fa%3D1%26b%3D2",
    );
  });

  it("indexation sans pageUrl : page d'accueil de Search Console de la propriété", () => {
    const guide = buildManualGuide(rec({ title: "Demander l'indexation", pageUrl: null }), site());
    expect(guide.steps[0]!.url).toBe("https://search.google.com/search-console?resource_id=sc-domain%3Aexemple.fr");
    const sans = buildManualGuide(rec({ title: "Demander l'indexation", pageUrl: null }), site({ gscProperty: null }));
    expect(sans.steps[0]!.url).toBe("https://search.google.com/search-console");
  });

  it("fiche Google et Bing : liens directs", () => {
    expect(buildManualGuide(rec({ title: "Fiche Google" }), site()).steps[0]!.url).toBe("https://business.google.com/");
    expect(buildManualGuide(rec({ title: "Bing" }), site()).steps[0]!.url).toBe("https://www.bing.com/webmasters");
  });

  it("domaine saisi avec schéma ou chemin : le sitemap probable reste propre", () => {
    const guide = buildManualGuide(rec({ title: "Sitemap" }), site({ domain: "https://Exemple.fr/accueil/" }));
    expect(guide.steps.some((s) => s.url === "https://exemple.fr/sitemap.xml")).toBe(true);
  });

  it("repli générique : lien vers la page seulement si elle est en https", () => {
    expect(buildManualGuide(rec({ pageUrl: "http://exemple.fr/x" }), site()).steps.some((s) => s.url)).toBe(false);
    expect(buildManualGuide(rec({ pageUrl: "https://exemple.fr/x" }), site()).steps.some((s) => s.url === "https://exemple.fr/x")).toBe(true);
  });
});

describe("renderGuide", () => {
  it("numérote les étapes et ajoute une ligne de lien", () => {
    const lignes = renderGuide({ category: "GENERIQUE", title: "t", steps: [{ text: "A", url: "https://x.fr/" }, { text: "B" }] });
    expect(lignes).toEqual(["Étape 1 sur 2 : A", "→ lien : https://x.fr/", "Étape 2 sur 2 : B"]);
  });
});
