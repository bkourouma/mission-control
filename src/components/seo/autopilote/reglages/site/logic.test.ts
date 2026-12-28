import { describe, expect, it } from "vitest";
import { sitePolicyPatchSchema } from "@/lib/seo/autopilote/schemas";
import { DEFAULT_EDITORIAL_RULES_PATHS } from "@/lib/seo/autopilote/types";
import { emptyOverride, siteResponse } from "./fixtures";
import {
  buildSitePatch,
  describeMerging,
  describeWorking,
  draftFromResponse,
  formatSince,
  hasDraftChanges,
  inheritedText,
  linesToText,
  parseLines,
  parseNumber,
  suspensionCopy,
  validateDraft,
} from "./logic";
import type { SiteDraft } from "./logic";

const base = () => draftFromResponse(siteResponse());
const clone = (d: SiteDraft): SiteDraft => structuredClone(d);

describe("listes <-> texte", () => {
  it("une valeur par ligne, espaces, lignes vides et doublons écartés", () => {
    expect(parseLines("  a/b \r\n\n c \na/b\n")).toEqual(["a/b", "c"]);
    expect(parseLines("")).toEqual([]);
  });
  it("aller-retour", () => {
    expect(linesToText(["x", "y"])).toBe("x\ny");
    expect(parseLines(linesToText(["x", "y"]))).toEqual(["x", "y"]);
  });
  it("nombre : virgule décimale, vide = NaN", () => {
    expect(parseNumber(" 12,5 ")).toBe(12.5);
    expect(parseNumber("")).toBeNaN();
    expect(parseNumber("abc")).toBeNaN();
  });
});

describe("draftFromResponse", () => {
  it("sans surcharge : tout hérite, valeurs lues dans la politique générale", () => {
    const d = base();
    expect(Object.values(d).every((f) => !f.custom)).toBe(true);
    expect(d.maxMergesPerDay.value).toBe("3");
    expect(d.monthlyBudgetUsd.value).toBe("30");
    expect(d.editorialRulesPaths.value).toBe(linesToText(DEFAULT_EDITORIAL_RULES_PATHS));
    expect(d.keyPages.value).toBe("/");
  });
  it("champs renseignés = personnalisés, null = hérite", () => {
    const d = draftFromResponse(siteResponse({ override: emptyOverride({ enabled: false, maxOpenPrs: 2, keyPages: ["/", "/tarifs"], deployWorkflow: "deploy.yml", autoApproveKinds: ["CODE"] }) }));
    expect(d.enabled).toEqual({ custom: true, value: false });
    expect(d.maxOpenPrs).toEqual({ custom: true, value: "2" });
    expect(d.keyPages).toEqual({ custom: true, value: "/\n/tarifs" });
    expect(d.deployWorkflow).toEqual({ custom: true, value: "deploy.yml" });
    expect(d.autoApproveKinds).toEqual({ custom: true, value: ["CODE"] });
    expect(d.mergeEnabled.custom).toBe(false);
  });
  it("EXTERNAL_MANUAL n'est jamais retenu", () => {
    const d = draftFromResponse(siteResponse({ override: emptyOverride({ autoApproveKinds: ["CODE", "EXTERNAL_MANUAL"] }) }));
    expect(d.autoApproveKinds.value).toEqual(["CODE"]);
  });
});

