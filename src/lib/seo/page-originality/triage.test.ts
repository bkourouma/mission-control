import { describe, expect, it } from "vitest";
import type { PageOriginalityItem } from "./types";
import {
  areTechnicalTwins,
  buildOriginalityIssues,
  categorizeIssue,
  isOriginalityIssue,
  normalizeUrlForComparison,
} from "./triage";

describe("triage - normalisation et détection technique", () => {
  it("normalise correctement les URLs en ignorant le protocole, le slash final et www", () => {
    expect(normalizeUrlForComparison("https://example.com/services/")).toBe("example.com/services");
    expect(normalizeUrlForComparison("http://www.example.com/services")).toBe("example.com/services");
    expect(normalizeUrlForComparison("https://example.com/")).toBe("example.com");
  });

  it("reconnaît deux URLs jumelles techniques", () => {
    expect(areTechnicalTwins("https://example.com/contact", "https://example.com/contact/")).toBe(true);
    expect(areTechnicalTwins("http://www.example.com/blog", "https://example.com/blog")).toBe(true);
    expect(areTechnicalTwins("https://example.com/page-a", "https://example.com/page-b")).toBe(false);
  });
});

describe("triage - catégorisation des problèmes", () => {
  it("classe en SITEMAP_ARTIFACT et auto-écarte une page avec readError", () => {
    const item: PageOriginalityItem = {
      id: "p1",
      url: "https://example.com/broken",
      title: null,
      wordCount: 0,
      score: null,
      level: null,
      duplicates: [],
      readError: "Code HTTP 404",
    };

    const diag = categorizeIssue(item);
    expect(diag.category).toBe("SITEMAP_ARTIFACT");
    expect(diag.autoDismissed).toBe(true);
    expect(diag.aiDiagnosis).toContain("404");
  });

  it("classe en TECHNICAL_TWIN et auto-écarte une page en doublon d'URL miroir", () => {
    const item: PageOriginalityItem = {
      id: "p2",
      url: "https://example.com/services/",
      title: "Services",
      wordCount: 500,
      score: 0,
      level: "low",
      duplicates: [
        {
          kind: "PAGE",
          url: "https://example.com/services",
          documentId: null,
          label: "Services",
          sharedWordCount: 500,
          ratio: 1,
        },
      ],
      readError: null,
    };

    const diag = categorizeIssue(item);
    expect(diag.category).toBe("TECHNICAL_TWIN");
    expect(diag.autoDismissed).toBe(true);
    expect(diag.fixSnippet).toContain('rel="canonical"');
  });

  it("classe en BOILERPLATE et auto-écarte une page courte polluée par le footer", () => {
    const item: PageOriginalityItem = {
      id: "p3",
      url: "https://example.com/mentions",
      title: "Mentions",
      wordCount: 120,
      score: 55,
      level: "low",
      duplicates: [
        {
          kind: "PAGE",
          url: "https://example.com/accueil",
          documentId: null,
          label: "Accueil",
          sharedWordCount: 60,
          ratio: 0.5,
        },
      ],
      readError: null,
    };

    const diag = categorizeIssue(item);
    expect(diag.category).toBe("BOILERPLATE");
    expect(diag.autoDismissed).toBe(true);
    expect(diag.aiDiagnosis).toContain("Page courte");
  });

  it("classe en CONTENT_CLONE et garde EN ATTENTE un vrai doublon de contenu", () => {
    const item: PageOriginalityItem = {
      id: "p4",
      url: "https://example.com/expert-comptable-paris",
      title: "Comptable Paris",
      wordCount: 850,
      score: 42,
      level: "low",
      duplicates: [
        {
          kind: "DOCUMENT",
          url: null,
          documentId: "doc-123",
          label: "Article fiscalité",
          sharedWordCount: 400,
          ratio: 0.47,
        },
      ],
      readError: null,
    };

    const diag = categorizeIssue(item);
    expect(diag.category).toBe("CONTENT_CLONE");
    expect(diag.autoDismissed).toBe(false);
    expect(diag.fixActionHref).toContain("doc-123");
  });
});

describe("triage - sélection et statut", () => {
  it("détecte correctement si une page a un problème d'originalité", () => {
    expect(
      isOriginalityIssue({
        id: "p1",
        url: "https://example.com/ok",
        title: "Page OK",
        wordCount: 1000,
        score: 95,
        level: "good",
        duplicates: [],
        readError: null,
      }),
    ).toBe(false);

    expect(
      isOriginalityIssue({
        id: "p2",
        url: "https://example.com/bad",
        title: "Page Bad",
        wordCount: 1000,
        score: 45,
        level: "low",
        duplicates: [],
        readError: null,
      }),
    ).toBe(true);
  });

  it("gère les surcharges de statut de l'utilisateur (overrides)", () => {
    const items: PageOriginalityItem[] = [
      {
        id: "p1",
        url: "https://example.com/copie",
        title: "Copie",
        wordCount: 600,
        score: 40,
        level: "low",
        duplicates: [
          {
            kind: "PAGE",
            url: "https://example.com/autre",
            documentId: null,
            label: "Autre",
            sharedWordCount: 300,
            ratio: 0.5,
          },
        ],
        readError: null,
      },
    ];

    const issuesInitial = buildOriginalityIssues(items);
    expect(issuesInitial[0].status).toBe("PENDING");

    // L'utilisateur écarte manuellement
    const issuesDismissed = buildOriginalityIssues(items, { p1: "DISMISSED" });
    expect(issuesDismissed[0].status).toBe("DISMISSED");

    // L'utilisateur résout manuellement
    const issuesFixed = buildOriginalityIssues(items, { p1: "FIXED" });
    expect(issuesFixed[0].status).toBe("FIXED");
  });
});
