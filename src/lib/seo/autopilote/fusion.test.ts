import { describe, expect, it, vi } from "vitest";

// La fonction pure n'utilise pas ces modules ; on les neutralise pour ne pas ouvrir la base à l'import.
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("./chemins-proteges");
vi.mock("./controle-en-ligne");

import { evaluateMergeEligibility } from "./fusion";
import { AUTOPILOT_POLICY_DEFAULTS, type EffectiveAutopilotPolicy, type MergeCheckInput, type PullRequestLive } from "./types";

const ENV = { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "true" } as unknown as NodeJS.ProcessEnv;
const SHA = "a".repeat(40);

const policy = (over: Partial<EffectiveAutopilotPolicy> = {}): EffectiveAutopilotPolicy => ({
  siteId: "s1",
  repoLinked: true,
  active: true,
  inactiveReason: null,
  mergeActive: true,
  mergeInactiveReason: null,
  paused: false,
  pauseReason: null,
  autoApproveKinds: ["CODE"],
  autoApproveSources: [],
  autoApprovePriorities: [],
  autoApproveEfforts: [],
  maxApprovalsPerDay: 5,
  maxOpenPrs: 3,
  maxMergesPerDay: 3,
  siteMonthlyBudgetUsd: 50,
  weeklyAnalysis: true,
  weeklyAnalysisIntervalDays: 7,
  protectedPaths: [],
  editorialRulesPaths: [],
  keyPages: ["/"],
  deployWorkflow: null,
  deployTimeoutMinutes: 30,
  postDeploySettleSeconds: 60,
  eventMinIntervalMinutes: 30,
  global: {
    authMode: AUTOPILOT_POLICY_DEFAULTS.authMode,
    apiUntil: AUTOPILOT_POLICY_DEFAULTS.apiUntil,
    monthlyBudgetUsd: AUTOPILOT_POLICY_DEFAULTS.monthlyBudgetUsd,
    subscriptionMonthlyBudgetUsd: AUTOPILOT_POLICY_DEFAULTS.subscriptionMonthlyBudgetUsd,
  },
  ...over,
});

const live = (over: Partial<PullRequestLive> = {}): PullRequestLive => ({
  number: 7,
  state: "OPEN",
  draft: false,
  headSha: SHA,
  baseRef: "master",
  mergeable: true,
  checks: "SUCCESS",
  changesRequested: false,
  headRef: "claude/seo-7",
  headRepoFullName: "acme/exemple",
  files: ["src/app/page.tsx"],
  specialFiles: [],
  ...over,
});

/** Entrée qui passe toutes les règles ; chaque test en dérive un seul défaut. */
const input = (over: Partial<MergeCheckInput> = {}): MergeCheckInput => ({
  rec: { id: "r1", siteId: "s1", kind: "CODE", status: "READY_TO_MERGE", prState: "OPEN", ciState: "SUCCESS", hasConflicts: false, reviewState: "NONE" },
  state: { attentionReason: null, verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: SHA },
  policy: policy(),
  live: live(),
  mergesToday: 0,
  mergeInFlight: false,
  previousDeploymentHealthy: true,
  mergeTokenPresent: true,
  protectedViolations: [],
  ...over,
});

const decide = (over: Partial<MergeCheckInput> = {}, env: NodeJS.ProcessEnv = ENV) => evaluateMergeEligibility(input(over), env);
const blocked = (d: ReturnType<typeof decide>) => {
  if (d.merge) throw new Error("une fusion était attendue bloquée");
  return d;
};

describe("evaluateMergeEligibility : cas passant", () => {
  it("toutes les règles satisfaites : fusion épinglée sur le commit de tête", () => {
    expect(decide()).toEqual({ merge: true, headSha: SHA });
  });
  it("un indicateur de conflit de la base n'est qu'indicatif : GitHub fait foi", () => {
    expect(decide({ rec: { ...input().rec, hasConflicts: true } })).toEqual({ merge: true, headSha: SHA });
  });
});