describe("buildSitePatch", () => {
  it("aucune modification : patch vide", () => {
    expect(buildSitePatch(base(), base())).toEqual({});
    expect(hasDraftChanges(base(), base())).toBe(false);
  });
  it("n'envoie que les champs modifiés", () => {
    const d = clone(base());
    d.maxOpenPrs = { custom: true, value: "2" };
    d.enabled = { custom: true, value: false };
    expect(buildSitePatch(base(), d)).toEqual({ maxOpenPrs: 2, enabled: false });
  });
  it("passer en personnalisé sans changer la valeur envoie la valeur héritée", () => {
    const d = clone(base());
    d.maxMergesPerDay.custom = true;
    expect(buildSitePatch(base(), d)).toEqual({ maxMergesPerDay: 3 });
  });
  it("repasser en « comme le réglage général » envoie null", () => {
    const initial = draftFromResponse(siteResponse({ override: emptyOverride({ maxOpenPrs: 2, keyPages: ["/x"] }) }));
    const d = clone(initial);
    d.maxOpenPrs.custom = false;
    d.keyPages.custom = false;
    expect(buildSitePatch(initial, d)).toEqual({ maxOpenPrs: null, keyPages: null });
  });
  it("valeur personnalisée inchangée : rien n'est envoyé", () => {
    const initial = draftFromResponse(siteResponse({ override: emptyOverride({ maxOpenPrs: 2 }) }));
    const d = clone(initial);
    d.maxOpenPrs.value = " 2 ";
    expect(buildSitePatch(initial, d)).toEqual({});
  });
  it("listes : lignes nettoyées, doublons retirés ; liste vide permise", () => {
    const d = clone(base());
    d.protectedPaths = { custom: true, value: " src/a/** \n\nsrc/a/**\nsrc/b" };
    d.keyPages = { custom: true, value: "" };
    expect(buildSitePatch(base(), d)).toEqual({ protectedPaths: ["src/a/**", "src/b"], keyPages: [] });
  });
  it("types : ordre canonique, EXTERNAL_MANUAL écarté, ordre de cochage sans effet", () => {
    const d = clone(base());
    d.autoApproveKinds = { custom: true, value: ["EXTERNAL_AUTO", "CODE", "EXTERNAL_MANUAL"] };
    expect(buildSitePatch(base(), d)).toEqual({ autoApproveKinds: ["CODE", "EXTERNAL_AUTO"] });
    const e = clone(base());
    e.autoApprovePriorities = { custom: true, value: ["MEDIUM", "HIGH"] };
    expect(buildSitePatch(base(), e)).toEqual({ autoApprovePriorities: ["HIGH", "MEDIUM"] });
    const f = clone(e);
    f.autoApprovePriorities.value = ["HIGH", "MEDIUM"];
    expect(buildSitePatch(e, f)).toEqual({});
  });
  it("budget décimal, workflow nettoyé", () => {
    const d = clone(base());
    d.monthlyBudgetUsd = { custom: true, value: "12,5" };
    d.deployWorkflow = { custom: true, value: " deploy.yml " };
    expect(buildSitePatch(base(), d)).toEqual({ monthlyBudgetUsd: 12.5, deployWorkflow: "deploy.yml" });
  });
  it("le patch produit est accepté par le schéma du serveur", () => {
    const d = clone(base());
    d.enabled = { custom: true, value: true };
    d.autoApproveSources = { custom: true, value: ["AUDIT"] };
    d.maxApprovalsPerDay = { custom: true, value: "0" };
    d.protectedPaths = { custom: true, value: "src/x/**" };
    d.keyPages = { custom: true, value: "/tarifs\nhttps://exemple.com/a" };
    d.deployWorkflow = { custom: true, value: "deploy.yml" };
    d.weeklyAnalysis = { custom: false, value: true };
    const patch = buildSitePatch(base(), d);
    expect(sitePolicyPatchSchema.safeParse(patch).success).toBe(true);
  });
});

describe("POSITIONS, origine jamais approuvée seule", () => {
  it("n'apparaît ni dans l'héritage, ni dans une surcharge déjà enregistrée, ni dans le patch", () => {
    const resp = siteResponse();
    const withPos = {
      ...resp,
      global: { ...resp.global, autoApproveSources: ["AUDIT", "POSITIONS"] as typeof resp.global.autoApproveSources },
      override: { ...emptyOverride(), autoApproveSources: ["IDEA", "POSITIONS"] as never },
    };
    const d = draftFromResponse(withPos);
    expect(d.autoApproveSources).toEqual({ custom: true, value: ["IDEA"] });
    expect(inheritedText("autoApproveSources", withPos)).not.toContain("Positions");
    const inherited = draftFromResponse({ ...withPos, override: emptyOverride() });
    expect(inherited.autoApproveSources.value).toEqual(["AUDIT"]);
    const patch = buildSitePatch(base(), { ...base(), autoApproveSources: { custom: true, value: ["AUDIT", "POSITIONS"] } });
    expect(patch.autoApproveSources).toEqual(["AUDIT"]);
  });
});

