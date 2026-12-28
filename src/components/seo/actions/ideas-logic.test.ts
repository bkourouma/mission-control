import { describe, expect, it } from "vitest";
import type { SeoIdeaDto } from "@/lib/seo/actions/types";
import {
  DEFAULT_IDEAS_FILTER,
  IDEA_PRIORITY_VARIANTS,
  buildTaskOptions,
  countByType,
  filterIdeas,
  ideaPriorityText,
  ideasShownText,
  moreIdeasLabel,
  opportunityBreakdownText,
  opportunityScoreText,
  optimizeHref,
  rationaleRows,
  relativeRefreshLabel,
  sortIdeas,
  suggestedTaskPriority,
  toApiFilter,
} from "./ideas-logic";

const norm = (s: string) => s.replace(/[  ]/g, " ");

function idea(over: Partial<SeoIdeaDto>): SeoIdeaDto {
  return {
    id: "i", siteId: "s", type: "content", source: "gsc", page: null, keyword: null, title: "T", rationale: {},
    priority: "medium", status: "NEW", createdAt: "2026-10-10T10:00:00.000Z", updatedAt: "2026-10-10T10:00:00.000Z", lastSeenAt: "2026-10-10T10:00:00.000Z",
    opportunityScore: null, opportunity: null, rule: null, pageUrl: null,
    ...over,
  };
}

describe("optimizeHref", () => {
  const ok = { siteId: "s1", rule: "tracked-keyword-without-document", pageUrl: "https://exemple.com/location?a=1&b=2", keyword: "appartement à louer" };
  it("construit le lien avec l'adresse et le mot-clé encodés", () => {
    expect(optimizeHref(ok)).toBe("/seo/s1/redaction/optimiser?url=https%3A%2F%2Fexemple.com%2Flocation%3Fa%3D1%26b%3D2&motcle=appartement%20%C3%A0%20louer");
  });
  it("null hors de la règle, sans page ou sans mot-clé", () => {
    expect(optimizeHref({ ...ok, rule: "striking-distance" })).toBeNull();
    expect(optimizeHref({ ...ok, rule: null })).toBeNull();
    expect(optimizeHref({ ...ok, pageUrl: null })).toBeNull();
    expect(optimizeHref({ ...ok, pageUrl: "  " })).toBeNull();
    expect(optimizeHref({ ...ok, keyword: null })).toBeNull();
  });
});

describe("rationaleRows", () => {
  it("formate les clés du moteur en français, avec leurs unités", () => {
    const rows = rationaleRows({
      position_moyenne: 8.4, impressions: 1250, clics: 1, ctr_pct: 1.1, ctr_attendu_pct: 3.5, pages: 12, note_contenu: 38, sujets_manquants: 5, mots_cles: 18,
    });
    const byKey = Object.fromEntries(rows.map((r) => [r.key, [r.label, norm(r.value)]]));
    expect(byKey.position_moyenne).toEqual(["Position moyenne", "8,4"]);
    expect(byKey.impressions).toEqual(["Impressions", "1 250 impressions"]);
    expect(byKey.clics).toEqual(["Clics", "1 clic"]);
    expect(byKey.ctr_pct).toEqual(["Taux de clic (CTR)", "1,1 %"]);
    expect(byKey.ctr_attendu_pct[1]).toBe("3,5 %");
    expect(byKey.pages).toEqual(["Pages concernées", "12 pages"]);
    expect(byKey.note_contenu).toEqual(["Note de contenu", "38 / 100"]);
    expect(byKey.sujets_manquants[1]).toBe("5");
    expect(byKey.mots_cles[1]).toBe("18 mots-clés");
  });
  it("un pourcentage déjà exprimé de 0 à 100 n'est pas multiplié ni divisé", () => {
    expect(norm(rationaleRows({ ctr_pct: 0.9 })[0].value)).toBe("0,9 %");
    expect(norm(rationaleRows({ ctr_pct: 12.5 })[0].value)).toBe("12,5 %");
  });
  it("traduit la gravité, les booléens et les valeurs nulles", () => {
    const rows = rationaleRows({ gravite: "ERROR", dans_sitemap: true, controle: null });
    expect(rows.map((r) => r.value)).toEqual(["Erreur", "Oui", "—"]);
  });
  it("repli lisible pour une clé inconnue, liste vide sans justification", () => {
    expect(rationaleRows({ cle_inconnue: 1500.5 })[0].label).toBe("Cle inconnue");
    expect(rationaleRows(null)).toEqual([]);
    expect(rationaleRows(undefined)).toEqual([]);
  });
});

describe("variantes de priorité", () => {
  it("la priorité haute ressort, les autres restent neutres", () => {
    expect(IDEA_PRIORITY_VARIANTS).toEqual({ high: "urgent", medium: "secondary", low: "outline" });
  });
});

