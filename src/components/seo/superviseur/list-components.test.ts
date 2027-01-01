import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PriorityBadge, StatusBadge } from "./badges";
import { DismissReasonField } from "./apply-dialog";
import { ActionButtons } from "./action-buttons";
import { actionAriaLabel, applySummary, costLabel, durationLabel, fusionLines, integrationBranchUrl, reasonCounter, truncateUrl } from "./detail-logic";
import { ReadyToMergeSection } from "./ready-to-merge-section";
import { Body as DetailBody } from "./detail-panel";
import { TrackingLinks } from "./tracking-links";
import { RecommendationList, type RecommendationListProps } from "./recommendation-list";
import type { FusionDto, RecommendationDto } from "./types";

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
    integrationBranch: null,
    integrationSha: null,
    dismissReason: null,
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
  it("FAILED : Réessayer et erreur courte", () => {
    const html = list({ items: [rec({ status: "FAILED", lastError: "Le build a échoué" })] });
    expect(html).toContain('aria-label="Réessayer : Ajouter une balise titre"');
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

describe("décision : effet attendu et risque", () => {
  it("affichés seulement quand la recommandation est à décider", () => {
    const h = list({ items: [rec({ detail: "Ajouter un titre", rationale: "Titre absent" })] });
    for (const t of ["Proposition", "Pourquoi", "Effet attendu", "Risque"]) expect(h).toContain(t);
    expect(list({ items: [rec({ status: "DONE" })] })).not.toContain("Effet attendu");
  });
  it("résumé de confirmation : PR et coût seulement pour le code", () => {
    expect(applySummary("CODE").map((l) => l.terme)).toEqual(["Proposition de modification (PR)", "Mise en ligne", "Coût"]);
    expect(applySummary("WORDPRESS_DRAFT")[0].valeur).toContain("brouillon");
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

const PR = "https://github.com/octo/site/pull/7";

describe("reasonCounter et DismissDialog", () => {
  it("reasonCounter : longueur sur 500", () => {
    expect(reasonCounter("")).toBe("0 / 500");
    expect(reasonCounter("a".repeat(12))).toBe("12 / 500");
  });
  it("zone de texte avec label lié, maxLength, compteur et aide", () => {
    const html = renderToStaticMarkup(createElement(DismissReasonField, { reason: "Pas pour ce site", busy: false, onReasonChange: vi.fn() }));
    expect(html).toContain('<label');
    expect(html).toContain('for="dismiss-reason"');
    expect(html).toContain('id="dismiss-reason"');
    expect(html).toContain("Motif (facultatif)");
    expect(html).toContain('maxLength="500"');
    expect(html).toContain("16 / 500");
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Ce motif est conservé avec la recommandation.");
  });
});

describe("integrationBranchUrl", () => {
  it("lien vers la branche, encodé segment par segment", () => {
    expect(integrationBranchUrl(PR, "claude/seo-integration")).toBe("https://github.com/octo/site/tree/claude/seo-integration");
    expect(integrationBranchUrl(PR, "claude/é#x")).toBe("https://github.com/octo/site/tree/claude/%C3%A9%23x");
  });
  it("refuse hôte étranger, protocole autre, javascript:, « .. », espaces, vide", () => {
    expect(integrationBranchUrl("https://gitlab.com/o/r/pull/7", "b")).toBeNull();
    expect(integrationBranchUrl("https://github.com.evil.fr/o/r/pull/7", "b")).toBeNull();
    expect(integrationBranchUrl("http://github.com/o/r/pull/7", "b")).toBeNull();
    expect(integrationBranchUrl("javascript:alert(1)", "b")).toBeNull();
    expect(integrationBranchUrl("https://github.com/o/r/issues/7", "b")).toBeNull();
    expect(integrationBranchUrl(PR, "a/../b")).toBeNull();
    expect(integrationBranchUrl(PR, "a b")).toBeNull();
    expect(integrationBranchUrl(PR, "a\nb")).toBeNull();
    expect(integrationBranchUrl(PR, "")).toBeNull();
    expect(integrationBranchUrl(PR, null)).toBeNull();
    expect(integrationBranchUrl(null, "b")).toBeNull();
  });
});

describe("TrackingLinks : branche d'intégration", () => {
  const render = (over: Partial<RecommendationDto>) => renderToStaticMarkup(createElement(TrackingLinks, { rec: rec(over) }));
  it("avec PR GitHub : nom en monospace, lien et état", () => {
    const h = render({ prUrl: PR, prNumber: 7, integrationBranch: "claude/integration", integrationState: "MERGED" });
    expect(h).toContain("Branche d&#x27;intégration :");
    expect(h).toContain('href="https://github.com/octo/site/tree/claude/integration"');
    expect(h).toContain("font-mono");
  });
  it("sans PR : nom sans lien", () => {
    const h = render({ integrationBranch: "claude/integration" });
    expect(h).toContain("claude/integration");
    expect(h).not.toContain("/tree/");
  });
  it("sans branche ni état : rien", () => {
    expect(render({})).toBe("");
    expect(render({ prUrl: PR })).not.toContain("Branche d");
  });
});

describe("ReadyToMergeSection : branche d'intégration", () => {
  const render = (items: RecommendationDto[]) => renderToStaticMarkup(createElement(ReadyToMergeSection, { items, onOpenDetail: vi.fn() }));
  it("phrase du site de test seulement si une branche est connue", () => {
    expect(render([rec({ status: "READY_TO_MERGE", integrationBranch: "claude/integration" })])).toContain("Le site de test est construit depuis la branche d&#x27;intégration.");
    expect(render([rec({ status: "READY_TO_MERGE" })])).not.toContain("Le site de test");
  });

  it("affiche PublicationGateBanner (rouge bloquant, ambre warning, PR correctrice) uniquement pour les PR CODE", () => {
    const blocked = render([
      rec({
        status: "READY_TO_MERGE",
        kind: "CODE",
        publicationGate: {
          blocked: true,
          blockers: [{ source: "audit_issue", severity: "error", code: "title-missing", message: "Titres absents" }],
          warnings: [],
          resolvedByPr: [],
        },
      }),
    ]);
    expect(blocked).not.toContain('role="alert"'); // seul le bandeau du détail est annoncé
    expect(blocked).toContain('data-publication-gate="blocked"');
    expect(blocked).toContain("Titres absents");

    const warn = render([
      rec({
        status: "READY_TO_MERGE",
        kind: "CODE",
        publicationGate: {
          blocked: false,
          blockers: [],
          warnings: [{ source: "audit_issue", severity: "warning", code: "description-missing", message: "Meta descriptions absentes" }],
          resolvedByPr: [],
        },
      }),
    ]);
    expect(warn).toContain('data-publication-gate="warning"');
    expect(warn).not.toContain('role="alert"');
    expect(warn).toContain("Meta descriptions absentes");

    const resolved = render([
      rec({
        status: "READY_TO_MERGE",
        kind: "CODE",
        publicationGate: {
          blocked: false,
          blockers: [],
          warnings: [],
          resolvedByPr: [{ source: "audit_issue", severity: "error", code: "canonical-to-noindex", message: "Canonique noindex", ignoredByFix: true }],
        },
      }),
    ]);
    expect(resolved).toContain('data-publication-gate="resolved"');
    expect(resolved).toContain("Correction prévue par cette PR");

    const wp = render([
      rec({
        status: "READY_TO_MERGE",
        kind: "WORDPRESS_DRAFT",
        publicationGate: {
          blocked: true,
          blockers: [{ source: "audit_issue", severity: "error", code: "title-missing", message: "Titres absents" }],
          warnings: [],
          resolvedByPr: [],
        },
      }),
    ]);
    expect(wp).not.toContain("data-publication-gate");
  });
});

describe("ActionButtons : verbes", () => {
  const buttons = (r: RecommendationDto) =>
    renderToStaticMarkup(createElement(ActionButtons, { rec: r, busy: false, onApply: vi.fn(), onDismiss: vi.fn(), onReopen: vi.fn(), onDone: vi.fn() }));
  it("FAILED : Réessayer", () => {
    expect(buttons(rec({ status: "FAILED" }))).toContain("Réessayer</button>");
  });
  it("EXTERNAL_MANUAL approuvée : Marquer comme fait (principal) puis Rejeter (secondaire)", () => {
    const h = buttons(rec({ kind: "EXTERNAL_MANUAL", status: "APPROVED" }));
    expect(h).toContain("Marquer comme fait</button>");
    expect(h).toContain("Rejeter</button>");
    expect(h.indexOf("Marquer comme fait")).toBeLessThan(h.indexOf("Rejeter</button>"));
    const tag = (label: string) => h.match(new RegExp(`<button[^>]*aria-label="${label}[^>]*>`))?.[0] ?? "";
    expect(tag("Marquer comme fait")).toContain("bg-primary");
    expect(tag("Rejeter")).not.toContain("bg-primary");
  });
});

describe("motif du rejet", () => {
  it("carte rejetée avec motif : ligne « Motif : … » ; absente sinon", () => {
    expect(list({ items: [rec({ status: "DISMISSED", dismissReason: "Hors sujet <b>x</b>" })] })).toContain("Motif : Hors sujet &lt;b&gt;x&lt;/b&gt;");
    expect(list({ items: [rec({ status: "DISMISSED" })] })).not.toContain("Motif :");
    expect(list({ items: [rec({ status: "PROPOSED", dismissReason: "ancien" })] })).not.toContain("Motif :");
  });
});

describe("détail : motif du rejet", () => {
  const body = (r: RecommendationDto, fusion: FusionDto | null = null) =>
    renderToStaticMarkup(
      createElement(DetailBody, {
        detail: { recommendation: r, runs: [], fusion },
        props: { open: true, detail: null, loading: false, error: null, busy: false, onClose: vi.fn(), onApply: vi.fn(), onDismiss: vi.fn(), onReopen: vi.fn(), onDone: vi.fn(), onRetry: vi.fn(), now: NOW },
      }),
    );
  it("section « Motif du rejet » seulement pour DISMISSED avec motif, texte échappé", () => {
    const h = body(rec({ status: "DISMISSED", dismissReason: "Déjà <i>fait</i>" }));
    expect(h).toContain("Motif du rejet");
    expect(h).toContain("Déjà &lt;i&gt;fait&lt;/i&gt;");
    expect(body(rec({ status: "DISMISSED" }))).not.toContain("Motif du rejet");
    expect(body(rec({ status: "RESOLVED", dismissReason: "x" }))).not.toContain("Motif du rejet");
  });
  it("branche d'intégration dans la section Suivi", () => {
    expect(body(rec({ integrationBranch: "claude/integration" }))).toContain("claude/integration");
  });
  it("bandeau PublicationGateBanner affiché dans le panneau de détail pour une PR CODE", () => {
    const h = body(
      rec({
        kind: "CODE",
        status: "READY_TO_MERGE",
        publicationGate: {
          blocked: true,
          blockers: [{ source: "seo_alert", severity: "error", code: "page_error", message: "Page en erreur 500" }],
          warnings: [],
          resolvedByPr: [],
        },
      }),
    );
    expect(h).toContain('role="alert"');
    expect(h).toContain('data-publication-gate="blocked"');
    expect(h).toContain("Alerte critique ouverte :");
    expect(h).toContain("Page en erreur 500");
  });
});

describe("détail : section « Fusion »", () => {
  const body = (fusion: FusionDto | null) =>
    renderToStaticMarkup(
      createElement(DetailBody, {
        detail: { recommendation: rec(), runs: [], fusion },
        props: { open: true, detail: null, loading: false, error: null, busy: false, onClose: vi.fn(), onApply: vi.fn(), onDismiss: vi.fn(), onReopen: vi.fn(), onDone: vi.fn(), onRetry: vi.fn(), now: NOW },
      }),
    );
  const github: FusionDto = { origine: "GITHUB", libelle: "À la main, sur GitHub, par octocat", login: "octocat", le: "2026-10-27T10:30:00.000Z", commit: "abcdef0123456789" };

  it("absente quand la pull request n'est pas fusionnée", () => {
    expect(body(null)).not.toContain("Fusion");
  });
  it("fusion à la main : date, libellé avec le login, commit sur 7 caractères en police mono, entre Caractéristiques et le reste", () => {
    const h = body(github);
    expect(h).toContain("Fusion");
    expect(h).toContain("Fusionnée le");
    expect(h).toContain("À la main, sur GitHub, par octocat");
    expect(h).toContain("font-mono");
    expect(h).toContain(">abcdef0<");
    expect(h).not.toContain("abcdef01");
    expect(h.indexOf("Caractéristiques")).toBeLessThan(h.indexOf("Fusionnée le"));
  });
  it("origine inconnue : libellé seul, sans date", () => {
    const h = body({ origine: "INCONNUE", libelle: "Fusionnée sur GitHub (auteur et date en cours de synchronisation)", login: null, le: null, commit: null });
    expect(h).toContain("auteur et date en cours de synchronisation");
    expect(h).not.toContain("Fusionnée le");
    expect(h).not.toContain("font-mono");
  });
  it("le login est échappé", () => {
    expect(body({ ...github, libelle: "À la main, par <b>x</b>" })).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
  it("fusionLines : lignes dans l'ordre, sans date ni commit quand inconnus", () => {
    expect(fusionLines(github).map((l) => l.terme)).toEqual(["Fusionnée le", "Par", "Commit"]);
    expect(fusionLines({ origine: "AUTOPILOTE", libelle: "Autopilote (fusion automatique)", login: null, le: "2026-10-27T10:30:00.000Z", commit: null }).map((l) => l.terme)).toEqual(["Fusionnée le", "Par"]);
    expect(fusionLines({ origine: "INCONNUE", libelle: "x", login: null, le: "2026-10-27T10:30:00.000Z", commit: null })).toEqual([{ terme: "Auteur", valeur: "x" }]);
  });
});
