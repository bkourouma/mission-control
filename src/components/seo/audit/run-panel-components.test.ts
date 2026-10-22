import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));

import { FIXTURE_RUN_QUEUED, FIXTURE_RUN_RUNNING, FIXTURE_RUN_SUCCESS } from "./fixtures-settings";
import { RecalcWatcher } from "./recalc-watcher";
import { AuditRunPanel } from "./run-panel";
import { RunProgress } from "./run-progress";
import { toRunProgressView } from "./runs-logic";

const base = { siteId: "s1", archived: false, activeRun: null, lastRun: null, scheduleText: null, truncatedPages: 0 };
const rendre = (props: Partial<Parameters<typeof AuditRunPanel>[0]> = {}) => renderToStaticMarkup(createElement(AuditRunPanel, { ...base, ...props }));

describe("AuditRunPanel", () => {
  it("cas simple : bouton actif, rien d'autre", () => {
    const html = rendre();
    expect(html).toContain("Lancer un audit");
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain("progressbar");
    expect(html).not.toContain("a échoué");
  });

  it("site archivé : bouton désactivé et explication", () => {
    const html = rendre({ archived: true });
    expect(html).toContain('disabled=""');
    expect(html).toContain("Ce site est archivé : aucun audit ne peut être lancé.");
  });

  it("audit en cours : progression, annulation, bouton désactivé", () => {
    const html = rendre({ activeRun: FIXTURE_RUN_RUNNING });
    expect(html).toContain('role="progressbar"');
    expect(html).toContain("Annuler");
    expect(html).toContain("pages explorées sur environ");
    expect(html).toContain("Un audit est en cours");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Lancer un audit/);
  });

  it("audit en file : « En attente »", () => {
    expect(rendre({ activeRun: FIXTURE_RUN_QUEUED })).toContain("En attente");
  });

  it("un audit terminé passé comme actif n'affiche pas de progression", () => {
    expect(rendre({ activeRun: FIXTURE_RUN_SUCCESS })).not.toContain("progressbar");
  });

  it("dernier échec : erreur telle quelle et date, sans bouton de relance", () => {
    const html = rendre({ lastRun: { ...FIXTURE_RUN_SUCCESS, status: "FAILED", error: "Le site ne répond pas.", finishedAt: "2026-10-20T03:00:00.000Z" } });
    expect(html).toContain("Le dernier audit a échoué");
    expect(html).toContain("Le site ne répond pas.");
    expect(html).toContain("20 octobre 2026 à 03:00");
    expect(html).not.toContain("Relancer");
  });

  it("un audit annulé n'est pas un échec", () => {
    expect(rendre({ lastRun: { ...FIXTURE_RUN_SUCCESS, status: "CANCELED" } })).not.toContain("a échoué");
  });

  it("pages tronquées : note avec infobulle", () => {
    const html = rendre({ truncatedPages: 4 });
    expect(html).toContain("4 pages ont un HTML plus long que la limite lue par le robot");
    expect(html).toContain('role="tooltip"');
  });

  it("planification affichée si présente", () => {
    const texte = "Audit quotidien à 02:00 (heure d'Abidjan, UTC), prochain passage demain vers 02:12";
    expect(rendre({ scheduleText: texte }).replace(/&#x27;/g, "'")).toContain(texte);
    expect(rendre()).not.toContain("Audit quotidien");
  });
});

describe("RecalcWatcher", () => {
  it("rend null si aucun recalcul", () => {
    expect(renderToStaticMarkup(createElement(RecalcWatcher, { siteId: "s1", recalculating: false }))).toBe("");
  });
  it("bandeau role=status avec icône animée", () => {
    const html = renderToStaticMarkup(createElement(RecalcWatcher, { siteId: "s1", recalculating: true }));
    expect(html).toContain('role="status"');
    expect(html.replace(/&#x27;/g, "'")).toContain("Recalcul de l'audit en cours : les chiffres vont se mettre à jour dans quelques secondes.");
    expect(html).toContain("animate-spin");
  });
});

describe("RunProgress : zones aria-live", () => {
  it("la durée écoulée n'est pas dans une zone aria-live", () => {
    const now = Date.parse("2026-10-21T02:04:05.000Z");
    const h = renderToStaticMarkup(createElement(RunProgress, { run: toRunProgressView(FIXTURE_RUN_RUNNING)!, now }));
    const zones = [...h.matchAll(/<(\w+)[^>]*aria-live="polite"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => m[2]);
    expect(zones.length).toBeGreaterThan(0);
    expect(zones.join(" ")).toContain("En cours");
    for (const z of zones) {
      expect(z).not.toContain("Durée écoulée");
      expect(z).not.toContain("3 min 05 s");
    }
    expect(h).toContain("3 min 05 s");
  });
});
