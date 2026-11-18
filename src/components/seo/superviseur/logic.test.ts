import { describe, expect, it } from "vitest";
import { NO_CHANGE_PREFIX, NO_CHANGE_UNCONFIRMED_PREFIX, RECOMMENDATION_KINDS, RECOMMENDATION_STATUSES, type RecommendationStatus } from "@/lib/seo/superviseur/types";
import {
  DEFAULT_FILTERS,
  STAGES,
  ageLabel,
  apiErrorText,
  actionErrorText,
  applyConfirmation,
  applyVerb,
  isActionRefusal,
  conflictPassId,
  dismissWarning,
  filtersFromSearch,
  filtersToSearch,
  hasActiveFilters,
  isConflict,
  isNoChangeReason,
  isNotFound,
  listQuery,
  passErrorLines,
  passSummary,
  rowActions,
  seenLabel,
  stageOf,
  stageTotals,
  statusesOfFilters,
  supervisorHrefForSite,
} from "./logic";
import { bannerText } from "./supervisor-banner";
import type { InboxFilters } from "./types";

const zero = Object.fromEntries(RECOMMENDATION_STATUSES.map((s) => [s, 0])) as Record<RecommendationStatus, number>;
const apiError = (status: number, message: string, code?: string, body?: Record<string, unknown>) =>
  Object.assign(new Error(message), { name: "ApiError", status, errorCode: code, body });

describe("étapes", () => {
  it("chaque statut appartient à exactement une étape", () => {
    for (const status of RECOMMENDATION_STATUSES) {
      expect(STAGES.filter((s) => s.statuses.includes(status))).toHaveLength(1);
    }
    expect(STAGES.flatMap((s) => s.statuses).length).toBe(RECOMMENDATION_STATUSES.length);
  });

  it("regroupe les statuts comme le contrat", () => {
    expect(stageOf("PROPOSED")).toBe("decide");
    for (const s of ["APPROVED", "IN_PROGRESS", "PR_OPEN", "INTEGRATED"] as const) expect(stageOf(s)).toBe("running");
    expect(stageOf("READY_TO_MERGE")).toBe("ready");
    expect(stageOf("MERGED")).toBe("done");
    expect(stageOf("DONE")).toBe("done");
    expect(stageOf("DISMISSED")).toBe("closed");
    expect(stageOf("FAILED")).toBe("closed");
  });

  it("additionne les compteurs par étape (statut absent = 0)", () => {
    const totals = stageTotals({ ...zero, PROPOSED: 5, APPROVED: 1, IN_PROGRESS: 2, PR_OPEN: 3, INTEGRATED: 4, READY_TO_MERGE: 7, MERGED: 2, DONE: 6, DISMISSED: 9, FAILED: 1 });
    expect(totals).toEqual({ decide: 5, running: 10, ready: 7, done: 8, closed: 10 });
    expect(stageTotals({})).toEqual({ decide: 0, running: 0, ready: 0, done: 0, closed: 0 });
  });
});

