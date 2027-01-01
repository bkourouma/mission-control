import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { AttenteDto, WaitReasonDto } from "@/lib/seo/superviseur/attente";
import { applyConfirmation } from "./logic";
import { AttentePanel } from "./attente-panel";
import { authLine, oldestLine, plainMessage, queueLine, rowWaitLabel } from "./attente-logic";
import { autoApplyHelp } from "./create-blog-task-dialog";
import { RecommendationList, type RecommendationListProps } from "./recommendation-list";
import type { RecommendationDto } from "./types";

const NOW = new Date("2026-11-18T12:00:00.000Z");
const OLD = "2026-11-15T12:00:00.000Z"; // 3 jours

const cap: WaitReasonDto = { code: "OPEN_PRS_CAP", label: "plafond de PR ouvertes atteint, 5 sur 5", detail: "Le plafond de pull requests ouvertes du site est atteint (5 sur 5)." };
const budget: WaitReasonDto = { code: "AI_BUDGET_GLOBAL", label: "plafond d'IA atteint", detail: "Le plafond mensuel d'IA est atteint." };
const unknown: WaitReasonDto = { code: "UNKNOWN", label: "raison non déterminée", detail: "Aucune cause identifiable." };

function attente(over: Partial<AttenteDto> = {}): AttenteDto {
  return {
    generatedAt: NOW.toISOString(),
    approvedWaiting: 38,
    oldestApprovedAt: OLD,
    main: { reason: cap, count: 30 },
    reasons: [{ reason: cap, count: 30 }],
    sites: [],
    byRecommendation: {},
    queue: { queued: 0, running: 0, oldestQueuedAt: null },
    auth: { mode: "API", modeLabel: "Clé API", subscriptionReady: false, blocked: false, message: null },
    skippedLast24h: 0,
    mergeBlockedLast24h: 0,
    prOpen: 5,
    readyToMerge: 1,
    ...over,
  };
}

const panel = (a: AttenteDto | null, error: string | null = null) => renderToStaticMarkup(createElement(AttentePanel, { attente: a, error, now: NOW }));