describe("règle 1 : interrupteurs et politique", () => {
  it("interrupteur d'environnement du cycle coupé : KILL_SWITCH", () => {
    const d = blocked(decide({}, { MC_SEO_AUTONOMY_MERGE_ENABLED: "true" } as unknown as NodeJS.ProcessEnv));
    expect(d).toMatchObject({ rule: "KILL_SWITCH", attention: null });
    expect(d.message).toMatch(/coupé/);
  });
  it("politique inactive : la règle de la politique, KILL_SWITCH par défaut", () => {
    expect(blocked(decide({ policy: policy({ active: false, inactiveReason: "SITE_DISABLED" }) }))).toMatchObject({ rule: "SITE_DISABLED", attention: null });
    expect(blocked(decide({ policy: policy({ active: false, inactiveReason: "REPO_NOT_LINKED" }) })).rule).toBe("REPO_NOT_LINKED");
    expect(blocked(decide({ policy: policy({ active: false }) })).rule).toBe("KILL_SWITCH");
  });
  it("fusions coupées par l'environnement : MERGE_DISABLED", () => {
    expect(blocked(decide({}, { MC_SEO_AUTONOMY_ENABLED: "true", MC_SEO_AUTONOMY_MERGE_ENABLED: "false" } as unknown as NodeJS.ProcessEnv))).toMatchObject({ rule: "MERGE_DISABLED", attention: null });
  });
  it("fusions inactives dans la politique : MERGE_DISABLED par défaut, SITE_PAUSED si site suspendu (motif repris)", () => {
    expect(blocked(decide({ policy: policy({ mergeActive: false }) })).rule).toBe("MERGE_DISABLED");
    expect(blocked(decide({ policy: policy({ mergeActive: false, mergeInactiveReason: "MERGE_DISABLED" }) })).rule).toBe("MERGE_DISABLED");
    const paused = blocked(decide({ policy: policy({ mergeActive: false, mergeInactiveReason: "SITE_PAUSED", paused: true, pauseReason: "retour arrière du 31/10" }) }));
    expect(paused.rule).toBe("SITE_PAUSED");
    expect(paused.message).toContain("retour arrière du 31/10");
  });
  it("l'ordre est respecté : l'interrupteur d'environnement passe avant la politique", () => {
    expect(blocked(decide({ policy: policy({ active: false, inactiveReason: "SITE_DISABLED" }) }, {} as NodeJS.ProcessEnv)).rule).toBe("KILL_SWITCH");
  });
});

describe("règle 2 : la recommandation", () => {
  it("pas du code, ou pas prête à fusionner : NOT_MERGEABLE sans attention", () => {
    expect(blocked(decide({ rec: { ...input().rec, kind: "WORDPRESS_DRAFT" } }))).toMatchObject({ rule: "NOT_MERGEABLE", attention: null });
    expect(blocked(decide({ rec: { ...input().rec, status: "PR_OPEN" } }))).toMatchObject({ rule: "NOT_MERGEABLE", attention: null });
    expect(blocked(decide({ rec: { ...input().rec, status: "MERGED" } })).rule).toBe("NOT_MERGEABLE");
  });
  it("attention déjà posée : bloque sans nouvelle attention", () => {
    const state = (attentionReason: "VERIFIER_REFUSED" | "PROTECTED_PATH" | "MERGE_REFUSED" | "CI_FAILING") => ({ ...input().state!, attentionReason });
    expect(blocked(decide({ state: state("VERIFIER_REFUSED") }))).toMatchObject({ rule: "VERIFIER_REFUSED", attention: null });
    expect(blocked(decide({ state: state("PROTECTED_PATH") }))).toMatchObject({ rule: "PROTECTED_PATH", attention: null });
    expect(blocked(decide({ state: state("MERGE_REFUSED") }))).toMatchObject({ rule: "NOT_MERGEABLE", attention: null });
    expect(blocked(decide({ state: state("CI_FAILING") }))).toMatchObject({ rule: "NOT_MERGEABLE", attention: null });
  });
});

describe("règle 3 : la pull request lue sur GitHub", () => {
  it("fermée, fusionnée, brouillon, modifications demandées : NOT_MERGEABLE sans attention", () => {
    for (const l of [live({ state: "CLOSED" }), live({ state: "MERGED" }), live({ draft: true }), live({ changesRequested: true })]) {
      expect(blocked(decide({ live: l }))).toMatchObject({ rule: "NOT_MERGEABLE", attention: null });
    }
  });
  it("conflit : NOT_MERGEABLE avec attention MERGE_CONFLICT", () => {
    expect(blocked(decide({ live: live({ mergeable: false }) }))).toMatchObject({ rule: "NOT_MERGEABLE", attention: "MERGE_CONFLICT" });
  });
  it("mergeable inconnu (GitHub calcule) : NOT_MERGEABLE, on attend sans appeler personne", () => {
    expect(blocked(decide({ live: live({ mergeable: null }) }))).toMatchObject({ rule: "NOT_MERGEABLE", attention: null });
  });
});

describe("règle 4 : les contrôles", () => {
  it("échec : CI_NOT_GREEN avec attention CI_FAILING", () => {
    expect(blocked(decide({ live: live({ checks: "FAILURE" }) }))).toMatchObject({ rule: "CI_NOT_GREEN", attention: "CI_FAILING" });
  });
  it("en cours : CI_NOT_GREEN, attente sans attention", () => {
    expect(blocked(decide({ live: live({ checks: "PENDING" }) }))).toMatchObject({ rule: "CI_NOT_GREEN", attention: null });
  });
  it("aucun contrôle : CI_NOT_GREEN, message explicite, sans attention", () => {
    const d = blocked(decide({ live: live({ checks: "NONE" }) }));
    expect(d).toMatchObject({ rule: "CI_NOT_GREEN", attention: null });
    expect(d.message).toMatch(/aucun contrôle sur le dépôt : pas de fusion automatique/i);
  });
});