describe("CHAT, origine jamais approuvée seule", () => {
  it("n'apparaît ni dans l'héritage, ni dans une surcharge, ni dans le patch", () => {
    const resp = siteResponse();
    const withChat = {
      ...resp,
      global: { ...resp.global, autoApproveSources: ["AUDIT", "CHAT"] as typeof resp.global.autoApproveSources },
      override: { ...emptyOverride(), autoApproveSources: ["IDEA", "CHAT"] as never },
    };
    expect(draftFromResponse(withChat).autoApproveSources).toEqual({ custom: true, value: ["IDEA"] });
    expect(draftFromResponse({ ...withChat, override: emptyOverride() }).autoApproveSources.value).toEqual(["AUDIT"]);
    expect(buildSitePatch(base(), { ...base(), autoApproveSources: { custom: true, value: ["AUDIT", "CHAT"] } }).autoApproveSources).toEqual(["AUDIT"]);
  });
});

describe("validateDraft", () => {
  it("un brouillon hérité n'a aucune erreur, même avec des valeurs absurdes en réserve", () => {
    const d = clone(base());
    d.maxOpenPrs.value = "999";
    expect(validateDraft(d)).toEqual({});
  });
  it("bornes des nombres (mêmes que le serveur)", () => {
    const d = clone(base());
    d.maxApprovalsPerDay = { custom: true, value: "51" };
    d.maxOpenPrs = { custom: true, value: "0" };
    d.maxMergesPerDay = { custom: true, value: "2,5" };
    d.monthlyBudgetUsd = { custom: true, value: "2001" };
    const e = validateDraft(d);
    expect(e.maxApprovalsPerDay).toBe("Approbations par jour : 50 au maximum.");
    expect(e.maxOpenPrs).toBe("Propositions ouvertes : 1 au minimum.");
    expect(e.maxMergesPerDay).toBe("Fusions par jour : un nombre entier est attendu.");
    expect(e.monthlyBudgetUsd).toBe("Budget IA mensuel du site : 2000 $ au maximum.");
  });
  it("valeurs limites acceptées", () => {
    const d = clone(base());
    d.maxApprovalsPerDay = { custom: true, value: "0" };
    d.maxOpenPrs = { custom: true, value: "30" };
    d.monthlyBudgetUsd = { custom: true, value: "1" };
    expect(validateDraft(d)).toEqual({});
  });
  it("saisie vide ou texte : un nombre est attendu", () => {
    const d = clone(base());
    d.maxOpenPrs = { custom: true, value: "" };
    d.monthlyBudgetUsd = { custom: true, value: "abc" };
    const e = validateDraft(d);
    expect(e.maxOpenPrs).toBe("Propositions ouvertes : un nombre est attendu.");
    expect(e.monthlyBudgetUsd).toBe("Budget IA mensuel du site : un montant est attendu.");
  });
  it("chemins : pas de « .. », pas de chemin absolu", () => {
    const d = clone(base());
    d.protectedPaths = { custom: true, value: "ok/**\n../secret\n" };
    expect(validateDraft(d).protectedPaths).toContain("« .. »");
    d.protectedPaths = { custom: true, value: "/etc/passwd" };
    expect(validateDraft(d).protectedPaths).toContain("relatif");
    d.protectedPaths = { custom: true, value: "C:\\x" };
    expect(validateDraft(d).protectedPaths).toContain("relatif");
    d.protectedPaths = { custom: true, value: "a".repeat(201) };
    expect(validateDraft(d).protectedPaths).toContain("200");
  });
  it("pages clés : chemin du site ou adresse http(s) ; 20 au plus", () => {
    const d = clone(base());
    d.keyPages = { custom: true, value: "tarifs" };
    expect(validateDraft(d).keyPages).toContain("/tarifs");
    d.keyPages = { custom: true, value: "/ok\nhttps://a.fr/b" };
    expect(validateDraft(d).keyPages).toBeUndefined();
    d.keyPages = { custom: true, value: Array.from({ length: 21 }, (_, i) => `/p${i}`).join("\n") };
    expect(validateDraft(d).keyPages).toContain("20");
  });
  it("règles éditoriales : 20 au plus ; workflow non vide", () => {
    const d = clone(base());
    d.editorialRulesPaths = { custom: true, value: Array.from({ length: 21 }, (_, i) => `f${i}.md`).join("\n") };
    expect(validateDraft(d).editorialRulesPaths).toContain("20");
    d.deployWorkflow = { custom: true, value: "   " };
    expect(validateDraft(d).deployWorkflow).toContain("Fichier de mise en ligne (workflow)");
    d.deployWorkflow = { custom: true, value: "x".repeat(201) };
    expect(validateDraft(d).deployWorkflow).toContain("200");
  });
});

