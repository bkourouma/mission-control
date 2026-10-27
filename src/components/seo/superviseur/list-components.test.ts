import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PriorityBadge, StatusBadge } from "./badges";
import { actionAriaLabel, costLabel, durationLabel, truncateUrl } from "./detail-logic";
import { RecommendationList, type RecommendationListProps } from "./recommendation-list";
import type { RecommendationDto } from "./types";

const NOW = new Date("2026-10-27T12:00:00.000Z");

function rec(over: Partial<RecommendationDto> = {}): RecommendationDto {
  return {
    id: "r1",
    siteId: "s1",
    source: "AUDIT",
    sourceRef: null,
    fingerprint: "fp",
    title: "Ajouter une balise titre",
    detail: "",
    rationale: "",
    pageUrl: "https://exemple.fr/page",
    priority: "HIGH",
    effort: "SMALL",
    kind: "CODE",
    status: "PROPOSED",
    claudeRunId: null,
    prUrl: null,
    prNumber: null,
    prState: null,
    ciState: null,
    integrationState: null,
    previewUrl: null,
    lastError: null,
    seenCount: 3,
    firstSeenAt: "2026-10-27T09:00:00.000Z",
    lastSeenAt: "2026-10-27T11:00:00.000Z",
    decidedAt: null,
    createdAt: "2026-10-27T09:00:00.000Z",
    updatedAt: "2026-10-27T09:00:00.000Z",
    site: { id: "s1", name: "Mon site", domain: "exemple.fr", archived: false },
    ...over,
  };
}

function list(over: Partial<RecommendationListProps> = {}): string {
  const noop = vi.fn();
  const props: RecommendationListProps = {
    items: [rec()],
    total: 1,
    loading: false,
    error: null,
    busyIds: new Set(),
    selectedId: null,
    filtered: false,
    onSelect: noop,
    onApply: noop,
    onDismiss: noop,
    onReopen: noop,
    onDone: noop,
    hasMore: false,
    loadingMore: false,
    onLoadMore: noop,
    onRetry: noop,
    now: NOW,
    ...over,
  };
  return renderToStaticMarkup(createElement(RecommendationList, props));
}

describe("RecommendationList : Marquer comme fait", () => {
  it("proposé sur une action manuelle en cours, avec le titre dans le nom accessible", () => {
    const h = list({ items: [rec({ kind: "EXTERNAL_MANUAL", status: "IN_PROGRESS" })] });
    expect(h).toContain('aria-label="Marquer comme fait : Ajouter une balise titre"');
    expect(h).toContain("Marquer comme fait</button>");
  });
  it("absent pour une modification du site", () => {
    expect(list({ items: [rec({ kind: "CODE", status: "IN_PROGRESS" })] })).not.toContain("Marquer comme fait");
  });
});

describe("RecommendationList : états", () => {
  it("liste vide : message de filtres ou invitation à lancer un passage", () => {
    expect(list({ items: [], total: 0, filtered: true })).toContain("Aucune recommandation ne correspond à ces filtres.");
    expect(list({ items: [], total: 0 })).toContain("lancez un passage avec « Tout relancer »");
  });
  it("erreur sans éléments : alerte et bouton Réessayer", () => {
    const html = list({ items: [], total: 0, error: "Panne" });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Panne");
    expect(html).toContain("Réessayer");
  });
  it("erreur avec éléments : bandeau au-dessus de la liste", () => {
    const html = list({ error: "Panne" });
    expect(html.indexOf("Panne")).toBeLessThan(html.indexOf('aria-label="Recommandations"'));
  });
  it("première charge : squelettes aria-busy", () => {
    const html = list({ items: [], total: 0, loading: true });
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/data-slot="skeleton"/g)?.length).toBe(5);
  });
  it("pied : compteur et bouton « Afficher plus »", () => {
    expect(list({ total: 12 })).toContain("1 sur 12 affichées");
    expect(list({ total: 12 })).not.toContain("Afficher plus");
    const more = list({ total: 12, hasMore: true });
    expect(more).toContain("Afficher plus");
    expect(list({ total: 12, hasMore: true, loadingMore: true })).toMatch(/<button[^>]*disabled[^>]*>Chargement…/);
  });
});