describe("règle 5 : chemins protégés", () => {
  it("une violation : PROTECTED_PATH avec attention, chemins cités", () => {
    const d = blocked(decide({ protectedViolations: ["prisma/schema.prisma", ".env.production"] }));
    expect(d).toMatchObject({ rule: "PROTECTED_PATH", attention: "PROTECTED_PATH" });
    expect(d.message).toContain("prisma/schema.prisma");
  });

  it("lien symbolique ou sous-module : PROTECTED_PATH avec attention, chemins cités en français", () => {
    const d = blocked(decide({ live: live({ specialFiles: ["public/lien", "vendor/mod"] }) }));
    expect(d).toMatchObject({ rule: "PROTECTED_PATH", attention: "PROTECTED_PATH" });
    expect(d.message).toContain("lien symbolique");
    expect(d.message).toContain("public/lien");
    expect(d.message).toContain("vendor/mod");
  });
});

describe("règle 6 : verdict du vérificateur", () => {
  const verdict = (over: Partial<NonNullable<MergeCheckInput["state"]>>) => ({ ...input().state!, ...over });
  it("aucun état, vérification en cours ou en échec : VERIFIER_REQUIRED sans attention", () => {
    expect(blocked(decide({ state: null }))).toMatchObject({ rule: "VERIFIER_REQUIRED", attention: null });
    expect(blocked(decide({ state: verdict({ verifyState: "RUNNING", verifyVerdict: null }) }))).toMatchObject({ rule: "VERIFIER_REQUIRED", attention: null });
    expect(blocked(decide({ state: verdict({ verifyState: "FAILED", verifyVerdict: null }) })).rule).toBe("VERIFIER_REQUIRED");
  });
  it("verdict rendu pour un autre commit : VERIFIER_REQUIRED (le commit a changé)", () => {
    expect(blocked(decide({ state: verdict({ verifiedHeadSha: "b".repeat(40) }) }))).toMatchObject({ rule: "VERIFIER_REQUIRED", attention: null });
  });
  it("verdict REFUS pour ce commit : VERIFIER_REFUSED avec attention", () => {
    expect(blocked(decide({ state: verdict({ verifyVerdict: "REFUS" }) }))).toMatchObject({ rule: "VERIFIER_REFUSED", attention: "VERIFIER_REFUSED" });
  });
  it("verdict REFUS pour un ancien commit : on revérifie, sans attention", () => {
    expect(blocked(decide({ state: verdict({ verifyVerdict: "REFUS", verifiedHeadSha: "b".repeat(40) }) }))).toMatchObject({ rule: "VERIFIER_REQUIRED", attention: null });
  });
});

describe("règles 7 à 10 : plafond, fusion en cours, déploiement, jeton", () => {
  it("plafond de fusions du jour atteint : CAP_MERGES_PER_DAY, sans attention", () => {
    expect(blocked(decide({ mergesToday: 3 }))).toMatchObject({ rule: "CAP_MERGES_PER_DAY", attention: null });
    expect(decide({ mergesToday: 2 }).merge).toBe(true);
    expect(blocked(decide({ mergesToday: 1, policy: policy({ maxMergesPerDay: 1 }) })).rule).toBe("CAP_MERGES_PER_DAY");
  });
  it("une autre fusion du dépôt n'est pas en ligne : MERGE_IN_FLIGHT", () => {
    expect(blocked(decide({ mergeInFlight: true }))).toMatchObject({ rule: "MERGE_IN_FLIGHT", attention: null });
  });
  it("déploiement précédent malsain : DEPLOY_UNHEALTHY", () => {
    expect(blocked(decide({ previousDeploymentHealthy: false }))).toMatchObject({ rule: "DEPLOY_UNHEALTHY", attention: null });
  });
  it("jeton de fusion absent : MERGE_TOKEN_MISSING avec attention", () => {
    expect(blocked(decide({ mergeTokenPresent: false }))).toMatchObject({ rule: "MERGE_TOKEN_MISSING", attention: "MERGE_TOKEN_MISSING" });
  });
  it("l'ordre est respecté : plafond avant fusion en cours avant déploiement avant jeton", () => {
    const all = { mergesToday: 3, mergeInFlight: true, previousDeploymentHealthy: false, mergeTokenPresent: false };
    expect(blocked(decide(all)).rule).toBe("CAP_MERGES_PER_DAY");
    expect(blocked(decide({ ...all, mergesToday: 0 })).rule).toBe("MERGE_IN_FLIGHT");
    expect(blocked(decide({ ...all, mergesToday: 0, mergeInFlight: false })).rule).toBe("DEPLOY_UNHEALTHY");
  });
  it("le verdict passe avant les plafonds ; les chemins protégés avant le verdict ; les contrôles avant les chemins", () => {
    expect(blocked(decide({ state: null, mergesToday: 9 })).rule).toBe("VERIFIER_REQUIRED");
    expect(blocked(decide({ state: null, protectedViolations: ["x"] })).rule).toBe("PROTECTED_PATH");
    expect(blocked(decide({ protectedViolations: ["x"], live: live({ checks: "PENDING" }) })).rule).toBe("CI_NOT_GREEN");
  });
});
