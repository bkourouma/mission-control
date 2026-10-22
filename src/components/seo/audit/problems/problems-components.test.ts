import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { NoAuditState, PurgedAuditState } from "../empty-states";
import { CheckSettings, DisabledCheckRow } from "./check-settings";
import {
  FIXTURE_CHECK_A,
  FIXTURE_CHECK_SITE,
  FIXTURE_DISABLED_ID,
  FIXTURE_PROBLEMS,
  FIXTURE_PROBLEMS_DISABLED,
  FIXTURE_PROBLEMS_RECALC,
} from "./fixtures-problems";
import { CREATE_TASK_TIP } from "../create-task-button";
import { LINKS_TRUNCATED_NOTE, parseProblemsSearch, type ProblemsScreenData } from "./problems-logic";
import { ProblemsScreen } from "./problems-screen";

const norm = (s: string) => s.replace(/[  ]/g, " ");
const rendre = (data: ProblemsScreenData, raw: Record<string, string> = {}) =>
  norm(renderToStaticMarkup(createElement(ProblemsScreen, { data, search: parseProblemsSearch(raw) })));

describe("ProblemsScreen (rendu statique)", () => {
  it("audit normal : compteurs, tableau, export, contrôles personnalisés, gestion des contrôles", () => {
    const html = rendre(FIXTURE_PROBLEMS);
    expect(html).toContain("Problèmes détectés");
    expect(html).toContain("Problèmes par niveau");
    expect(html).toContain("Problèmes détectés par l");
    expect(html).toContain(FIXTURE_CHECK_A.label);
    expect(html).toContain("Contrôles personnalisés");
    expect(html).toContain('href="/seo/site-1/audit/pages"');
    expect(html).toContain("Gérer les contrôles");
    expect(html).toContain("export/problemes");
    expect(html).not.toContain("Contrôles désactivés");
    expect(html).not.toContain("Détail du contrôle");
    expect(html).not.toContain(LINKS_TRUNCATED_NOTE.slice(0, 30));
  });

  it("?controle= ouvre le détail : explication, pages concernées, réglages", () => {
    const html = rendre(FIXTURE_PROBLEMS, { controle: FIXTURE_CHECK_A.id });
    expect(html).toContain("Détail du contrôle");
    expect(html).toContain("Pourquoi c&#x27;est un problème");
    expect(html).toContain("Comment corriger");
    expect(html).toContain("Réglages du contrôle");
    expect(html).toContain("Niveau par défaut");
  });

  it("contrôle de site : détail sans panneau de pages exclu, réglages présents", () => {
    const html = rendre(FIXTURE_PROBLEMS, { controle: FIXTURE_CHECK_SITE.id });
    expect(html).toContain("Détail du contrôle");
    expect(html).toContain("Réglages du contrôle");
  });

  it("recalcul et liens tronqués : explication affichée", () => {
    const html = rendre(FIXTURE_PROBLEMS_RECALC);
    expect(html).toContain("plafonné le nombre de liens");
  });

  it("contrôles désactivés : section dédiée avec « Réactiver », niveau modifié signalé", () => {
    const html = rendre(FIXTURE_PROBLEMS_DISABLED);
    expect(html).toContain("Contrôles désactivés");
    expect(html).toContain("Réactiver");
    expect(html).toContain("Rétablir");
  });

  it("contrôle désactivé ouvert par l'adresse : message « désactivé »", () => {
    const html = rendre(FIXTURE_PROBLEMS_DISABLED, { controle: FIXTURE_DISABLED_ID });
    expect(html).toContain("Ce contrôle est désactivé");
  });

  it("filtre de l'adresse : phrase du filtre et lien pour tout voir", () => {
    const html = rendre(FIXTURE_PROBLEMS, { niveau: "ERROR" });
    expect(html).toContain("Filtre actif");
    expect(html).toContain("Niveau : Erreur");
    expect(html).toContain("Voir tous les problèmes");
  });

  it("filtre invalide ignoré", () => {
    expect(rendre(FIXTURE_PROBLEMS, { niveau: "xx", rapport: "zz" })).not.toContain("Filtre actif");
  });
});