describe("inheritedText", () => {
  const r = siteResponse();
  it("lit la politique générale", () => {
    expect(inheritedText("enabled", r)).toBe("activé");
    expect(inheritedText("maxMergesPerDay", r)).toBe("3 par jour");
    expect(inheritedText("monthlyBudgetUsd", r)).toBe("30 $ par mois");
    expect(inheritedText("autoApproveKinds", r)).toBe("Modification du site (proposition de modification, PR), Brouillon WordPress, Action externe automatique");
    expect(inheritedText("autoApprovePriorities", r)).toBe("Haute, Moyenne");
    expect(inheritedText("weeklyAnalysis", r)).toBe("activé, tous les 7 jours");
  });
  it("liste vide = aucun", () => {
    const x = siteResponse();
    x.global.autoApproveEfforts = [];
    expect(inheritedText("autoApproveEfforts", x)).toBe("aucun");
  });
});

describe("describeWorking", () => {
  it("actif", () => {
    const v = describeWorking(siteResponse());
    expect(v.working).toBe(true);
    expect(v.title).toBe("L'autopilote travaille sur ce site");
    expect(v.reasons).toEqual([]);
  });
  it("dépôt non relié : lien vers #sources", () => {
    const v = describeWorking(siteResponse({ effective: { active: false, inactiveReason: "REPO_NOT_LINKED", repoLinked: false } }));
    expect(v.working).toBe(false);
    expect(v.title).toBe("L'autopilote ne travaille pas sur ce site");
    expect(v.reasons[0].text).toContain("Aucun dépôt n'est relié à ce site");
    expect(v.reasons[0].text).toContain("« Sources de données »");
    expect(v.reasons[0].link?.href).toBe("#sources");
  });
  it("coupé pour ce site : lien vers le réglage", () => {
    const v = describeWorking(siteResponse({ effective: { active: false, inactiveReason: "SITE_DISABLED" } }));
    expect(v.reasons[0].text).toContain("coupé pour ce site");
    expect(v.reasons[0].link?.href).toBe("#autopilote-site-enabled");
  });
  it("coupé pour tous : lien vers les réglages généraux", () => {
    const v = describeWorking(siteResponse({ effective: { active: false, inactiveReason: "KILL_SWITCH" } }));
    expect(v.reasons[0].text).toContain("tous les sites");
    expect(v.reasons[0].link?.href).toBe("/seo/autopilote/reglages");
  });
  it("éteint sur le serveur : passe avant la raison du site", () => {
    const off = describeWorking(siteResponse({ state: "OFF_ENV", effective: { active: false, inactiveReason: "SITE_DISABLED" } }));
    expect(off.working).toBe(false);
    expect(off.reasons).toHaveLength(1);
    expect(off.reasons[0].text).toContain("pas encore mis en service sur le serveur");
    expect(off.reasons[0].text).not.toContain("MC_SEO_");
    expect(off.reasons[0].technical).toContain("la personne qui installe");
    expect(off.reasons[0].technical).not.toContain("MC_SEO_");
    const sup = describeWorking(siteResponse({ state: "OFF_SUPERVISOR", effective: { active: false, inactiveReason: "REPO_NOT_LINKED" } }));
    expect(sup.reasons[0].text).toContain("superviseur SEO, qui prépare les propositions, est éteint");
  });
});

