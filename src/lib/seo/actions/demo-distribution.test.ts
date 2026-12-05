import { describe, expect, it, vi } from "vitest";

// Test pur : aucune base ne doit s'ouvrir.
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { technicalIdeaCandidates, linkIdeaCandidates, type AuditIssueInput } from "./generators-audit";
import { trackedKeywordWithoutDocumentIdeas } from "./generators-content";
import { lowCtrIdeas, strikingDistanceIdeas, type QueryStat } from "./generators-search";
import { compareIdeas } from "./ideas";
import type { IdeaCandidate } from "./idea-candidate";
import { computeOpportunity } from "./opportunity";
import { absolutePageUrl, type SeoIdeaDto } from "./types";

/**
 * Distribution des priorités et des scores sur un jeu « équivalent à la démonstration » : une dizaine de règles, un site de
 * 40 pages explorées, 60 000 impressions. Sert de garde-fou : les scores doivent s'étaler (plus de plateau à 90-96) et un
 * avertissement d'audit très répandu mais sans visite ne doit plus passer en tête.
 */

const SITE_IMPRESSIONS = 60_000;
const DOMAIN = "exemple.com";

const q = (query: string, impressions: number, clicks: number, position: number): QueryStat => ({ query, impressions, clicks, position, ctr: clicks / impressions });

const audit = (over: Partial<AuditIssueInput> & Pick<AuditIssueInput, "checkId" | "label" | "severity" | "pageCount">): AuditIssueInput => ({ count: over.pageCount, ...over });

function demoCandidates(): IdeaCandidate[] {
  const search = [
    ...strikingDistanceIdeas([q("terrain à vendre abidjan", 2760, 28, 9.2), q("maison à vendre cocody", 650, 7, 12.4), q("agence immobilière yopougon", 240, 2, 15.3)]),
    ...lowCtrIdeas([q("immobilier abidjan", 1500, 12, 3.1)]),
  ];
  const content = trackedKeywordWithoutDocumentIdeas(
    [
      { query: "appartement à louer", page: "/location", tags: [], volume: 1900, position: 21 },
      { query: "villa à vendre bingerville", page: "/villas", tags: [], volume: 450, position: 18 },
      { query: "location voiture abidjan", page: null, tags: [], volume: 600, position: null },
      { query: "gestion locative", page: null, tags: [], volume: 1200, position: null },
    ],
    [],
  );
  const technical = technicalIdeaCandidates({
    totalPages: 40,
    siteImpressions: SITE_IMPRESSIONS,
    issues: [
      audit({ checkId: "title-too-long", label: "Titres trop longs", severity: "WARNING", pageCount: 31, impressions: 300, clicks: 4 }),
      audit({ checkId: "mixed-content", label: "Contenu mixte", severity: "ERROR", pageCount: 3, impressions: 4_000, clicks: 90 }),
      audit({ checkId: "schema-invalid-a", label: "Données structurées invalides", severity: "ERROR", pageCount: 5, impressions: 2_400, clicks: 40 }),
      audit({ checkId: "schema-invalid-b", label: "Propriété obligatoire absente (données structurées)", severity: "ERROR", pageCount: 2, impressions: 800, clicks: 12 }),
      audit({ checkId: "schema-invalid-c", label: "Type de données structurées inconnu", severity: "ERROR", pageCount: 1, impressions: 90, clicks: 1 }),
      audit({ checkId: "meta-description-missing", label: "Descriptions manquantes", severity: "WARNING", pageCount: 12, impressions: 9_000, clicks: 150 }),
      audit({ checkId: "h1-missing", label: "H1 absents", severity: "WARNING", pageCount: 6, impressions: 0, clicks: 0 }),
      audit({ checkId: "image-alt-missing", label: "Images sans texte alternatif", severity: "NOTICE", pageCount: 38, impressions: 25_000, clicks: 400 }),
      audit({ checkId: "robots-blocks-important-page", label: "Page importante bloquée par robots.txt", severity: "ERROR", pageCount: 2, impressions: 0, clicks: 0 }),
      audit({ checkId: "robots-missing", label: "Fichier robots.txt absent", severity: "WARNING", pageCount: 0, count: 1, impressions: null, clicks: null }),
    ],
  });
  const links = linkIdeaCandidates({
    totalPages: 40,
    orphanCount: 4,
    orphanExamples: ["https://exemple.com/a"],
    weakPages: [{ url: "https://exemple.com/b", statusCode: 200, indexable: true, inlinks: 1, depth: 5, inSitemap: true }],
    brokenTargets: [{ url: "https://exemple.com/c", status: 404, linkCount: 3, sourceCount: 3, sourceExamples: ["https://exemple.com/"] }],
  });
  return [...search, ...content, ...technical, ...links];
}

