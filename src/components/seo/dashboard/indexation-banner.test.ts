import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { homeExclusionCardText } from "@/lib/seo/indexation/labels";
import { INDEXATION_STALE_DAYS, summarizeIndexation } from "@/lib/seo/indexation/status";
import { HomeIndexationBanner } from "./indexation-banner";
import { CardIndexationNotice, ProjectCard } from "./project-card";
import type { ProjectCard as ProjectCardData } from "@/lib/seo/dashboard-types";

const NOW = new Date("2026-12-05T14:00:00.000Z");
const STORED = {
  url: "https://exemple.ci/",
  observedAt: "2026-12-05T12:32:38.000Z",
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
const status = (data: unknown[] = [STORED], finishedAt = "2026-12-05T12:32:40.000Z") =>
  summarizeIndexation({ siteId: "site 1", domain: "exemple.ci", now: NOW, inspections: data.map((d) => ({ result: JSON.stringify(d), finishedAt })) });
const render = (s: ReturnType<typeof status>) => renderToStaticMarkup(createElement(HomeIndexationBanner, { status: s }));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("HomeIndexationBanner (vue d'ensemble)", () => {
  it("accueil exclu : bandeau critique, sens en clair, raison, dernier passage, vérifications et lien vers le détail", () => {
    const html = render(status());
    const t = text(html);
    expect(html).toContain('role="alert"');
    expect(html).toContain('id="indexation"');
    expect(t).toContain("La page d’accueil est exclue de Google");
    expect(t).toContain("Google a exploré la page d’accueil mais ne l’a pas ajoutée à son index.");
    expect(t).toContain("la page d’accueil ne peut pas apparaître dans les résultats de Google");
    expect(t).toContain("recherches sur le nom du site");
    expect(t).not.toContain("le site ne peut pas apparaître");
    expect(t).toContain("Raison donnée par Google : Explorée, actuellement non indexée.");
    expect(t).toContain("Dernier passage du robot de Google : 16 oct. 2026 · inspection du 5 déc. 2026.");
    expect(t).toContain("Demander l’indexation de la page dans Search Console");
    expect(t).toContain("trop proche de celui d’un autre site");
    expect(t).toContain("liens internes");
    expect(html).toContain('href="/seo/operations?site=site%201#indexation"');
    expect(t).toContain("Voir le détail de l’indexation");
    // Même adresse de référence : pas de phrase sur la canonique.
    expect(t).not.toContain("canonique");
  });

  it("canonique différente : la phrase compare celle de Google à la vôtre", () => {
    const t = text(render(status([{ ...STORED, googleCanonical: "https://autre.ci/" }])));
    expect(t).toContain("Google a retenu https://autre.ci/ comme adresse de référence (canonique), et non la vôtre : https://exemple.ci/.");
  });

  it("constat périmé : avertissement (pas d'alerte), à revérifier", () => {
    const old = new Date(NOW.getTime() - (INDEXATION_STALE_DAYS + 2) * 86_400_000).toISOString();
    const html = render(status([STORED], old));
    expect(html).toContain('role="status"');
    expect(html).not.toContain('role="alert"');
    expect(text(html)).toContain(`Ce constat date de plus de ${INDEXATION_STALE_DAYS} jours`);
  });

  it("accueil indexé : aucun bandeau", () => {
    expect(render(status([{ ...STORED, verdict: "PASS", coverageState: "Envoyée et indexée" }]))).toBe("");
  });

  it("jamais inspecté : pas de bandeau, une invitation discrète à lancer l'inspection", () => {
    const html = render(status([]));
    expect(html).not.toContain('role="alert"');
    expect(text(html)).toContain("n’a pas encore été vérifiée");
    expect(text(html)).toContain("Lancer l’inspection");
    expect(html).toContain('href="/seo/operations?site=site%201#indexation"');
  });

  it("part : le bandeau et l'invitation se placent séparément sans doublon", () => {
    const rendre = (s: ReturnType<typeof status>, part: "banner" | "invite") => renderToStaticMarkup(createElement(HomeIndexationBanner, { status: s, part }));
    expect(rendre(status(), "banner")).toContain('role="alert"');
    expect(rendre(status(), "invite")).toBe("");
    expect(rendre(status([]), "banner")).toBe("");
    expect(rendre(status([]), "invite")).toContain("Lancer l’inspection");
  });

  it("inspecté sans verdict communiqué : rien", () => {
    expect(render(status([{ ...STORED, verdict: "VERDICT_UNSPECIFIED" }]))).toBe("");
  });
});

describe("Carte du site (page Projets)", () => {
  const card = (indexation: ProjectCardData["indexation"]): ProjectCardData => ({
    id: "site-1",
    name: "EcoleDigitale",
    domain: "exemple.ci",
    folderId: null,
    archived: false,
    hasGsc: true,
    hasUmami: false,
    health: { state: "NO_AUDIT" },
    traffic: { state: "NO_DATA" },
    visibility: { state: "NO_KEYWORDS" },
    speed: { state: "NO_DATA" },
    openAlerts: 1,
    indexation,
  });

  it("accueil exclu : bandeau rouge avec la raison, le dernier passage et un lien vers l'explication", () => {
    const data = homeExclusionCardText(status());
    expect(data).not.toBeNull();
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: card(data) }));
    const t = text(html);
    expect(t).toContain("Accueil exclu de Google");
    expect(t).toContain("La page d’accueil ne peut pas apparaître dans Google tant que c’est le cas ; c’est elle qui répond en général aux recherches sur le nom du site.");
    expect(t).not.toContain("Le site ne peut pas apparaître");
    expect(t).toContain("Raison donnée par Google : Explorée, actuellement non indexée.");
    expect(t).toContain("Dernier passage du robot le 16 oct. 2026.");
    expect(t).toContain("demande d’indexation dans Search Console");
    expect(html).toContain('href="/seo/site-1#indexation"');
  });

  it("rien quand l'accueil est indexé ou jamais inspecté", () => {
    expect(homeExclusionCardText(status([{ ...STORED, verdict: "PASS" }]))).toBeNull();
    expect(homeExclusionCardText(status([]))).toBeNull();
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: card(null) }));
    expect(html).not.toContain("Accueil exclu");
  });

  it("le bandeau seul se rend sans la carte", () => {
    const html = renderToStaticMarkup(createElement(CardIndexationNotice, { siteId: "s", data: { tone: "warning", title: "T", detail: "D", checks: "C" } }));
    expect(html).toContain("Indexation dans Google");
  });
});
