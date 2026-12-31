import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_SITE_ALERT_SETTINGS, type SeoAlertDto } from "@/lib/seo/alerts/types";
import { AlertCard, AlertDetailView } from "./alert-card";
import { AlertsList } from "./alerts-list";
import { createDemoAlertsListApi } from "./demo-alerts-list";

const NOW = new Date("2026-10-22T12:00:00.000Z");
const norm = (s: string) => s.replace(/[  ]/g, " ");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => norm(renderToStaticMarkup(el));
const noop = () => {};

function alert(over: Partial<SeoAlertDto> = {}): SeoAlertDto {
  return {
    id: "a1", siteId: "s1", kind: "page_error", subject: "/panier", title: "La page /panier répond par une erreur 503",
    detail: { before: 200, after: 503, page: "https://exemple.example/panier", items: [{ label: "/panier", before: 200, after: 503 }], note: "Deux contrôles." },
    severity: "critical", status: "OPEN", firstSeenAt: "2026-10-19T12:00:00.000Z", lastSeenAt: "2026-10-19T12:00:00.000Z",
    resolvedAt: null, notifiedAt: null, autoResolved: false, ruleId: null, ...over,
  };
}
const card = (a: SeoAlertDto, extra: Record<string, unknown> = {}) =>
  html(createElement(AlertCard, { alert: a, siteId: "s1", now: NOW, onChangeStatus: noop, onCreateTask: async () => undefined, ...extra }));

describe("AlertsList (premier rendu)", () => {
  const h = html(createElement(AlertsList, { context: { siteId: "demo-site" }, api: createDemoAlertsListApi({ now: NOW }) }));
  it("filtres étiquetés avec leurs valeurs par défaut", () => {
    for (const label of ["Statut", "Type", "Gravité", "Période"]) expect(h).toContain(`>${label}</label>`);
    expect(h).toContain("<select");
    expect(h).toMatch(/<option value="OPEN" selected/);
    expect(h).toMatch(/<option value="30" selected/);
    expect(h).toContain("Récapitulatif hebdomadaire");
    expect(h).toContain("Toute la période");
  });
  it("état de chargement et interrupteur « Afficher les types désactivés »", () => {
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Chargement des alertes");
    expect(h).toContain("Afficher les types désactivés");
    expect(h).toContain('role="switch"');
    expect(h).toContain('aria-checked="false"');
    expect(h).not.toContain("<article");
  });
  it("indique « (désactivée) » dans le filtre de type pour les règles coupées", () => {
    const withDisabled = html(
      createElement(AlertsList, {
        context: { siteId: "demo-site" },
        api: createDemoAlertsListApi({ now: NOW }),
        initialSettings: { ...DEFAULT_SITE_ALERT_SETTINGS, leaveTop10: false },
      }),
    );
    expect(withDisabled).toContain("Sortie du top 10 (désactivée)");
    expect(withDisabled).not.toContain("Chute de position (désactivée)");
  });
});

describe("AlertCard", () => {
  it("gravité avec texte, type, statut, dates et lien externe sûr", () => {
    const h = card(alert());
    expect(h).toContain("Critique");
    expect(h).toContain("Page importante en erreur");
    expect(h).toContain(">Ouverte<");
    expect(h).toContain("il y a 3 jours");
    expect(h).toContain("19 octobre 2026");
    expect(h).toContain('href="https://exemple.example/panier"');
    expect(h).toContain('rel="noopener noreferrer"');
    expect(h).toContain('target="_blank"');
    expect(h).toContain("nouvel onglet");
  });
  it("détail replié par défaut avec aria-expanded", () => {
    const h = card(alert());
    expect(h).toContain('aria-expanded="false"');
    expect(h).toContain("Voir le détail");
    expect(h).not.toContain("Avant et après");
  });
  it("actions selon le statut et bouton de tâche", () => {
    const open = card(alert());
    expect(open).toContain("Marquer comme vue");
    expect(open).toContain("Résoudre");
    expect(open).toContain("Créer une tâche");
    const resolved = card(alert({ status: "RESOLVED", autoResolved: true, resolvedAt: "2026-10-20T00:00:00.000Z" }));
    expect(resolved).toContain("Rouvrir");
    expect(resolved).not.toContain("Marquer comme vue");
    expect(resolved).toContain("Résolue automatiquement");
  });
  it("message d'échec en role=alert et pas de détail sans contenu", () => {
    const h = card(alert({ detail: {}, kind: "digest" }), { error: "Échec." });
    expect(h).toContain('role="alert"');
    expect(h).toContain("Échec.");
    expect(h).not.toContain("Voir le détail");
    expect(h).toContain('href="/seo/s1/positions/vue-ensemble"');
  });
  it("affiche firstSeenAt, distingue lastSeenAt si différent, affiche beforeWeek → weekStart, ?appareil= et (désactivée)", () => {
    const h = card(
      alert({
        kind: "position_drop",
        firstSeenAt: "2026-10-12T08:00:00.000Z",
        lastSeenAt: "2026-10-19T12:00:00.000Z",
        detail: { before: 3, after: 14, beforeWeek: "2026-10-05", weekStart: "2026-10-19", device: "desktop", keyword: "logiciel syndic" },
      }),
      { disabledKind: true },
    );
    expect(h).toContain("Chute de position (désactivée)");
    expect(h).toContain("Apparue");
    expect(h).toContain('dateTime="2026-10-12T08:00:00.000Z"');
    expect(h).toContain("12 octobre 2026");
    expect(h).toContain("Dernier constat");
    expect(h).toContain('dateTime="2026-10-19T12:00:00.000Z"');
    expect(h).toContain("19 octobre 2026");
    expect(h).toContain("Référence : semaine du");
    expect(h).toContain('dateTime="2026-10-05"');
    expect(h).toContain("5 octobre 2026");
    expect(h).toContain('dateTime="2026-10-19"');
    expect(h).toContain('href="/seo/s1/positions/vue-ensemble?appareil=ordinateur"');
  });
});

describe("AlertDetailView", () => {
  it("avant → après, semaines comparées, page, lignes et note", () => {
    const h = html(
      createElement(AlertDetailView, {
        alert: alert({ detail: { ...alert().detail, beforeWeek: "2026-10-05", weekStart: "2026-10-19" } }),
        id: "d",
      }),
    );
    expect(h).toContain("Avant");
    expect(h).toContain("Après");
    expect(h).toContain("Semaines comparées");
    expect(h).toContain("5 octobre 2026");
    expect(h).toContain("19 octobre 2026");
    expect(h).toContain("503");
    expect(h).toContain("overflow-x-auto");
    expect(h).toContain('scope="col"');
    expect(h).toContain("Deux contrôles.");
    expect(h).toContain("https://exemple.example/panier");
  });
});