describe("filtres", () => {
  it("par défaut : étape « À décider », tri par priorité", () => {
    expect(listQuery(DEFAULT_FILTERS, { limit: 50, offset: 0 })).toBe("status=PROPOSED&sort=priority&limit=50&offset=0");
    expect(statusesOfFilters(DEFAULT_FILTERS)).toEqual(["PROPOSED"]);
  });

  it("le statut précis prime sur l'étape ; aucune étape = tous les statuts", () => {
    expect(statusesOfFilters({ stage: "running", status: "PR_OPEN" })).toEqual(["PR_OPEN"]);
    expect(statusesOfFilters({ stage: "running", status: "" })).toEqual(["APPROVED", "IN_PROGRESS", "PR_OPEN", "INTEGRATED", "VERIFYING"]);
    expect(statusesOfFilters({ stage: "", status: "" })).toBeNull();
  });

  it("construit la requête de l'API avec tous les filtres", () => {
    const f: InboxFilters = { site: "s1", stage: "", status: "FAILED", priority: "HIGH", kind: "CODE", source: "AUDIT", q: "  balise  " };
    const p = new URLSearchParams(listQuery(f, { limit: 20, offset: 40 }));
    expect(Object.fromEntries(p)).toEqual({ site: "s1", status: "FAILED", priority: "HIGH", kind: "CODE", source: "AUDIT", q: "balise", sort: "priority", limit: "20", offset: "40" });
  });

  it("l'adresse de la page : aller-retour sans perte", () => {
    const cases: InboxFilters[] = [
      DEFAULT_FILTERS,
      { ...DEFAULT_FILTERS, stage: "" },
      { ...DEFAULT_FILTERS, stage: "ready" },
      { ...DEFAULT_FILTERS, stage: "", status: "DISMISSED", site: "abc", priority: "LOW", kind: "WORDPRESS_DRAFT", source: "POSITIONS", q: "titre" },
    ];
    for (const f of cases) expect(filtersFromSearch(filtersToSearch(f))).toEqual(f);
  });

  it("sans paramètre : filtres par défaut ; valeurs inconnues ignorées", () => {
    expect(filtersFromSearch("")).toEqual(DEFAULT_FILTERS);
    expect(filtersToSearch(DEFAULT_FILTERS)).toBe("");
    expect(hasActiveFilters(DEFAULT_FILTERS)).toBe(false);
    const f = filtersFromSearch("etape=nimporte&statut=XX&priorite=URGENT&type=Z&source=Y");
    expect(f).toEqual(DEFAULT_FILTERS);
  });

  it("« etape=tout » affiche toutes les étapes ; un statut précis supprime l'étape", () => {
    expect(filtersFromSearch("etape=tout").stage).toBe("");
    expect(filtersFromSearch("statut=FAILED&etape=ready")).toMatchObject({ stage: "", status: "FAILED" });
    expect(hasActiveFilters(filtersFromSearch("etape=tout"))).toBe(true);
  });

  it("lien depuis un site : toutes les étapes de ce site", () => {
    const href = supervisorHrefForSite("a b");
    expect(href).toBe("/seo/superviseur?site=a%20b&etape=tout");
    expect(filtersFromSearch(href.split("?")[1])).toMatchObject({ site: "a b", stage: "", status: "" });
  });
});

describe("actions par ligne", () => {
  const rec = (status: RecommendationStatus, kind: "CODE" | "EXTERNAL_MANUAL" = "CODE") => ({ status, kind });

  it("À examiner : Appliquer et Rejeter, pas Rouvrir", () => {
    expect(rowActions(rec("PROPOSED"))).toEqual({ apply: "apply", dismiss: true, reopen: false, done: false });
  });
  it("Rejetée : seulement Rouvrir", () => {
    expect(rowActions(rec("DISMISSED"))).toEqual({ apply: null, dismiss: false, reopen: true, done: false });
  });
  it("En échec : Relancer et Rejeter ; Approuvée : Relancer et Rejeter", () => {
    expect(rowActions(rec("FAILED"))).toEqual({ apply: "retry", dismiss: true, reopen: false, done: false });
    expect(rowActions(rec("APPROVED"))).toEqual({ apply: "retry", dismiss: true, reopen: false, done: false });
  });
  it("En cours et prête à fusionner : on peut rejeter, pas appliquer", () => {
    for (const s of ["IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE"] as const) {
      expect(rowActions(rec(s))).toEqual({ apply: null, dismiss: true, reopen: false, done: false });
    }
  });
  it("Marquer comme fait : manuelle, brouillon WordPress ou automatique, approuvée ou en cours seulement", () => {
    for (const kind of ["EXTERNAL_MANUAL", "WORDPRESS_DRAFT", "EXTERNAL_AUTO"] as const) {
      expect(rowActions({ status: "APPROVED", kind }).done).toBe(true);
      expect(rowActions({ status: "IN_PROGRESS", kind }).done).toBe(true);
      for (const status of ["PROPOSED", "FAILED", "DONE", "DISMISSED"] as const) expect(rowActions({ status, kind }).done).toBe(false);
    }
    expect(rowActions({ status: "APPROVED", kind: "CODE" }).done).toBe(false);
    expect(rowActions({ status: "IN_PROGRESS", kind: "CODE" }).done).toBe(false);
  });
  it("avertissement de rejet pour une exécution ou une pull request déjà lancée", () => {
    for (const status of ["IN_PROGRESS", "PR_OPEN", "INTEGRATED", "READY_TO_MERGE"] as const) {
      expect(dismissWarning({ status })).toBe("L'exécution ou la proposition de modification (PR) déjà lancée n'est pas annulée automatiquement : fermez-la sur GitHub si besoin.");
    }
    for (const status of ["PROPOSED", "APPROVED", "FAILED", "DONE", "MERGED"] as const) expect(dismissWarning({ status })).toBeNull();
  });
  it("États finaux : aucune action", () => {
    for (const s of ["DONE", "MERGED"] as const) expect(rowActions(rec(s))).toEqual({ apply: null, dismiss: false, reopen: false, done: false });
  });
});

