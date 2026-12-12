import { describe, expect, it } from "vitest";
import { mergePolicy } from "./politique";
import {
  AUTOPILOT_POLICY_DEFAULTS,
  DEFAULT_EDITORIAL_RULES_PATHS,
  DEFAULT_PROTECTED_PATHS,
  type AutopilotGlobalPolicy,
  type AutopilotSiteOverride,
} from "./types";

const global = (over: Partial<AutopilotGlobalPolicy> = {}): AutopilotGlobalPolicy => ({
  ...AUTOPILOT_POLICY_DEFAULTS,
  currentAuthMode: null,
  authSwitchedAt: null,
  updatedBy: null,
  updatedAt: null,
  ...over,
});

const site = (over: Partial<AutopilotSiteOverride> = {}): AutopilotSiteOverride => ({
  siteId: "s1",
  enabled: null,
  mergeEnabled: null,
  autoApproveKinds: null,
  autoApproveSources: null,
  autoApprovePriorities: null,
  autoApproveEfforts: null,
  maxApprovalsPerDay: null,
  maxOpenPrs: null,
  maxMergesPerDay: null,
  monthlyBudgetUsd: null,
  weeklyAnalysis: null,
  protectedPaths: null,
  editorialRulesPaths: null,
  keyPages: null,
  deployWorkflow: null,
  pausedAt: null,
  pauseReason: null,
  updatedBy: null,
  updatedAt: null,
  ...over,
});

const ctx = { siteId: "s1", repoLinked: true };

describe("mergePolicy : héritage", () => {
  it("retire CHAT des sources approuvées automatiquement, même si le global ou le site l'inclut", () => {
    expect(mergePolicy(global({ autoApproveSources: ["AUDIT", "CHAT"] }), null, ctx).autoApproveSources).toEqual(["AUDIT"]);
    expect(mergePolicy(global(), site({ autoApproveSources: ["CHAT", "ALERT"] }), ctx).autoApproveSources).toEqual(["ALERT"]);
    expect(mergePolicy(global(), null, ctx).autoApproveSources).not.toContain("CHAT");
  });
  it("retire POSITIONS des sources approuvées automatiquement, même si le global ou le site l'inclut", () => {
    expect(mergePolicy(global({ autoApproveSources: ["AUDIT", "POSITIONS"] }), null, ctx).autoApproveSources).toEqual(["AUDIT"]);
    expect(mergePolicy(global(), site({ autoApproveSources: ["POSITIONS", "ALERT"] }), ctx).autoApproveSources).toEqual(["ALERT"]);
    expect(mergePolicy(global(), null, ctx).autoApproveSources).not.toContain("POSITIONS");
  });

  it("sans surcharge, reprend le global et les défauts", () => {
    const p = mergePolicy(global(), null, ctx);
    expect(p).toMatchObject({
      siteId: "s1",
      repoLinked: true,
      active: true,
      inactiveReason: null,
      mergeActive: true,
      mergeInactiveReason: null,
      paused: false,
      pauseReason: null,
      maxApprovalsPerDay: 5,
      maxOpenPrs: 5,
      maxMergesPerDay: 3,
      siteMonthlyBudgetUsd: 30,
      deployWorkflow: null,
      keyPages: ["/"],
      editorialRulesPaths: [...DEFAULT_EDITORIAL_RULES_PATHS],
      protectedPaths: [...DEFAULT_PROTECTED_PATHS],
    });
    expect(p.global).toEqual({ authMode: "API_THEN_SUBSCRIPTION", apiUntil: "2026-11-16", monthlyBudgetUsd: 150, subscriptionMonthlyBudgetUsd: 300 });
  });

  it("une surcharge entièrement NULL hérite de tout", () => {
    expect(mergePolicy(global({ maxOpenPrs: 9 }), site(), ctx)).toEqual(mergePolicy(global({ maxOpenPrs: 9 }), null, ctx));
  });

  it("une valeur du site remplace celle du global, y compris 0 et false", () => {
    const p = mergePolicy(
      global(),
      site({
        maxApprovalsPerDay: 0,
        maxOpenPrs: 2,
        maxMergesPerDay: 0,
        monthlyBudgetUsd: 12,
        weeklyAnalysis: false,
        autoApprovePriorities: ["HIGH"],
        autoApproveSources: [],
        autoApproveEfforts: ["SMALL"],
        autoApproveKinds: ["CODE"],
        deployWorkflow: "deploy.yml",
      }),
      ctx,
    );
    expect(p).toMatchObject({
      maxApprovalsPerDay: 0,
      maxOpenPrs: 2,
      maxMergesPerDay: 0,
      siteMonthlyBudgetUsd: 12,
      weeklyAnalysis: false,
      autoApprovePriorities: ["HIGH"],
      autoApproveSources: [],
      autoApproveEfforts: ["SMALL"],
      autoApproveKinds: ["CODE"],
      deployWorkflow: "deploy.yml",
    });
  });

  it("le budget du site hérite de siteMonthlyBudgetUsd global quand la surcharge est NULL", () => {
    expect(mergePolicy(global({ siteMonthlyBudgetUsd: 42 }), site(), ctx).siteMonthlyBudgetUsd).toBe(42);
  });
});