describe("affichage progressif", () => {
  it("annonce le nombre affiché et le prochain lot", () => {
    expect(ideasShownText(20, 112)).toBe("20 sur 112 idées");
    expect(ideasShownText(1, 1)).toBe("1 sur 1 idée");
    expect(moreIdeasLabel(20, 112)).toBe("Afficher 20 idées de plus");
    expect(moreIdeasLabel(100, 112)).toBe("Afficher 12 idées de plus");
    expect(moreIdeasLabel(112, 112)).toBeNull();
  });
});

describe("filtres, compteurs et tri", () => {
  const list = [
    idea({ id: "a", type: "content", priority: "low", createdAt: "2026-10-12T00:00:00.000Z" }),
    idea({ id: "b", type: "links", priority: "high", createdAt: "2026-10-01T00:00:00.000Z" }),
    idea({ id: "c", type: "links", priority: "high", createdAt: "2026-10-05T00:00:00.000Z", status: "DISMISSED" }),
    idea({ id: "d", type: "ux", priority: "medium" }),
  ];
  it("tri : priorité haute d'abord puis les plus récentes", () => {
    expect(sortIdeas(list).map((i) => i.id)).toEqual(["c", "b", "d", "a"]);
  });
  it("tri : priorité d'abord, puis score décroissant, idées sans score en dernier de leur priorité", () => {
    const scored = [
      idea({ id: "n1", priority: "high", opportunityScore: null }),
      idea({ id: "s5", priority: "low", opportunityScore: 5 }),
      idea({ id: "s40", priority: "low", opportunityScore: 40 }),
      idea({ id: "z", priority: "low", opportunityScore: 0 }),
      idea({ id: "n2", priority: "medium", opportunityScore: null }),
      idea({ id: "s5b", priority: "high", opportunityScore: 5 }),
    ];
    expect(sortIdeas(scored).map((i) => i.id)).toEqual(["s5b", "n1", "n2", "s40", "s5", "z"]);
  });
  it("filtres locaux", () => {
    expect(filterIdeas(list, DEFAULT_IDEAS_FILTER).map((i) => i.id).sort()).toEqual(["a", "b", "d"]);
    expect(filterIdeas(list, { type: "links", priority: "all", status: "ALL" })).toHaveLength(2);
    expect(filterIdeas(list, { type: "all", priority: "high", status: "DISMISSED" }).map((i) => i.id)).toEqual(["c"]);
  });
  it("filtre envoyé à l'accès : sans le type", () => {
    expect(toApiFilter(DEFAULT_IDEAS_FILTER)).toEqual({ status: "NEW" });
    expect(toApiFilter({ type: "ux", priority: "high", status: "ALL" })).toEqual({ priority: "high" });
  });
  it("compteurs par type", () => {
    const c = countByType(list);
    expect(c.links).toBe(2);
    expect(c.content).toBe(1);
    expect(c.strategy).toBe(0);
    expect(Object.keys(c)).toHaveLength(7);
  });
  it("texte de priorité", () => {
    expect(ideaPriorityText("high")).toBe("Priorité haute");
  });
});

describe("relativeRefreshLabel", () => {
  const now = new Date("2026-10-20T12:00:00.000Z");
  it.each([
    [null, "jamais"],
    ["illisible", "jamais"],
    ["2026-10-20T11:59:40.000Z", "à l'instant"],
    ["2026-10-20T11:55:00.000Z", "il y a 5 minutes"],
    ["2026-10-20T11:00:00.000Z", "il y a 1 heure"],
    ["2026-10-20T09:00:00.000Z", "il y a 3 heures"],
    ["2026-10-18T12:00:00.000Z", "il y a 2 jours"],
  ])("%s", (iso, expected) => {
    expect(relativeRefreshLabel(iso, now)).toBe(expected);
  });
});

describe("formulaire de tâche", () => {
  it("priorité proposée d'après l'idée", () => {
    expect(suggestedTaskPriority(idea({ priority: "high" }))).toBe("HIGH");
    expect(suggestedTaskPriority(idea({ priority: "low" }))).toBe("LOW");
  });
  it("omet les champs vides et valide la date", () => {
    expect(buildTaskOptions({ assignee: " ", dueDate: "", priority: "NORMAL" })).toEqual({ ok: true, options: { priority: "NORMAL" } });
    expect(buildTaskOptions({ assignee: "Awa", dueDate: "2026-11-02", priority: "HIGH" })).toEqual({
      ok: true,
      options: { assignee: "Awa", dueDate: "2026-11-02", priority: "HIGH" },
    });
    expect(buildTaskOptions({ assignee: "", dueDate: "2026-13-45", priority: "HIGH" }).ok).toBe(false);
  });
});

const bd = (over: Partial<NonNullable<SeoIdeaDto["opportunity"]>> = {}): SeoIdeaDto["opportunity"] => ({
  score: 60, gainClicks: 120, valuePerResult: 1, valueSource: "default", currency: null, effort: "medium", effortDivisor: 2, ...over,
});