describe("confirmation d'application", () => {
  it("explique chaque type d'action sans jamais promettre une publication", () => {
    const texts = RECOMMENDATION_KINDS.map((kind) => {
      const c = applyConfirmation({ kind, status: "PROPOSED" });
      expect(c.title.endsWith("?")).toBe(true);
      expect(c.steps.length).toBeGreaterThan(0);
      expect(c.confirmLabel.length).toBeGreaterThan(0);
      return [c.title, c.intro, ...c.steps].join(" ");
    });
    expect(texts[RECOMMENDATION_KINDS.indexOf("CODE")]).toMatch(/proposition de modification/);
    expect(texts[RECOMMENDATION_KINDS.indexOf("WORDPRESS_DRAFT")]).toMatch(/brouillon/);
    expect(texts[RECOMMENDATION_KINDS.indexOf("EXTERNAL_MANUAL")]).toMatch(/vous/);
    expect(texts[RECOMMENDATION_KINDS.indexOf("EXTERNAL_AUTO")]).toMatch(/journal/);
  });
  it("action manuelle : marche à suivre puis « Marquer comme fait »", () => {
    const c = applyConfirmation({ kind: "EXTERNAL_MANUAL", status: "PROPOSED" });
    expect(c.title).toBe("Préparer la marche à suivre ?");
    expect(c.confirmLabel).toBe("Préparer la marche à suivre");
    expect(c.steps.join(" ")).toMatch(/passe en cours : la marche à suivre apparaît dans son détail/);
    expect(c.steps.join(" ")).toMatch(/cliquez sur « Marquer comme fait »/);
  });
  it("brouillon WordPress : coût de l'IA et plafond mensuel signalés", () => {
    const c = applyConfirmation({ kind: "WORDPRESS_DRAFT", status: "PROPOSED" });
    expect(c.steps).toContain("La rédaction utilise l'IA et peut entraîner un coût (plafond mensuel de rédaction respecté). Le texte est envoyé en brouillon, jamais publié.");
  });
  it("le bouton dit « Relancer » après un échec", () => {
    expect(applyConfirmation({ kind: "CODE", status: "APPROVED" }).confirmLabel).toBe("Relancer");
    expect(applyConfirmation({ kind: "CODE", status: "FAILED" }).confirmLabel).toBe("Réessayer");
    expect(applyConfirmation({ kind: "CODE", status: "PROPOSED" }).confirmLabel).toBe("Appliquer");
  });
});

describe("textes", () => {
  const now = new Date("2026-10-27T12:00:00.000Z");
  it("ancienneté en français", () => {
    expect(ageLabel("2026-10-27T11:59:50.000Z", now)).toBe("à l'instant");
    expect(ageLabel("2026-10-27T11:30:00.000Z", now)).toBe("il y a 30 min");
    expect(ageLabel("2026-10-27T09:00:00.000Z", now)).toBe("il y a 3 h");
    expect(ageLabel("2026-10-26T11:00:00.000Z", now)).toBe("il y a 1 jour");
    expect(ageLabel("2026-10-20T12:00:00.000Z", now)).toBe("il y a 7 jours");
    expect(ageLabel("2026-08-01T12:00:00.000Z", now)).toBe("il y a 2 mois");
    expect(ageLabel("2026-10-27T13:00:00.000Z", now)).toBe("à l'instant");
    expect(ageLabel(null, now)).toBe("—");
    expect(ageLabel("n'importe quoi", now)).toBe("—");
  });
  it("nombre de fois vue", () => {
    expect(seenLabel(1)).toBe("vue 1 fois");
    expect(seenLabel(4)).toBe("vue 4 fois");
  });
  it("résumé et erreurs d'un passage", () => {
    expect(passErrorLines("a\n\n  b  \r\nc")).toEqual(["a", "b", "c"]);
    expect(passErrorLines("")).toEqual([]);
    expect(passErrorLines("accès refusé token=abcdef123456789\nok")).toEqual(["accès refusé token=[masqué]", "ok"]);
    expect(passSummary({ sitesChecked: 4, newRecommendations: 7, errors: "" })).toBe("4 sites inspectés, 7 nouvelles recommandations, aucune erreur");
    expect(passSummary({ sitesChecked: 1, newRecommendations: 1, errors: "site x : échec" })).toBe("1 site inspecté, 1 nouvelle recommandation, 1 erreur");
  });
  it("texte du bandeau de la page d'accueil", () => {
    expect(bannerText({ ...zero, READY_TO_MERGE: 2, PROPOSED: 3, PR_OPEN: 1 })).toBe("2 prêtes à fusionner · 3 à décider · 1 en cours");
    expect(bannerText({ ...zero, READY_TO_MERGE: 1 })).toBe("1 prête à fusionner");
    expect(bannerText(zero)).toMatch(/Aucune recommandation/);
    expect(bannerText(null)).toMatch(/au même endroit/);
    expect(bannerText(null)).not.toMatch(/appliquez|suivez/);
    expect(bannerText({ ...zero, APPROVED: 38 })).toBe("38 approuvées en attente de lancement");
    expect(bannerText({ ...zero, APPROVED: 1, PR_OPEN: 2, PROPOSED: 1 })).toBe("1 à décider · 1 approuvée en attente de lancement · 2 en cours");
  });
});