describe("états sans audit", () => {
  it("aucun audit", () => {
    expect(renderToStaticMarkup(createElement(NoAuditState))).toContain("Aucun audit");
  });
  it("audit purgé", () => {
    expect(renderToStaticMarkup(createElement(PurgedAuditState))).toContain("Audit purgé");
  });
});

describe("CheckSettings (rendu statique)", () => {
  it("bloc complet : interrupteur, niveau, niveau par défaut, pas de « Rétablir » au niveau par défaut", () => {
    const html = norm(renderToStaticMarkup(createElement(CheckSettings, { siteId: "s1", check: FIXTURE_CHECK_A })));
    expect(html).toContain('role="switch"');
    expect(html).toContain("Erreur");
    expect(html).toContain("Avertissement");
    expect(html).toContain("Remarque");
    expect(html).toContain("Niveau par défaut");
    expect(html).not.toContain("Rétablir");
  });
  it("niveau modifié : bouton « Rétablir »", () => {
    const check = { ...FIXTURE_CHECK_A, severity: FIXTURE_CHECK_A.defaultSeverity === "ERROR" ? ("NOTICE" as const) : ("ERROR" as const) };
    expect(renderToStaticMarkup(createElement(CheckSettings, { siteId: "s1", check }))).toContain("Rétablir");
  });
  it("contrôle informatif : aucun réglage", () => {
    const html = renderToStaticMarkup(createElement(CheckSettings, { siteId: "s1", check: { ...FIXTURE_CHECK_A, informational: true } }));
    expect(html).toContain("informatif");
    expect(html).not.toContain('role="switch"');
  });
  it("ligne compacte : libellé et interrupteur étiquetés", () => {
    const html = norm(renderToStaticMarkup(createElement(CheckSettings, { siteId: "s1", check: { ...FIXTURE_CHECK_A, enabled: false }, compact: true })));
    expect(html).toContain(FIXTURE_CHECK_A.label.replace(/'/g, "&#x27;"));
    expect(html).toContain("Désactivé");
    expect(html).toContain("Activer");
  });
  it("ligne de contrôle désactivé", () => {
    const html = renderToStaticMarkup(createElement("ul", null, createElement(DisabledCheckRow, { siteId: "s1", check: { ...FIXTURE_CHECK_A, enabled: false } })));
    expect(html).toContain("Réactiver");
  });
});

describe("Bouton « Créer une tâche » (écran Problèmes)", () => {
  const compte = (html: string) => (html.match(/<button[^>]*aria-label="Créer une tâche : /g) ?? []).length;

  it("liste : un bouton désactivé par problème, avec l'infobulle", () => {
    const html = rendre(FIXTURE_PROBLEMS);
    expect(compte(html)).toBe(FIXTURE_PROBLEMS.issues.length);
    const bouton = /<button[^>]*aria-label="Créer une tâche : [^>]*>/.exec(html)?.[0] ?? "";
    expect(bouton).toContain('disabled=""');
    expect(bouton).toContain('aria-disabled="true"');
    expect(html).toContain(norm(CREATE_TASK_TIP).replace("'", "&#x27;"));
  });

  it("détail d'un contrôle en échec : un bouton de plus, pour ce contrôle", () => {
    const html = rendre(FIXTURE_PROBLEMS, { controle: FIXTURE_CHECK_A.id });
    expect(compte(html)).toBe(FIXTURE_PROBLEMS.issues.length + 1);
    expect(html).toContain(`aria-label="Créer une tâche : ${FIXTURE_CHECK_A.label}"`);
  });

  it("aucun problème : aucun bouton", () => {
    const vide = { ...FIXTURE_PROBLEMS, issues: [], totals: { checks: 0, occurrences: 0, error: 0, warning: 0, notice: 0 } };
    expect(compte(rendre(vide))).toBe(0);
  });

  it("contrôle désactivé sans problème : pas de bouton dans le détail", () => {
    const html = rendre(FIXTURE_PROBLEMS_DISABLED, { controle: FIXTURE_DISABLED_ID });
    expect(compte(html)).toBe(FIXTURE_PROBLEMS_DISABLED.issues.length);
  });
});