describe("score d'opportunité", () => {
  it("libellé du score", () => {
    expect(norm(opportunityScoreText({ opportunityScore: 42 }))).toBe("Score d'opportunité : 42");
    expect(norm(opportunityScoreText({ opportunityScore: 12.5 }))).toBe("Score d'opportunité : 12,5");
    expect(opportunityScoreText({ opportunityScore: null })).toBe("Score non calculé");
  });
  it("décomposition sans objectif métier", () => {
    expect(norm(opportunityBreakdownText({ opportunity: bd() }) ?? "")).toBe(
      "≈ 120 clics par mois gagnables × valeur 1 (aucun objectif métier) ÷ effort moyen (2)",
    );
  });
  it("décomposition avec objectif métier et monnaie", () => {
    const t = norm(opportunityBreakdownText({ opportunity: bd({ valueSource: "goal", valuePerResult: 5000, currency: "XOF", effort: "small", effortDivisor: 1 }) }) ?? "");
    expect(t).toBe("≈ 120 clics par mois gagnables × valeur 5 000 XOF par résultat (objectif métier) ÷ effort petit (1)");
  });
  it("idées sans gain chiffré : texte dédié selon la règle, jamais « Score d'opportunité : 0 »", () => {
    for (const rule of ["audit-issue", "orphan-pages", "weakly-linked", "broken-internal-links"]) {
      expect(opportunityScoreText({ opportunityScore: 0, rule })).toBe("Gain non chiffré (correctif technique)");
    }
    for (const rule of ["low-content-score", "missing-topics"]) {
      expect(opportunityScoreText({ opportunityScore: 0, rule })).toBe("Gain non chiffré (amélioration du contenu)");
    }
    expect(norm(opportunityScoreText({ opportunityScore: 42, rule: "striking-distance" }))).toBe("Score d'opportunité : 42");
  });
  it("détail des idées sans gain chiffré", () => {
    const o = { opportunity: bd({ gainClicks: 0, score: 0 }) };
    const audit = (auditPriorityBasis?: SeoIdeaDto["auditPriorityBasis"]) => opportunityBreakdownText({ ...o, rule: "audit-issue", auditPriorityBasis }) ?? "";
    expect(audit("impressions")).toContain("La priorité vient de la gravité du problème et des impressions Search Console des pages concernées.");
    expect(audit("severity-visibility")).toContain("La priorité vient de la gravité du problème : ce défaut empêche la page d'apparaître dans Google, ses impressions ne sont donc pas prises en compte.");
    expect(audit("severity-custom")).toContain("La priorité vient de la gravité du problème : pour un contrôle personnalisé, les impressions ne sont pas prises en compte.");
    expect(audit("severity-custom")).not.toContain("Google");
    expect(audit("severity-visibility")).not.toContain("impressions Search Console des pages");
    expect(audit("severity-no-impressions")).toContain("La priorité vient de la gravité du problème. Les impressions Search Console ne sont pas disponibles");
    // idée ancienne (base inconnue ou champ absent) : gravité seule, sans affirmer Search Console
    for (const basis of ["unknown", null, undefined] as const) {
      expect(audit(basis)).toContain("La priorité vient de la gravité du problème. Pour mémoire");
      expect(audit(basis)).not.toContain("Search Console");
    }
    for (const rule of ["orphan-pages", "weakly-linked", "broken-internal-links"]) {
      expect(opportunityBreakdownText({ ...o, rule })).toContain("La priorité vient du nombre de pages et de liens concernés.");
    }
    for (const rule of ["low-content-score", "missing-topics"]) {
      expect(opportunityBreakdownText({ ...o, rule })).toContain("La priorité vient de la note du contenu ou du nombre de sujets manquants.");
    }
    expect(opportunityBreakdownText({ ...o, rule: "audit-issue" })).not.toContain("Aucun gain de clics");
  });
  it("gain nul, gain inconnu, décomposition absente", () => {
    expect(opportunityBreakdownText({ opportunity: bd({ gainClicks: 0, score: 0 }) })).toContain("Aucun gain de clics estimable");
    expect(norm(opportunityBreakdownText({ rule: "striking-distance", rationale: { impressions: 900 }, opportunity: bd({ gainClicks: 0, score: 0 }) }) ?? "")).toBe(
      "Gain non chiffré : d'après la courbe de clics, le taux de clics actuel atteint déjà celui attendu à la position visée. Pour mémoire, valeur 1 (aucun objectif métier) ; effort moyen (2).",
    );
    expect(opportunityBreakdownText({ opportunity: bd({ gainClicks: null, score: null }) })).toContain("Gain non estimable");
    expect(opportunityBreakdownText({ opportunity: null })).toBeNull();
  });
});
