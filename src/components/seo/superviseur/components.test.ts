import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RECOMMENDATION_STATUSES, type RecommendationStatus } from "@/lib/seo/superviseur/types";
import { FiltersBar } from "./filters-bar";
import { DEFAULT_FILTERS } from "./logic";
import { statusSelectPatch } from "./filters-bar-logic";
import { formatBlogBadge, parseKeywordsInput, toggleKeywordInInput } from "./create-blog-task-dialog";
import { PassHeader } from "./pass-header";
import { ReadyToMergeSection } from "./ready-to-merge-section";
import { StatusCounters } from "./status-counters";
import type { PassDto, RecommendationDto } from "./types";

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el).replace(/[  ]/g, " ").replace(/&#x27;/g, "'");
const noop = () => {};
const NOW = new Date("2026-10-27T12:00:00Z");

const pass = (over: Partial<PassDto> = {}): PassDto => ({
  id: "p1",
  startedAt: "2026-10-27T09:00:00Z",
  finishedAt: "2026-10-27T09:05:00Z",
  sitesChecked: 4,
  newRecommendations: 7,
  updatedRecommendations: 2,
  errors: "",
  trigger: "MANUAL",
  ...over,
});

const header = (props: Partial<Parameters<typeof PassHeader>[0]> = {}) =>
  html(createElement(PassHeader, { status: { last: pass(), running: null }, statusError: null, relaunching: false, relaunchError: null, onRelaunch: noop, now: NOW, ...props }));

describe("PassHeader", () => {
  it("dernier passage : heure relative, résumé et déclencheur", () => {
    const h = header();
    expect(h).toContain("Analyse de vos sites");
    expect(h).toContain("Tout relancer");
    expect(h).toContain("il y a 2 h");
    expect(h).toContain("4 sites inspectés, 7 nouvelles recommandations, aucune erreur");
    expect(h).toContain("À la demande");
    expect(h).not.toMatch(/ disabled(=|>| )/);
  });
  it("passage en cours : bouton désactivé, occupé, libellé dédié", () => {
    const h = header({ status: { last: pass(), running: pass({ finishedAt: null, startedAt: "2026-10-27T11:50:00Z" }) } });
    expect(h).toContain("Passage en cours…");
    expect(h).toMatch(/ disabled(=|>| )/);
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain("Passage en cours depuis 10 min");
  });
  it("relance demandée : bouton désactivé", () => {
    const h = header({ relaunching: true });
    expect(h).toContain("Passage en cours…");
    expect(h).toMatch(/ disabled(=|>| )/);
  });
  it("aucun passage encore", () => {
    expect(header({ status: { last: null, running: null } })).toContain("Aucun passage n'a encore eu lieu");
  });
  it("chargement : squelette accessible", () => {
    const h = header({ status: null });
    expect(h).toContain("Chargement de l'état du dernier passage");
    expect(h).not.toContain("Aucun passage");
  });
  it("erreurs : état non bloquant, relance et lignes d'erreur du passage", () => {
    const h = header({ statusError: "L'état du passage n'a pas pu être lu.", relaunchError: "Le passage n'a pas pu être lancé.", status: { last: pass({ errors: "Site A : délai dépassé\nSite B : accès refusé" }), running: null } });
    expect(h).toContain('role="alert"');
    expect(h).toContain("L'état du passage n'a pas pu être lu.");
    expect(h).toContain("Le passage n'a pas pu être lancé.");
    expect(h).toContain("2 erreurs du dernier passage");
    expect(h).toContain("Site B : accès refusé");
  });
});

const COUNTS = Object.fromEntries(RECOMMENDATION_STATUSES.map((s) => [s, 0])) as Record<RecommendationStatus, number>;

describe("StatusCounters", () => {
  it("cinq cartes avec nom accessible complet et état pressé", () => {
    const h = html(createElement(StatusCounters, { counts: { ...COUNTS, PROPOSED: 12, APPROVED: 1, PR_OPEN: 2 }, active: "decide", onSelect: noop }));
    expect(h).toContain('aria-label="À décider : 12"');
    expect(h).toContain('aria-label="En cours : 3"');
    expect(h).toContain('aria-label="Rejeté, résolu ou en échec : 0"');
    expect(h.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(h).toContain("Tout afficher");
  });
  it("« Prêt à fusionner » mis en évidence seulement quand > 0", () => {
    const on = html(createElement(StatusCounters, { counts: { ...COUNTS, READY_TO_MERGE: 2 }, active: "", onSelect: noop }));
    expect(on).toContain("border-ok");
    const off = html(createElement(StatusCounters, { counts: COUNTS, active: "", onSelect: noop }));
    expect(off).not.toContain("border-ok");
  });
  it("sans compteurs : squelettes", () => {
    const h = html(createElement(StatusCounters, { counts: null, active: "", onSelect: noop }));
    expect(h).toContain("À décider : chargement");
    expect(h).not.toContain("aria-pressed=\"false\"");
    expect(h.match(/<button/g)).toHaveLength(1);
  });
});

const rec = (over: Partial<RecommendationDto> = {}): RecommendationDto => ({
  id: "r1",
  siteId: "s1",
  source: "AUDIT",
  sourceRef: null,
  fingerprint: "f",
  title: "Ajouter des balises title",
  detail: "",
  rationale: "",
  pageUrl: null,
  priority: "HIGH",
  effort: "SMALL",
  kind: "CODE",
  status: "READY_TO_MERGE",
  claudeRunId: null,
  prUrl: "https://github.com/acme/site/pull/12",
  prNumber: 12,
  prState: "OPEN",
  ciState: "SUCCESS",
  integrationState: null,
  previewUrl: null,
  integrationBranch: null,
  integrationSha: null,
  lastError: null,
  dismissReason: null,
  seenCount: 1,
  firstSeenAt: "2026-10-27T09:00:00Z",
  lastSeenAt: "2026-10-27T09:00:00Z",
  decidedAt: null,
  createdAt: "2026-10-27T09:00:00Z",
  updatedAt: "2026-10-27T09:00:00Z",
  site: { id: "s1", name: "Site Alpha", domain: "alpha.test", archived: false },
  ...over,
});

describe("ReadyToMergeSection", () => {
  it("liste vide : rien", () => {
    expect(html(createElement(ReadyToMergeSection, { items: [], onOpenDetail: noop }))).toBe("");
  });
  it("titre avec effectif, étapes, site, lien PR sécurisé et bouton de détail", () => {
    const h = html(createElement(ReadyToMergeSection, { items: [rec(), rec({ id: "r2", site: null, siteId: "s9", prUrl: null })], onOpenDetail: noop }));
    expect(h).toContain("Prêt à fusionner (2)");
    expect(h).toContain("Ce que vous avez à faire");
    expect(h).toContain("Fusionnez la proposition de modification (PR)");
    expect(h).toContain("Site Alpha");
    expect(h).toContain("s9");
    expect(h).toContain('href="https://github.com/acme/site/pull/12"');
    expect(h).toContain('rel="noopener noreferrer"');
    expect(h.match(/Voir le détail/g)).toHaveLength(2);
  });
});

describe("statusSelectPatch", () => {
  it("un statut remplace l'étape ; vide ne touche que le statut", () => {
    expect(statusSelectPatch("FAILED")).toEqual({ status: "FAILED", stage: "" });
    expect(statusSelectPatch("")).toEqual({ status: "", stage: "decide" });
  });
});

describe("liste « Statut »", () => {
  it("propose tous les statuts, RESOLVED compris", () => {
    const h = html(createElement(FiltersBar, { filters: DEFAULT_FILTERS, sites: [], onChange: noop, onReset: noop } as never));
    expect(h).toContain('value="RESOLVED"');
    expect(h).toContain("Résolue d'elle-même");
  });
});

describe("Création manuelle de tâche de blog (mot-clé)", () => {
  it("PassHeader affiche le bouton « + Ajouter un blog (mot-clé) »", () => {
    const h = header({ onAddBlog: noop });
    expect(h).toContain("+ Ajouter un blog (mot-clé)");
    expect(h).not.toContain("<h1");
  });

  it("parseKeywordsInput découpe par virgule, point-virgule ou retour à la ligne et dédoublonne", () => {
    expect(parseKeywordsInput("  isolation combles, Isolation Combles\nrénovation énergétique ; pompe à chaleur  ")).toEqual([
      "isolation combles",
      "rénovation énergétique",
      "pompe à chaleur",
    ]);
  });

  it("toggleKeywordInInput ajoute ou retire un mot-clé sans doublon", () => {
    const step1 = toggleKeywordInInput("", "diagnostic immobilier");
    expect(parseKeywordsInput(step1)).toEqual(["diagnostic immobilier"]);
    const step2 = toggleKeywordInInput(step1, "audit énergétique");
    expect(parseKeywordsInput(step2)).toEqual(["diagnostic immobilier", "audit énergétique"]);
    const step3 = toggleKeywordInInput(step2, "Diagnostic Immobilier");
    expect(parseKeywordsInput(step3)).toEqual(["audit énergétique"]);
  });

  it("formatBlogBadge affiche le format MDX ou TS du profil de site", () => {
    expect(formatBlogBadge({ blogFormat: "MDX", blogFilePath: "content/ressources/blog/{slug}.mdx" })).toBe(
      "MDX (content/ressources/blog/{slug}.mdx)"
    );
    expect(formatBlogBadge({ blogFormat: "CODE_LIB", blogFilePath: "src/lib/blog.ts" })).toBe("src/lib/blog.ts");
  });
});