describe("AttentePanel", () => {
  it("chargement : squelette accessible", () => {
    const h = panel(null);
    expect(h).toContain('role="status"');
    expect(h).toContain('aria-busy="true"');
  });
  it("erreur sans valeur : message explicite", () => {
    const h = panel(null, "boom");
    expect(h).toContain("L&#x27;état de l&#x27;attente n&#x27;a pas pu être lu (boom) : les chiffres ci-dessous peuvent être incomplets.");
    expect(h).not.toContain('aria-busy="true"');
  });
  it("erreur avec dernière valeur : les deux sont affichés", () => {
    const h = panel(attente(), "boom");
    expect(h).toContain("(boom)");
    expect(h).toContain("Pourquoi ça n&#x27;avance pas ?");
  });
  it("rien en attente : ligne discrète, pas de titre", () => {
    const h = panel(attente({ approvedWaiting: 0, main: null, reasons: [], oldestApprovedAt: null }));
    expect(h).toContain("Aucune recommandation approuvée n&#x27;attend.");
    expect(h).not.toContain("Pourquoi ça n&#x27;avance pas ?");
  });
  it("raison principale, âge, pluriel", () => {
    const h = panel(attente());
    expect(h).toContain("38 recommandations approuvées attendent, la plus ancienne depuis 3 jours.");
    expect(h).toContain("Raison principale : Le plafond de pull requests ouvertes du site est atteint (5 sur 5). (concerne 30 sur 38)");
    expect(h).not.toContain("Autres raisons");
  });
  it("singulier", () => {
    const h = panel(attente({ approvedWaiting: 1, main: { reason: cap, count: 1 }, reasons: [{ reason: cap, count: 1 }] }));
    expect(h).toContain("1 recommandation approuvée attend, la plus ancienne");
  });
  it("raison inconnue : dit honnêtement qu'elle n'est pas déterminée", () => {
    const h = panel(attente({ main: { reason: unknown, count: 38 }, reasons: [{ reason: unknown, count: 38 }] }));
    expect(h).toContain("La raison n&#x27;a pas pu être déterminée.");
    expect(h).not.toContain("Raison principale");
  });
  it("auth bloquée : alerte avec le message", () => {
    const h = panel(
      attente({ auth: { mode: "SUBSCRIPTION", modeLabel: "Abonnement", subscriptionReady: false, blocked: true, message: "Le jeton d'abonnement est absent." } }),
    );
    expect(h).toContain('role="alert"');
    expect(h).toContain("Le jeton d&#x27;abonnement est absent.");
  });
  it("plusieurs raisons et sites : liste et détail repliable", () => {
    const h = panel(
      attente({
        reasons: [
          { reason: cap, count: 30 },
          { reason: budget, count: 8 },
        ],
        sites: [
          { siteId: "s1", siteName: "ImmoTopia", approved: 30, oldestApprovedAt: OLD, openPrs: 5, maxOpenPrs: 5, reason: cap },
          { siteId: "s2", siteName: "Clinique", approved: 8, oldestApprovedAt: OLD, openPrs: 0, maxOpenPrs: 5, reason: budget },
        ],
      }),
    );
    expect(h).toContain("Autres raisons");
    expect(h).toContain("plafond d&#x27;IA atteint : 8 recommandations");
    expect(h).toContain("<details");
    expect(h).toContain("ImmoTopia : 30 approuvées, plafond de PR ouvertes atteint, 5 sur 5");
  });
  it("deux libellés du même code : deux lignes, aucune clé React en double", () => {
    const capA: WaitReasonDto = { ...cap, label: "plafond de PR ouvertes atteint (4 sur 4)" };
    const capB: WaitReasonDto = { ...cap, label: "plafond de PR ouvertes atteint (5 sur 5)" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const h = panel(
        attente({
          main: { reason: budget, count: 10 },
          reasons: [
            { reason: budget, count: 10 },
            { reason: capA, count: 5 },
            { reason: capB, count: 3 },
          ],
        }),
      );
      expect(h).toContain("(4 sur 4) : 5 recommandations");
      expect(h).toContain("(5 sur 5) : 3 recommandations");
      expect(spy.mock.calls.filter((c) => String(c[0]).includes("same key"))).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });
  it("lignes de synthèse conditionnelles", () => {
    const h = panel(attente({ skippedLast24h: 3, mergeBlockedLast24h: 1, queue: { queued: 2, running: 0, oldestQueuedAt: "2026-11-18T09:00:00.000Z" } }));
    expect(h).toContain("3 approbations différées signalées en 24 h");
    expect(h).toContain("1 fusion bloquée en 24 h");
    expect(h).toContain("2 tâches Claude en file, la plus ancienne depuis 3 h.");
    expect(h).toContain("5 PR ouvertes, 1 prête à fusionner");
    const none = panel(attente());
    expect(none).not.toContain("approbation");
    expect(none).not.toContain("fusion bloquée");
  });
});

describe("attente-logic", () => {
  const r = (over: Partial<Pick<RecommendationDto, "id" | "status" | "kind">>) => ({ id: "r1", status: "APPROVED" as const, kind: "CODE" as const, ...over });
  it("rowWaitLabel", () => {
    expect(rowWaitLabel(r({}), attente({ byRecommendation: { r1: cap } }))).toBe("En attente : plafond de PR ouvertes atteint, 5 sur 5");
    expect(rowWaitLabel(r({}), attente())).toBe("En attente : raison non déterminée");
    expect(rowWaitLabel(r({}), null)).toBe("En attente : raison indisponible");
    expect(rowWaitLabel(r({ status: "PROPOSED" }), attente())).toBeNull();
    expect(rowWaitLabel(r({ kind: "EXTERNAL_MANUAL", status: "PROPOSED" }), null)).toBe("À faire à la main");
    expect(rowWaitLabel(r({ kind: "EXTERNAL_MANUAL", status: "APPROVED" }), attente({ byRecommendation: { r1: cap } }))).toBe("À faire à la main");
    expect(rowWaitLabel(r({ kind: "EXTERNAL_MANUAL", status: "IN_PROGRESS" }), null)).toBe("À faire à la main");
    expect(rowWaitLabel(r({ kind: "EXTERNAL_MANUAL", status: "DONE" }), null)).toBeNull();
  });
  it("queueLine", () => {
    expect(queueLine({ queued: 0, running: 0, oldestQueuedAt: null }, NOW)).toBe("Aucune tâche Claude en file d'attente.");
    expect(queueLine({ queued: 1, running: 0, oldestQueuedAt: null }, NOW)).toBe("1 tâche Claude en file.");
    expect(queueLine({ queued: 2, running: 1, oldestQueuedAt: "2026-11-18T09:00:00.000Z" }, NOW)).toBe("2 tâches Claude en file, la plus ancienne depuis 3 h. 1 tâche Claude est en cours.");
  });
  it("authLine", () => {
    expect(authLine(null)).toMatch(/indisponible/);
    expect(authLine({ mode: "API", modeLabel: "Clé API", subscriptionReady: false, blocked: false, message: null })).toBe("IA : Clé API (le mode abonnement n'est pas requis).");
    expect(authLine({ mode: "SUBSCRIPTION", modeLabel: "Abonnement", subscriptionReady: true, blocked: false, message: null })).toMatch(/Abonnement, jeton configuré/);
    expect(authLine({ mode: "SUBSCRIPTION", modeLabel: "Abonnement", subscriptionReady: false, blocked: true, message: "x" })).toBe(
      "IA : Abonnement, jeton non configuré : aucune tâche IA n'est lancée automatiquement.",
    );
  });
  it("plainMessage : jamais de variable d'environnement ni de commande", () => {
    const h = plainMessage("L'abonnement Claude n'est pas configuré alors que le mode abonnement est requis : aucune tâche IA n'est lancée. Générez le jeton (claude setup-token), saisissez-le sur le serveur puis posez MC_CLAUDE_SUBSCRIPTION_READY=1.");
    expect(h).not.toMatch(/MC_|setup-token/);
    expect(plainMessage("Le plafond est atteint.")).toBe("Le plafond est atteint.");
  });
  it("oldestLine", () => {
    expect(oldestLine(OLD, NOW)).toBe("la plus ancienne depuis 3 jours");
    expect(oldestLine(null, NOW)).toBe("");
  });
});

describe("textes corrigés", () => {
  it("aide de la case du dialogue de blog", () => {
    const base = autoApplyHelp(null);
    expect(base).toContain("sous réserve des plafonds");
    expect(base).not.toContain("tout de suite");
    expect(autoApplyHelp(attente())).toContain("En ce moment, 30 recommandations approuvées attendent déjà : plafond de PR ouvertes atteint, 5 sur 5.");
    expect(autoApplyHelp(attente({ main: { reason: cap, count: 1 } }))).toContain("1 recommandation approuvée attend déjà");
    expect(autoApplyHelp(attente({ main: { reason: unknown, count: 3 } }))).toBe(base);
    expect(autoApplyHelp(attente({ main: null }))).toBe(base);
  });
  it("confirmation CODE : plus de promesse que rien n'est publié sans vous", () => {
    const text = JSON.stringify(applyConfirmation({ kind: "CODE", status: "PROPOSED" } as RecommendationDto));
    expect(text).not.toContain("sans vous");
    expect(text).toContain("fusion peut aussi se faire automatiquement");
  });
});

function recDto(over: Partial<RecommendationDto>): RecommendationDto {
  return {
    id: "r1",
    siteId: "s1",
    source: "AUDIT",
    sourceRef: null,
    fingerprint: "fp",
    title: "Titre",
    detail: "",
    rationale: "",
    pageUrl: null,
    priority: "HIGH",
    effort: "SMALL",
    kind: "CODE",
    status: "APPROVED",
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
    firstSeenAt: OLD,
    lastSeenAt: OLD,
    decidedAt: null,
    createdAt: OLD,
    updatedAt: OLD,
    site: { id: "s1", name: "Mon site", domain: "exemple.fr", archived: false },
    ...over,
  };
}

function list(items: RecommendationDto[], a?: AttenteDto | null): string {
  const noop = vi.fn();
  const props: RecommendationListProps = {
    items,
    total: items.length,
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
    attente: a,
  };
  return renderToStaticMarkup(createElement(RecommendationList, props));
}

describe("RecommendationList : ligne d'attente", () => {
  it("approuvée : raison de l'attente", () => {
    expect(list([recDto({})], attente({ byRecommendation: { r1: cap } }))).toContain("En attente : plafond de PR ouvertes atteint, 5 sur 5");
  });
  it("approuvée sans données : raison indisponible", () => {
    expect(list([recDto({})])).toContain("En attente : raison indisponible");
  });
  it("action manuelle : badge « À faire à la main »", () => {
    const h = list([recDto({ kind: "EXTERNAL_MANUAL", status: "PROPOSED" })]);
    expect(h).toContain("À faire à la main");
    expect(h).not.toContain("En attente");
  });
  it("autre statut : aucune ligne", () => {
    const h = list([recDto({ status: "PROPOSED" })], attente());
    expect(h).not.toContain("En attente");
    expect(h).not.toContain("À faire à la main");
  });
});
