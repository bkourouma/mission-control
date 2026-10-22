import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OpenAlertsBlock } from "@/lib/seo/dashboard-alerts";
import { OpenAlertsView, openAlertsSummary, relativeAlertDate } from "./open-alerts-block";
import { ProjectCard } from "./project-card";
import type { ProjectCard as ProjectCardData } from "@/lib/seo/dashboard-types";

const NOW = "2026-10-22T12:00:00.000Z";
const block: OpenAlertsBlock = {
  count: 7,
  items: [
    { id: "a1", kind: "traffic_drop", title: "Les clics ont baissé de 40 %", severity: "critical", lastSeenAt: "2026-10-22T09:00:00.000Z" },
    { id: "a2", kind: "custom", title: "Règle franchie", severity: "info", lastSeenAt: "2026-10-20T09:00:00.000Z" },
  ],
};
const rendre = (b: OpenAlertsBlock | null) => renderToStaticMarkup(createElement(OpenAlertsView, { block: b, siteId: "s1", nowIso: NOW }));

describe("relativeAlertDate", () => {
  it("minutes, heures, hier, jours puis date courte", () => {
    expect(relativeAlertDate("2026-10-22T11:59:30.000Z", NOW)).toBe("à l'instant");
    expect(relativeAlertDate("2026-10-22T11:30:00.000Z", NOW)).toBe("il y a 30 min");
    expect(relativeAlertDate("2026-10-22T09:00:00.000Z", NOW)).toBe("il y a 3 h");
    expect(relativeAlertDate("2026-10-21T09:00:00.000Z", NOW)).toBe("hier");
    expect(relativeAlertDate("2026-10-18T09:00:00.000Z", NOW)).toBe("il y a 4 j");
    expect(relativeAlertDate("2026-08-12T09:00:00.000Z", NOW)).toContain("12");
    expect(relativeAlertDate("n'importe quoi", NOW)).toBe("");
  });
});

describe("openAlertsSummary", () => {
  it("accords", () => {
    expect(openAlertsSummary(0)).toBe("Aucune alerte ouverte");
    expect(openAlertsSummary(1)).toBe("1 alerte ouverte");
    expect(openAlertsSummary(3)).toBe("3 alertes ouvertes");
  });
});

describe("OpenAlertsView", () => {
  it("titre, compteur, liste avec gravité en texte, type, date relative et lien", () => {
    const html = rendre(block);
    expect(html).toContain("Alertes ouvertes");
    expect(html).toContain("7 alertes ouvertes");
    expect(html).toContain("Critique");
    expect(html).toContain("Information");
    expect(html).toContain("Baisse du trafic");
    expect(html).toContain("il y a 3 h");
    expect(html).toContain("Les clics ont baissé de 40 %");
    expect(html).toContain('href="/seo/s1/alertes"');
    expect(html).toContain("Voir toutes les alertes");
  });
  it("aucune alerte : message, pas de liste", () => {
    const html = rendre({ count: 0, items: [] });
    expect(html).toContain("Aucune alerte ouverte");
    expect(html).not.toContain("<ul");
  });
  it("lecture impossible : notice d'erreur", () => {
    expect(rendre(null)).toContain("Les alertes n&#x27;ont pas pu être chargées");
  });
});

const card = (openAlerts: number): ProjectCardData => ({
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
  speed: { state: "NO_DATA" },
  openAlerts,
});

describe("ProjectCard : alertes ouvertes", () => {
  it("n > 0 : lien « n alertes » vers l'onglet Alertes", () => {
    const html = renderToStaticMarkup(createElement(ProjectCard, { card: card(3) }));
    expect(html).toContain("3 alertes ouvertes");
    expect(html).toContain('href="/seo/s1/alertes"');
  });
  it("1 alerte au singulier, 0 : rien", () => {
    expect(renderToStaticMarkup(createElement(ProjectCard, { card: card(1) }))).toContain("1 alerte ouverte");
    expect(renderToStaticMarkup(createElement(ProjectCard, { card: card(0) }))).not.toContain("/alertes");
  });
});
