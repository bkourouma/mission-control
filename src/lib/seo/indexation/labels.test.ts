import { describe, expect, it } from "vitest";
import { EXCLUSION_CHECKS, exclusionCauseOf, exclusionChecksFor, exclusionExplanation, homeExclusionBanner, homeExclusionCardText } from "./labels";
import { summarizeIndexation, type PageIndexationStatus } from "./status";

const NOW = new Date("2026-12-05T14:00:00.000Z");
const BASE = {
  url: "https://exemple.ci/",
  version: "GOOGLE_INDEXED_SNAPSHOT",
  verdict: "NEUTRAL",
  coverageState: "Explorée, actuellement non indexée",
  robotsTxtState: "ALLOWED",
  indexingState: "INDEXING_ALLOWED",
  lastCrawlTime: "2026-10-16T10:39:15Z",
  pageFetchState: "SUCCESSFUL",
  googleCanonical: "https://exemple.ci/",
  userCanonical: "https://exemple.ci/",
};
const statusOf = (over: Record<string, unknown>) =>
  summarizeIndexation({ siteId: "s1", domain: "exemple.ci", now: NOW, inspections: [{ result: JSON.stringify({ ...BASE, ...over }), finishedAt: "2026-12-05T12:00:00.000Z" }] });
const home = (over: Record<string, unknown>): PageIndexationStatus => statusOf(over).home;
const banner = (over: Record<string, unknown>) => homeExclusionBanner(statusOf(over))!;

describe("cause de l'exclusion (ordre de priorité)", () => {
  it("noindex avant robots.txt, robots.txt avant erreur de lecture, erreur avant canonique", () => {
    expect(exclusionCauseOf(home({ indexingState: "BLOCKED_BY_META_TAG", robotsTxtState: "DISALLOWED" }))).toBe("noindex");
    expect(exclusionCauseOf(home({ robotsTxtState: "DISALLOWED", pageFetchState: "NOT_FOUND" }))).toBe("robots");
    expect(exclusionCauseOf(home({ pageFetchState: "SERVER_ERROR", googleCanonical: "https://autre.ci/" }))).toBe("fetch_error");
    expect(exclusionCauseOf(home({ googleCanonical: "https://autre.ci/" }))).toBe("canonical");
    expect(exclusionCauseOf(home({}))).toBe("not_indexed");
  });
  it("les trois signaux de robots.txt sont reconnus", () => {
    expect(exclusionCauseOf(home({ robotsTxtState: "DISALLOWED" }))).toBe("robots");
    expect(exclusionCauseOf(home({ indexingState: "BLOCKED_BY_ROBOTS_TXT" }))).toBe("robots");
    expect(exclusionCauseOf(home({ pageFetchState: "BLOCKED_ROBOTS_TXT" }))).toBe("robots");
  });
  it("une erreur interne de Google n'est pas une erreur de la page", () => {
    expect(exclusionCauseOf(home({ pageFetchState: "INTERNAL_CRAWL_ERROR" }))).toBe("not_indexed");
  });
});

describe("explication et vérifications selon la cause", () => {
  it("noindex (balise) : le dire, première vérification = retirer le « noindex »", () => {
    const b = banner({ indexingState: "BLOCKED_BY_META_TAG", coverageState: "Exclue par la balise « noindex »" });
    expect(b.cause).toBe("noindex");
    expect(b.meaning).toContain("La page d’accueil demande elle-même à ne pas être indexée");
    expect(b.meaning).toContain("balise dans le code de la page");
    expect(b.meaning).not.toContain("a exploré");
    expect(b.checks[0]).toContain("Retirer la consigne « noindex » de la page d’accueil");
  });
  it("noindex (en-tête HTTP)", () => {
    expect(exclusionExplanation(home({ indexingState: "BLOCKED_BY_HTTP_HEADER" }))).toContain("en-tête HTTP envoyé par le serveur");
  });
  it("robots.txt : le dire, première vérification = autoriser la page dans robots.txt", () => {
    const b = banner({ robotsTxtState: "DISALLOWED" });
    expect(b.meaning).toContain("Le fichier robots.txt du site interdit à Google de lire la page d’accueil");
    expect(b.checks[0]).toContain("Autoriser la page d’accueil dans le fichier robots.txt");
  });
  it("erreur de lecture : libellé français, première vérification = corriger l'erreur", () => {
    const b = banner({ pageFetchState: "NOT_FOUND" });
    expect(b.meaning).toContain("Google n’a pas pu lire la page d’accueil : Page introuvable (erreur 404).");
    expect(b.checks[0]).toContain("Corriger l’erreur « Page introuvable (erreur 404) »");
    for (const state of ["SOFT_404", "SERVER_ERROR", "REDIRECT_ERROR", "ACCESS_DENIED", "ACCESS_FORBIDDEN", "BLOCKED_4XX"])
      expect(exclusionCauseOf(home({ pageFetchState: state }))).toBe("fetch_error");
  });
  it("autre adresse de référence : la page est vue comme un double, première vérification = canonique ou redirection", () => {
    const b = banner({ googleCanonical: "https://www.exemple.ci/accueil" });
    expect(b.meaning).toContain("Google considère la page d’accueil comme un double de https://www.exemple.ci/accueil");
    expect(b.checks[0]).toContain("Corriger l’adresse de référence (balise canonique) ou la redirection");
  });
  it("explorée non indexée : explication actuelle et vérifications par défaut", () => {
    const b = banner({});
    expect(b.cause).toBe("not_indexed");
    expect(b.meaning).toContain("Google a exploré la page d’accueil mais ne l’a pas ajoutée à son index.");
    expect(b.checks).toEqual(EXCLUSION_CHECKS);
  });
  it("aucun passage du robot connu : ne pas affirmer que Google a exploré la page", () => {
    const b = banner({ lastCrawlTime: null, coverageState: "Détectée, actuellement non indexée" });
    expect(b.meaning).not.toContain("a exploré");
    expect(b.meaning).toContain("aucun passage de son robot n’est connu");
  });
  it("la conséquence porte sur la page d'accueil, pas sur tout le site", () => {
    const b = banner({});
    expect(b.meaning).toContain("la page d’accueil ne peut pas apparaître dans les résultats de Google");
    expect(b.meaning).toContain("recherches sur le nom du site");
    expect(b.meaning).not.toContain("le site ne peut pas apparaître");
  });
  it("page autre que l'accueil : « cette page »", () => {
    const page = { ...home({ robotsTxtState: "DISALLOWED" }), isHome: false };
    expect(exclusionChecksFor(page)[0]).toContain("Autoriser cette page dans le fichier robots.txt");
  });
});

describe("carte de la page Projets", () => {
  it("vérification courte selon la cause, conséquence limitée à l'accueil", () => {
    expect(homeExclusionCardText(statusOf({ indexingState: "BLOCKED_BY_META_TAG" }))?.checks).toContain("retirer la consigne « noindex »");
    expect(homeExclusionCardText(statusOf({ robotsTxtState: "DISALLOWED" }))?.checks).toContain("autoriser la page dans robots.txt");
    expect(homeExclusionCardText(statusOf({ pageFetchState: "SERVER_ERROR" }))?.checks).toContain("corriger l’erreur « Erreur du serveur (5xx) »");
    expect(homeExclusionCardText(statusOf({ googleCanonical: "https://autre.ci/" }))?.checks).toContain("balise canonique ou la redirection");
    const card = homeExclusionCardText(statusOf({}))!;
    expect(card.detail).toContain("La page d’accueil ne peut pas apparaître dans Google");
    expect(card.checks).toContain("demande d’indexation dans Search Console");
  });
});