describe("RecommendationList : cartes", () => {
  it("affiche site, titre, statut, priorité, effort, source et nombre de vues", () => {
    const html = list();
    expect(html).toContain("Mon site");
    expect(html).toContain("Ajouter une balise titre");
    expect(html).toContain("À examiner");
    expect(html).toContain("Priorité haute");
    expect(html).toContain("Effort petit");
    expect(html).toContain("Audit technique");
    expect(html).toContain("vue 3 fois");
    expect(html).toContain("il y a 3 h");
    expect(html).toContain('title="https://exemple.fr/page"');
  });
  it("repli sur l'identifiant du site, titre sélectionné marqué aria-current", () => {
    const html = list({ items: [rec({ site: null })], selectedId: "r1" });
    expect(html).toContain("s1");
    expect(html).toContain('aria-current="true"');
  });
  it("PROPOSED : Appliquer et Rejeter, avec un nom accessible complet", () => {
    const html = list();
    expect(html).toContain('aria-label="Appliquer : Ajouter une balise titre"');
    expect(html).toContain('aria-label="Rejeter : Ajouter une balise titre"');
    expect(html).not.toContain("Rouvrir");
  });
  it("DONE : aucun bouton Appliquer", () => {
    const html = list({ items: [rec({ status: "DONE" })] });
    expect(html).not.toContain("Appliquer");
    expect(html).not.toContain("Relancer");
  });
  it("FAILED : Relancer et erreur courte", () => {
    const html = list({ items: [rec({ status: "FAILED", lastError: "Le build a échoué" })] });
    expect(html).toContain('aria-label="Relancer : Ajouter une balise titre"');
    expect(html).not.toContain("Appliquer");
    expect(html).toContain("Le build a échoué");
  });
  it("DISMISSED : Rouvrir seulement", () => {
    const html = list({ items: [rec({ status: "DISMISSED" })] });
    expect(html).toContain("Rouvrir");
    expect(html).not.toContain("Appliquer");
    expect(html).not.toContain("Rejeter :");
  });
  it("busyIds : boutons désactivés", () => {
    const html = list({ busyIds: new Set(["r1"]) });
    const buttons = html.match(/<button[^>]*aria-label="(Appliquer|Rejeter) :[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b).toContain("disabled");
    expect(html).toContain("animate-spin");
  });
  it("lien de pull request sûr", () => {
    const html = list({ items: [rec({ status: "PR_OPEN", prUrl: "https://github.com/o/r/pull/7", prNumber: 7 })] });
    expect(html).toContain('href="https://github.com/o/r/pull/7"');
    expect(html).toContain('rel="noopener noreferrer"');
  });
  it("lien javascript: non rendu", () => {
    const html = list({ items: [rec({ status: "PR_OPEN", prUrl: "javascript:alert(1)" })] });
    expect(html).not.toContain("javascript:");
  });
});

describe("badges", () => {
  it("le statut et la priorité s'écrivent en toutes lettres", () => {
    expect(renderToStaticMarkup(createElement(StatusBadge, { status: "READY_TO_MERGE" }))).toContain("Prête à fusionner");
    expect(renderToStaticMarkup(createElement(StatusBadge, { status: "FAILED" }))).toContain("En échec");
    expect(renderToStaticMarkup(createElement(PriorityBadge, { priority: "MEDIUM" }))).toContain("Priorité moyenne");
    expect(renderToStaticMarkup(createElement(PriorityBadge, { priority: "LOW" }))).toContain("Priorité basse");
  });
});

describe("detail-logic", () => {
  it("costLabel : dollars à la française, rien si nul", () => {
    expect(costLabel(1.25)).toBe("1,25 $");
    expect(costLabel(0)).toBe("");
    expect(costLabel(null)).toBe("");
    expect(costLabel(0.004)).toBe("0,0040 $");
  });
  it("durationLabel", () => {
    expect(durationLabel("2026-10-27T10:00:00Z", "2026-10-27T10:00:45Z")).toBe("45 s");
    expect(durationLabel("2026-10-27T10:00:00Z", "2026-10-27T10:03:05Z")).toBe("3 min 05 s");
    expect(durationLabel("2026-10-27T10:00:00Z", "2026-10-27T11:02:00Z")).toBe("1 h 02 min");
    expect(durationLabel("2026-10-27T10:00:00Z", null)).toBe("");
  });
  it("truncateUrl et actionAriaLabel", () => {
    expect(truncateUrl("https://www.exemple.fr/a")).toBe("exemple.fr/a");
    expect(truncateUrl(`https://exemple.fr/${"a".repeat(100)}`, 20)).toHaveLength(20);
    expect(actionAriaLabel("Appliquer", "T")).toBe("Appliquer : T");
  });
});