describe("messages d'erreur", () => {
  it("route absente (404 sans message) : fonction pas encore disponible", () => {
    expect(apiErrorText(apiError(404, "Erreur 404"), "appliquer")).toBe("Cette fonction n'est pas encore disponible sur ce serveur.");
    expect(isNotFound(apiError(404, "x"))).toBe(true);
  });
  it("recommandation introuvable : message du serveur", () => {
    expect(apiErrorText(apiError(404, "Recommandation introuvable (abc)."), "rejeter")).toBe("Recommandation introuvable (abc).");
  });
  it("conflit : message du serveur ou message par défaut", () => {
    expect(apiErrorText(apiError(409, "Le statut a changé entre-temps, rechargez."), "rejeter")).toBe("Le statut a changé entre-temps, rechargez.");
    expect(apiErrorText(apiError(409, "Erreur 409"), "passage")).toMatch(/a changé entre-temps/);
    expect(isConflict(apiError(409, "x"))).toBe(true);
    expect(isConflict(apiError(500, "x"))).toBe(false);
  });
  it("plafond atteint : la recommandation reste Approuvée et peut être relancée", () => {
    const text = actionErrorText(apiError(422, "Plafond mensuel atteint.", "PLAFOND_ATTEINT"), "appliquer");
    expect(text).toBe("Plafond mensuel atteint. La recommandation reste « Approuvée » : vous pourrez la relancer plus tard.");
  });
  it("chaque code : message du serveur PLUS consigne", () => {
    const cases: [number, string, string | null][] = [
      [404, "INTROUVABLE", null],
      [409, "DEJA_EN_COURS", "Patientez la fin de l'exécution en cours ; la liste est rechargée."],
      [409, "STATUT_REFUSE", "Le statut a changé entre-temps ; la liste est rechargée."],
      [422, "PREREQUIS_MANQUANT", "Une fois le point réglé, relancez l'action."],
      [422, "PLAFOND_ATTEINT", "La recommandation reste « Approuvée » : vous pourrez la relancer plus tard."],
      [409, "TYPE_REFUSE", "Cette modification suit son propre cycle (proposition de modification (PR), test, fusion par vos soins)."],
      [422, "INVALIDE", null],
    ];
    for (const [status, code, hint] of cases) {
      const text = actionErrorText(apiError(status, "Message précis du serveur.", code), "appliquer");
      expect(text).toBe(hint ? `Message précis du serveur. ${hint}` : "Message précis du serveur.");
    }
  });
  it("sans message serveur : texte par code", () => {
    expect(actionErrorText(apiError(422, "Erreur 422", "PREREQUIS_MANQUANT"), "appliquer")).toMatch(/^Un prérequis manque pour lancer cette action \(dépôt ou WordPress non relié, site archivé\)\. Une fois le point réglé, relancez l'action\./);
    expect(actionErrorText(apiError(409, "", "DEJA_EN_COURS"), "fait")).toMatch(/déjà en cours.*Patientez/);
    expect(actionErrorText(apiError(422, "Erreur 422", "INVALIDE"), "fait")).toBe("La demande n'est pas valide.");
  });
  it("aucun secret dans le message", () => {
    const text = actionErrorText(apiError(422, "Échec avec ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD", "PREREQUIS_MANQUANT"), "appliquer");
    expect(text).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD");
  });
  it("isActionRefusal : 409/422 avec code connu seulement", () => {
    expect(isActionRefusal(apiError(409, "x", "STATUT_REFUSE"))).toBe(true);
    expect(isActionRefusal(apiError(422, "x", "PLAFOND_ATTEINT"))).toBe(true);
    expect(isActionRefusal(apiError(404, "x", "INTROUVABLE"))).toBe(false);
    expect(isActionRefusal(apiError(409, "x", "AUTRE"))).toBe(false);
    expect(isActionRefusal(apiError(409, "x"))).toBe(false);
    expect(isActionRefusal(new TypeError("x"))).toBe(false);
  });
  it("identifiant du passage déjà en cours (409)", () => {
    expect(conflictPassId(apiError(409, "Déjà en cours", undefined, { error: "x", passId: "p42" }))).toBe("p42");
    expect(conflictPassId(apiError(409, "Déjà en cours"))).toBeNull();
    expect(conflictPassId(undefined)).toBeNull();
  });
  it("session expirée, erreur serveur, réseau, inconnue", () => {
    expect(apiErrorText(apiError(401, "Non authentifié."), "liste")).toMatch(/session a expiré/);
    expect(apiErrorText(apiError(500, "Erreur 500"), "liste")).toBe("La liste des recommandations n'a pas pu être chargée.");
    expect(apiErrorText(new TypeError("fetch failed"), "liste")).toMatch(/ne répond pas/);
    expect(apiErrorText("bizarre", "appliquer")).toBe("L'application de la recommandation a échoué.");
    expect(apiErrorText(undefined, "passage")).toBe("Le passage n'a pas pu être lancé.");
  });
});

describe("RESOLVED et étape « closed »", () => {
  it("chaque statut appartient à exactement une étape", () => {
    for (const status of RECOMMENDATION_STATUSES) {
      expect(STAGES.filter((st) => st.statuses.includes(status))).toHaveLength(1);
    }
    expect(stageOf("RESOLVED")).toBe("closed");
  });
  it("stageTotals compte RESOLVED dans « closed »", () => {
    expect(stageTotals({ ...zero, RESOLVED: 3, DISMISSED: 1, FAILED: 2 }).closed).toBe(6);
    expect(STAGES.find((st) => st.id === "closed")?.label).toBe("Rejeté, résolu ou en échec");
  });
  it("le filtre statut=RESOLVED fait l'aller-retour URL", () => {
    const f = filtersFromSearch("statut=RESOLVED");
    expect(f.status).toBe("RESOLVED");
    expect(filtersToSearch(f)).toContain("statut=RESOLVED");
    expect(filtersFromSearch(filtersToSearch(f)).status).toBe("RESOLVED");
    expect(listQuery(f, { limit: 50, offset: 0 })).toContain("status=RESOLVED");
  });
  it("actions d'une recommandation résolue d'elle-même", () => {
    expect(rowActions({ status: "RESOLVED", kind: "CODE" })).toEqual({ apply: null, dismiss: true, reopen: true, done: false });
  });
  it("isNoChangeReason : seulement RESOLVED avec un préfixe « rien à modifier »", () => {
    expect(isNoChangeReason({ status: "RESOLVED", lastError: `${NO_CHANGE_PREFIX} : déjà conforme` })).toBe(true);
    expect(isNoChangeReason({ status: "RESOLVED", lastError: `${NO_CHANGE_UNCONFIRMED_PREFIX} : résumé` })).toBe(true);
    expect(isNoChangeReason({ status: "RESOLVED", lastError: "Timeout" })).toBe(false);
    expect(isNoChangeReason({ status: "FAILED", lastError: `${NO_CHANGE_PREFIX} : x` })).toBe(false);
    expect(isNoChangeReason({ status: "RESOLVED", lastError: null })).toBe(false);
  });
});

describe("applyVerb et confirmation par type", () => {
  it("verbe selon le statut", () => {
    expect(applyVerb({ status: "PROPOSED" })).toBe("Appliquer");
    expect(applyVerb({ status: "FAILED" })).toBe("Réessayer");
    expect(applyVerb({ status: "APPROVED" })).toBe("Relancer");
    expect(applyVerb({ status: "DONE" })).toBe("Appliquer");
  });
  const NOTE = "La cause de l'échec précédent est conservée dans le détail ; l'erreur est effacée au nouvel essai.";
  for (const kind of RECOMMENDATION_KINDS) {
    it(`${kind} : bouton, titre et note d'échec`, () => {
      const p = applyConfirmation({ kind, status: "PROPOSED" });
      const f = applyConfirmation({ kind, status: "FAILED" });
      const a = applyConfirmation({ kind, status: "APPROVED" });
      const manual = kind === "EXTERNAL_MANUAL";
      expect(p.confirmLabel).toBe(manual ? "Préparer la marche à suivre" : "Appliquer");
      expect(f.confirmLabel).toBe("Réessayer");
      expect(a.confirmLabel).toBe("Relancer");
      expect(`${p.intro} ${a.intro}`).not.toContain(NOTE);
      expect(f.intro).toContain(NOTE);
      expect(f.title).not.toMatch(/^Relancer/);
      if (!manual) {
        expect(f.title).toMatch(/^Réessayer/);
        expect(a.title).toMatch(/^Relancer/);
      }
    });
  }
});