describe("describeMerging", () => {
  it("actives", () => {
    const v = describeMerging(siteResponse());
    expect(v.merging).toBe(true);
    expect(v.title).toBe("Fusions automatiques actives");
  });
  it("suspendues : depuis quand et pourquoi", () => {
    const v = describeMerging(
      siteResponse({
        override: emptyOverride({ pausedAt: "2026-10-27T14:30:00Z", pauseReason: "ancien motif" }),
        effective: { mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true, pauseReason: "Retour arrière après une mise en ligne" },
      }),
    );
    expect(v.merging).toBe(false);
    expect(v.title).toBe("Fusions suspendues");
    expect(v.details[0]).toContain("27 octobre 2026");
    expect(v.details[0]).toContain("14:30");
    expect(v.details[0]).toContain("Retour arrière après une mise en ligne");
    expect(v.details.join(" ")).toContain("tant que vous ne reprenez pas");
  });
  it("suspension sans date ni motif", () => {
    const v = describeMerging(siteResponse({ effective: { mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true } }));
    expect(v.details[0]).toBe("Suspendues.");
  });
  it("fusions coupées par les réglages", () => {
    const v = describeMerging(siteResponse({ effective: { mergeActive: false, mergeInactiveReason: "MERGE_DISABLED" } }));
    expect(v.details[0]).toContain("coupées par vos réglages");
  });
  it("fusions interdites par le serveur : libellé et aide partagés", () => {
    const v = describeMerging(siteResponse({ mergeState: "NO_TOKEN", effective: { mergeActive: false, mergeInactiveReason: "MERGE_TOKEN_MISSING" } }));
    expect(v.merging).toBe(false);
    expect(v.title).toBe("Fusions à l'arrêt");
    expect(v.details[0]).toContain("Mises en ligne impossibles");
    expect(v.details.join(" ")).toContain("autorisation de mise en ligne");
    expect(v.details.join(" ")).not.toMatch(/jeton|GITHUB_MERGE_TOKEN|MC_SEO_/);
    expect(v.technical).toContain("la personne qui installe");
    expect(v.technical).not.toContain("GITHUB_MERGE_TOKEN");
  });
  it("« suspendues » seulement si une personne a mis le site en pause", () => {
    expect(describeMerging(siteResponse({ effective: { mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true } })).title).toBe("Fusions suspendues");
    expect(describeMerging(siteResponse({ effective: { mergeActive: false, mergeInactiveReason: "MERGE_DISABLED" } })).title).toBe("Fusions à l'arrêt");
    for (const m of ["OFF_POLICY", "OFF_ENV", "NO_TOKEN"] as const) {
      const v = describeMerging(siteResponse({ mergeState: m, effective: { mergeActive: false } }));
      expect(v.merging).toBe(false);
      expect(v.title, m).toBe("Fusions à l'arrêt");
    }
    expect(describeMerging(siteResponse({ state: "OFF_POLICY", mergeState: "OFF_GENERAL", effective: { mergeActive: false } })).title).toBe("Fusions à l'arrêt");
  });
  it("réglage du serveur : jamais nommé, précision pour l'installation à part", () => {
    const v = describeMerging(siteResponse({ mergeState: "OFF_ENV", effective: { mergeActive: false } }));
    expect(v.technical).toContain("la personne qui installe");
    expect(v.technical).not.toContain("MC_SEO_");
    expect(v.details.join(" ")).not.toContain("MC_SEO_");
    expect(describeMerging(siteResponse()).technical).toBeUndefined();
  });
  it("suspension : aucun terme technique", () => {
    const v = describeMerging(siteResponse({ effective: { mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true } }));
    expect(v.details.join(" ")).not.toMatch(/pull request/i);
    expect(v.details.join(" ")).toContain("propositions de modification (PR)");
  });
  it("autopilote inactif : fusions à l'arrêt", () => {
    const v = describeMerging(siteResponse({ effective: { active: false, inactiveReason: "SITE_DISABLED", mergeActive: false } }));
    expect(v.title).toBe("Fusions à l'arrêt");
  });
  it("date invalide ignorée", () => {
    expect(formatSince("pas une date")).toBe("");
  });
});

describe("suspensionCopy", () => {
  it("suspendre : explique, motif facultatif", () => {
    const c = suspensionCopy(false);
    expect(c.buttonLabel).toBe("Suspendre les fusions");
    expect(c.intro).toContain("Rien ne sera fusionné");
    expect(c.points.join(" ")).toContain("continuent");
    expect(c.points.join(" ")).not.toMatch(/pull request/i);
    expect(c.hasReason).toBe(true);
  });
  it("reprendre : retour arrière et vérification du site", () => {
    const c = suspensionCopy(true);
    expect(c.buttonLabel).toBe("Reprendre les fusions");
    expect(c.intro).toContain("retour arrière");
    expect(c.points.join(" ")).toContain("vérifiez que le site fonctionne");
    expect(c.hasReason).toBe(false);
  });
});
