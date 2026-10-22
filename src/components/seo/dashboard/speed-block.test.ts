import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { overviewLinks } from "@/lib/seo/dashboard-overview";
import type { ProjectCard as ProjectCardData, SpeedBlock as SpeedBlockData } from "@/lib/seo/dashboard-types";
import { OverviewSpeed, speedIndicators } from "./overview-speed";
import { ProjectCard } from "./project-card";
import { SpeedBlock, speedDetailLine, speedHeadline, speedNotes } from "./speed-block";

const HREF = "/seo/s1/audit/vitesse";
type Ok = Extract<SpeedBlockData, { state: "OK" }>;
const ok = (over: Partial<Ok> = {}): Ok => ({
  state: "OK",
  date: "2026-10-12",
  rating: "good",
  ratingSource: "crux",
  labScore: 87,
  lcpMs: 2400,
  inpMs: 180,
  cls: 0.08,
  scope: "URL",
  ...over,
});
const rendre = (block: SpeedBlockData) => renderToStaticMarkup(createElement(SpeedBlock, { block, href: HREF }));

describe("SpeedBlock", () => {
  it("OK : note résumée, LCP, sous-ligne INP / CLS / note labo, source et date", () => {
    const html = rendre(ok());
    expect(html).toContain("Bon");
    expect(html).toContain("LCP 2,4 s");
    expect(html).toContain("INP 180 ms · CLS 0,08 · Note labo 87");
    expect(html).toContain("visiteurs réels");
    expect(html).toContain("mesuré le 12 oct.");
    expect(html).not.toContain("site entier");
  });
  it("OK : portée « origine » signalée, source laboratoire, note à améliorer", () => {
    const html = rendre(ok({ scope: "ORIGINE", rating: "needs-improvement", ratingSource: "lab" }));
    expect(html).toContain("données du site entier");
    expect(html).toContain("laboratoire");
    expect(html).toContain("À améliorer");
  });
  it("OK sans LCP : la note labo devient la grande valeur ; sans rien, un tiret", () => {
    expect(speedHeadline(ok({ lcpMs: null }))).toBe("Note labo 87");
    expect(speedHeadline(ok({ lcpMs: null, labScore: null }))).toBe("—");
    expect(speedDetailLine(ok({ inpMs: null, cls: null, labScore: null }))).toBe("INP — · CLS — · Note labo —");
    expect(speedNotes(ok({ ratingSource: null }))).toBe("mesuré le 12 oct.");
  });
  it("NO_DATA : message et lien vers l'onglet Vitesse", () => {
    const html = rendre({ state: "NO_DATA" });
    expect(html).toContain("Pas encore mesuré. La première mesure a lieu après le prochain audit.");
    expect(html).toContain(`href="${HREF}"`);
  });
  it("NO_KEY : clé non configurée", () => {
    const html = rendre({ state: "NO_KEY" });
    expect(html).toContain("Clé PageSpeed non configurée");
    expect(html).toContain(`href="${HREF}"`);
  });
  it("FAILED : message sobre et lien, sans bouton de relance", () => {
    const html = rendre({ state: "FAILED", message: "Google n'a pas répondu." });
    expect(html).toContain("La dernière mesure a échoué");
    expect(html).toContain("Google n&#x27;a pas répondu.");
    expect(html).toContain(`href="${HREF}"`);
    expect(html).not.toContain("<button");
  });
  it("aucun état n'affiche « Bientôt »", () => {
    const states: SpeedBlockData[] = [{ state: "NO_KEY" }, { state: "NO_DATA" }, { state: "FAILED", message: "x" }, ok()];
    for (const block of states) expect(rendre(block)).not.toContain("Bientôt");
  });
});

const card = (speed: SpeedBlockData): ProjectCardData => ({
  id: "s1",
  name: "Site",
  domain: "site.com",
  folderId: null,
  archived: false,
  hasGsc: false,
  hasUmami: false,
  health: { state: "NO_AUDIT" },
  traffic: { state: "NO_PROPERTY" },
  visibility: { state: "NO_KEYWORDS" },
  speed,
  openAlerts: 0,
});

describe("ProjectCard : bloc Vitesse", () => {
  it("le libellé est un lien vers l'onglet Vitesse et le bloc affiche la mesure", () => {
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: card(ok()) }));
    expect(html).toMatch(/<a[^>]*href="\/seo\/s1\/audit\/vitesse"[^>]*>Vitesse<\/a>/);
    expect(html).toContain("LCP 2,4 s");
    expect(html).not.toContain("Mesure à venir");
  });
  it("aucune étiquette « Bientôt » dans la carte", () => {
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: card({ state: "NO_DATA" }) }));
    expect(html).not.toContain("Bientôt");
    expect(html).toContain("Pas encore mesuré");
  });
});

describe("OverviewSpeed", () => {
  const links = overviewLinks("s1");
  const rendrePanneau = (block: SpeedBlockData | null) => renderToStaticMarkup(createElement(OverviewSpeed, { block, links }));

  it("titre, description, lien « Voir la vitesse » et quatre indicateurs avec leur note", () => {
    const html = rendrePanneau(ok({ lcpMs: 3000, inpMs: 600, cls: 0.05 }));
    expect(html).toContain("Vitesse");
    expect(html).toContain("L&#x27;accueil de votre site mesuré avec PageSpeed Insights (mobile).");
    expect(html).toMatch(/<a[^>]*href="\/seo\/s1\/audit\/vitesse"[^>]*>Voir la vitesse<\/a>/);
    for (const label of ["LCP", "INP", "CLS", "Note labo"]) expect(html).toContain(label);
    expect(html).toContain("À améliorer"); // LCP 3 s
    expect(html).toContain("Mauvais"); // INP 600 ms
    expect(html).not.toContain("Bientôt");
  });
  it("seuils : ton de chaque indicateur", () => {
    const items = speedIndicators(ok({ lcpMs: 2000, inpMs: 300, cls: 0.3, labScore: 40 }));
    expect(items.map((i) => i.rating)).toEqual(["good", "needs-improvement", "poor", "poor"]);
    expect(speedIndicators(ok({ lcpMs: null, inpMs: null, cls: null, labScore: null })).every((i) => i.rating === null)).toBe(true);
  });
  it("sans mesure : état du bloc compact avec lien ; lecture impossible : message", () => {
    expect(rendrePanneau({ state: "NO_DATA" })).toContain("Pas encore mesuré");
    expect(rendrePanneau({ state: "NO_KEY" })).toContain("Clé PageSpeed non configurée");
    expect(rendrePanneau(null)).toContain("n&#x27;ont pas pu être lues");
  });
});