describe("mergePolicy : listes", () => {
  it("chemins protégés : défauts + global + site, sans doublon, ordre conservé", () => {
    const p = mergePolicy(global({ protectedPaths: ["a/**", "**/cgu*"] }), site({ protectedPaths: ["b/**", "a/**"] }), ctx);
    expect(p.protectedPaths).toEqual([...DEFAULT_PROTECTED_PATHS, "a/**", "b/**"]);
  });

  it("protège aussi les fichiers de règles éditoriales personnalisés du site (un dossier devient « dossier/** »)", () => {
    const p = mergePolicy(global(), site({ editorialRulesPaths: ["docs/editorial.md", "docs/sources/"] }), ctx);
    expect(p.protectedPaths).toEqual(expect.arrayContaining(["docs/editorial.md", "docs/sources/**"]));
    // et tous les fichiers par défaut le sont déjà, dont knowledge.md
    expect(DEFAULT_PROTECTED_PATHS).toEqual(expect.arrayContaining(["knowledge.md", "docs/knowledge.md", "docs/seo/regles-editoriales.md", "docs/seo/regles-editoriales/**", "AGENTS.md", "CLAUDE.md", "src/lib/pricing.ts"]));
  });

  it("règles éditoriales : celles du site, sinon les défauts", () => {
    expect(mergePolicy(global(), site({ editorialRulesPaths: ["docs/x.md"] }), ctx).editorialRulesPaths).toEqual(["docs/x.md"]);
    expect(mergePolicy(global(), site({ editorialRulesPaths: [] }), ctx).editorialRulesPaths).toEqual([]);
  });

  it("pages clés : « / » toujours en tête, sans doublon", () => {
    expect(mergePolicy(global(), site({ keyPages: ["/tarifs", "/", "/contact", "/tarifs"] }), ctx).keyPages).toEqual(["/", "/tarifs", "/contact"]);
    expect(mergePolicy(global(), site({ keyPages: [] }), ctx).keyPages).toEqual(["/"]);
  });

  it("EXTERNAL_MANUAL n'est jamais approuvé, même présent dans le global ou la surcharge", () => {
    const g = global({ autoApproveKinds: ["CODE", "EXTERNAL_MANUAL"] });
    expect(mergePolicy(g, null, ctx).autoApproveKinds).toEqual(["CODE"]);
    expect(mergePolicy(g, site({ autoApproveKinds: ["EXTERNAL_MANUAL", "WORDPRESS_DRAFT"] }), ctx).autoApproveKinds).toEqual(["WORDPRESS_DRAFT"]);
  });

  it("ne modifie pas les listes du global", () => {
    const g = global();
    const p = mergePolicy(g, null, ctx);
    p.autoApproveKinds.push("CODE");
    p.protectedPaths.push("x");
    expect(g.autoApproveKinds).toEqual(["CODE", "WORDPRESS_DRAFT", "EXTERNAL_AUTO"]);
    expect(g.protectedPaths).toEqual([]);
  });
});

describe("mergePolicy : activité", () => {
  it("coupe-circuit global : KILL_SWITCH, prioritaire sur tout", () => {
    const p = mergePolicy(global({ enabled: false }), site({ enabled: false }), { siteId: "s1", repoLinked: false });
    expect(p).toMatchObject({ active: false, inactiveReason: "KILL_SWITCH", mergeActive: false, mergeInactiveReason: "KILL_SWITCH" });
  });

  it("site coupé : SITE_DISABLED, avant l'absence de dépôt", () => {
    const p = mergePolicy(global(), site({ enabled: false }), { siteId: "s1", repoLinked: false });
    expect(p).toMatchObject({ active: false, inactiveReason: "SITE_DISABLED", mergeActive: false, mergeInactiveReason: "SITE_DISABLED" });
  });

  it("pas de dépôt relié : REPO_NOT_LINKED", () => {
    const p = mergePolicy(global(), null, { siteId: "s1", repoLinked: false });
    expect(p).toMatchObject({ repoLinked: false, active: false, inactiveReason: "REPO_NOT_LINKED", mergeActive: false, mergeInactiveReason: "REPO_NOT_LINKED" });
  });

  it("un site activé explicitement reste actif", () => {
    expect(mergePolicy(global(), site({ enabled: true }), ctx).active).toBe(true);
  });

  it("fusions coupées au niveau global : MERGE_DISABLED, le site reste actif", () => {
    const p = mergePolicy(global({ mergeEnabled: false }), null, ctx);
    expect(p).toMatchObject({ active: true, inactiveReason: null, mergeActive: false, mergeInactiveReason: "MERGE_DISABLED" });
  });

  it("fusions coupées pour le site seul : MERGE_DISABLED ; réactivées sur le site mais coupées au global : toujours coupées", () => {
    expect(mergePolicy(global(), site({ mergeEnabled: false }), ctx)).toMatchObject({ mergeActive: false, mergeInactiveReason: "MERGE_DISABLED" });
    expect(mergePolicy(global({ mergeEnabled: false }), site({ mergeEnabled: true }), ctx)).toMatchObject({ mergeActive: false, mergeInactiveReason: "MERGE_DISABLED" });
  });

  it("site suspendu : SITE_PAUSED, mais actif pour le reste", () => {
    const p = mergePolicy(global(), site({ pausedAt: new Date("2026-10-30T10:00:00Z"), pauseReason: "retour arrière" }), ctx);
    expect(p).toMatchObject({ active: true, paused: true, pauseReason: "retour arrière", mergeActive: false, mergeInactiveReason: "SITE_PAUSED" });
  });

  it("MERGE_DISABLED passe avant SITE_PAUSED", () => {
    const p = mergePolicy(global({ mergeEnabled: false }), site({ pausedAt: new Date() }), ctx);
    expect(p.mergeInactiveReason).toBe("MERGE_DISABLED");
    expect(p.paused).toBe(true);
  });
});
