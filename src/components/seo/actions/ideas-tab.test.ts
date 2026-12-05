import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { IDEA_TYPES, IDEA_TYPE_LABELS, type SeoIdeaDto } from "@/lib/seo/actions/types";
import { createDemoIdeasApi } from "./demo-ideas";
import { IdeaCard, IdeasTab } from "./ideas-tab";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));

const base: SeoIdeaDto = {
  id: "i1", siteId: "s", type: "content", source: "gsc", page: "/blog/audit", keyword: "audit seo", title: "Réécrire le titre",
  rationale: { position_moyenne: 8.4, impressions: 1250, ctr_pct: 1.1, ctr_attendu_pct: 3.5, pages: 12, rebond_total: 3 },
  priority: "high", status: "NEW", createdAt: "2026-10-10T10:00:00.000Z", updatedAt: "2026-10-10T10:00:00.000Z", lastSeenAt: "2026-10-10T10:00:00.000Z",
  opportunityScore: null, opportunity: null,
};

describe("IdeasTab (premier rendu)", () => {
  const h = html(createElement(IdeasTab, { api: createDemoIdeasApi({ now: new Date("2026-10-20T12:00:00Z") }) }));
  it("filtres étiquetés et bouton Actualiser", () => {
    expect(h).toContain(">Type</label>");
    expect(h).toContain(">Priorité</label>");
    expect(h).toContain(">Statut</label>");
    expect(h).toContain("Nouvelles");
    expect(h).toContain("Transformées en tâche");
    expect(h).toContain("Actualiser");
    expect(h).toContain("Dernière actualisation :");
    expect(h).toContain("sans frais");
  });
  it("pastilles-boutons de type avec aria-pressed et libellés", () => {
    for (const t of IDEA_TYPES) expect(h).toContain(IDEA_TYPE_LABELS[t]);
    expect(h.match(/aria-pressed="/g)?.length).toBe(8);
  });
  it("état de chargement accessible", () => {
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain('aria-label="Chargement des idées"');
  });
});

describe("IdeaCard : score d'opportunité", () => {
  it("affiche le score et sa décomposition accessible", () => {
    const h = html(
      createElement(IdeaCard, {
        idea: { ...base, opportunityScore: 60, opportunity: { score: 60, gainClicks: 120, valuePerResult: 1, valueSource: "default", currency: null, effort: "medium", effortDivisor: 2 } },
      }),
    );
    expect(h).toContain("Score d&#x27;opportunité : 60");
    expect(h).toContain("<summary");
    expect(h).toContain("≈ 120 clics par mois gagnables × valeur 1 (aucun objectif métier) ÷ effort moyen (2)");
  });
  it("idée sans score : « Score non calculé », sans détail", () => {
    const h = html(createElement(IdeaCard, { idea: base }));
    expect(h).toContain("Score non calculé");
    expect(h).not.toContain("<summary");
  });
  it("la priorité reste affichée avec le score", () => {
    const h = html(createElement(IdeaCard, { idea: { ...base, opportunityScore: 3 } }));
    expect(h).toContain("Priorité haute");
    expect(h).toContain("Score d&#x27;opportunité : 3");
  });
});

describe("IdeaCard", () => {
  it("affiche type, priorité, source, page, mot-clé et justification", () => {
    const h = html(createElement(IdeaCard, { idea: base }));
    expect(h).toContain("Contenu");
    expect(h).toContain("Priorité haute");
    expect(h).toContain("Search Console");
    expect(h).toContain("/blog/audit");
    expect(h).toContain("audit seo");
    expect(h).toContain("Justification chiffrée");
    expect(h).toContain("Position moyenne");
    expect(h).toContain("8,4");
    expect(h).toContain("1 250");
    expect(h).toContain("1,1 %");
    expect(h).toContain("3,5 %");
    expect(h).toContain("Rebond total");
    expect(h).toContain("Créer une tâche");
    expect(h).toContain("Écarter");
    expect(h).toContain("grid-cols-1");
  });
  it("idée écartée : Rétablir ; transformée : mention sans bouton", () => {
    const d = html(createElement(IdeaCard, { idea: { ...base, status: "DISMISSED" } }));
    expect(d).toContain("Rétablir");
    expect(d).not.toContain("Créer une tâche");
    const t = html(createElement(IdeaCard, { idea: { ...base, status: "TASKED" } }));
    expect(t).toContain("Transformée en tâche");
    expect(t).not.toContain("Écarter");
    expect(html(createElement(IdeaCard, { idea: { ...base, status: "TASKED" }, taskCreated: true }))).toContain("Tâche créée");
  });
});