/** Idée telle que la liste l'affiche : priorité de la candidate, score recalculé, adresse absolue. */
function toDto(c: IdeaCandidate, i: number): SeoIdeaDto {
  const opportunity = computeOpportunity({ rule: c.rule, page: c.page, rationale: c.rationale });
  return {
    id: `idea-${String(i).padStart(2, "0")}`,
    siteId: "s",
    type: c.type,
    source: c.source,
    page: c.page,
    keyword: c.keyword,
    title: c.title,
    rationale: c.rationale,
    priority: c.priority,
    status: "NEW",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    lastSeenAt: "2026-12-01T00:00:00.000Z",
    opportunityScore: opportunity.score,
    opportunity,
    rule: c.rule,
    pageUrl: absolutePageUrl(c.page, DOMAIN),
  };
}

const sorted = (): SeoIdeaDto[] => demoCandidates().map(toDto).sort(compareIdeas);

describe("distribution des idées sur un jeu équivalent à la démonstration", () => {
  const ideas = sorted();
  const first15 = ideas.slice(0, 15);

  it("aucune idée « Créer un contenu » n'a de page cible ; les idées avec page proposent d'optimiser", () => {
    const create = ideas.filter((i) => i.title.startsWith("Créer un contenu"));
    const optimize = ideas.filter((i) => i.title.startsWith("Optimiser la page"));
    expect(create.length).toBeGreaterThan(0);
    expect(optimize.length).toBeGreaterThan(0);
    for (const i of create) {
      expect(i.page).toBeNull();
      expect(i.pageUrl).toBeNull();
      expect(i.opportunity?.effort).toBe("large");
    }
    for (const i of optimize) {
      expect(i.page).not.toBeNull();
      expect(i.pageUrl).toMatch(/^https:\/\/exemple\.com\//);
      expect(i.opportunity?.effort).toBe("medium");
    }
  });

  it("« Titres trop longs » (31 pages sur 40, presque sans visite) n'est pas en priorité haute", () => {
    const titles = ideas.find((i) => i.title.startsWith("Corriger : Titres trop longs"));
    expect(titles).toBeDefined();
    expect(titles?.title).toBe("Corriger : Titres trop longs (31 pages)");
    expect(titles?.priority).toBe("low");
    expect(ideas.indexOf(titles!)).toBeGreaterThan(ideas.findLastIndex((i) => i.priority === "high"));
  });

  it("les erreurs qui touchent des pages visitées restent hautes, celles sans visites descendent", () => {
    const byTitle = (start: string) => ideas.find((i) => i.title.startsWith(start));
    expect(byTitle("Corriger : Contenu mixte")?.priority).toBe("high");
    expect(byTitle("Corriger : Données structurées invalides")?.priority).toBe("high");
    expect(byTitle("Corriger : Type de données structurées inconnu")?.priority).toBe("medium");
    expect(byTitle("Corriger : Fichier robots.txt absent")?.priority).toBe("medium");
  });

  it("les scores des 15 premières s'étalent d'au moins 25 points (plus de plateau)", () => {
    const scores = first15.map((i) => i.opportunityScore ?? 0);
    expect(Math.max(...scores) - Math.min(...scores)).toBeGreaterThanOrEqual(25);
    // Aucun score ne ressemble aux anciennes valeurs inventées (haute 72 à 96).
    expect(new Set(scores).size).toBeGreaterThan(6);
  });

  it("l'idée à ≈ 266 clics gagnables a un score nettement supérieur à celle à ≈ 62 clics", () => {
    const big = ideas.find((i) => i.keyword === "terrain à vendre abidjan")!;
    const small = ideas.find((i) => i.keyword === "maison à vendre cocody")!;
    expect(big.opportunity?.gainClicks).toBeGreaterThan(255);
    expect(big.opportunity?.gainClicks).toBeLessThan(275);
    expect(small.opportunity?.gainClicks).toBeGreaterThan(55);
    expect(small.opportunity?.gainClicks).toBeLessThan(70);
    expect(big.opportunityScore ?? 0).toBeGreaterThan((small.opportunityScore ?? 0) * 3);
  });

  it("« appartement à louer » (page /location, position 21) : effort moyen, gain faible", () => {
    const rent = ideas.find((i) => i.keyword === "appartement à louer")!;
    expect(rent.title).toBe("Optimiser la page /location pour « appartement à louer »");
    expect(rent.rule).toBe("tracked-keyword-without-document");
    expect(rent.opportunity?.effort).toBe("medium");
    expect(rent.opportunityScore ?? 0).toBeLessThan(40);
  });

  it("un contrôle qui supprime la visibilité (robots.txt bloque une page importante, 0 impression) reste en haute", () => {
    const blocked = ideas.find((i) => i.title.startsWith("Corriger : Page importante bloquée par robots.txt"));
    expect(blocked).toBeDefined();
    expect(blocked?.priority).toBe("high");
    expect(ideas.indexOf(blocked!)).toBeLessThanOrEqual(ideas.findLastIndex((i) => i.priority === "high"));
  });

  it("le tri place toutes les idées hautes avant les moyennes, puis les basses", () => {
    const rank = { high: 0, medium: 1, low: 2 } as const;
    const ranks = ideas.map((i) => rank[i.priority]);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
  });
});
