import { describe, expect, it } from "vitest";
import * as autopilote from "./index";
import { evaluateAutoApproval, runAutoApproval } from "./approbation";
import { checkAiBudget, monthlyAiSpendUsd, resolveAuthMode } from "./authentification";
import { findProtectedPathViolations, matchesGlob } from "./chemins-proteges";
import { capturePageSnapshot, compareWithBaseline, runPostDeployChecks } from "./controle-en-ligne";
import { detectSiteEvents, isGscChangeSignificant, runEventTriggers } from "./declencheurs";
import { evaluateDeployment, runDeployWatch } from "./deploiement";
import { generateStatusReport, renderStatusReportMarkdown, runWeeklyStatusReports, statusReportFileName } from "./etat-des-lieux";
import { evaluateMergeEligibility, runAutoMerge } from "./fusion";
import { buildWeeklySummary, collectAutopilotAlerts, renderWeeklySummary } from "./notifications";
import { createGithubPort } from "./ports";
import { runRollbacks } from "./retour-arriere";
import { NonImplemente } from "./erreurs";
import { buildVerifierPrompt, collectVerifications, parseVerifierReport, startVerifications } from "./verificateur";
import { hasAutopilotMergeIntent, isVerdictUsable, mergeCancelPatch, mergeConfirmPatch, mergeIntentPatch, verificationLaunchPatch } from "./garde-etat";
import { ALWAYS_ALLOWED_PATHS, DEFAULT_PROTECTED_PATHS, protectedPatternForSource, type StepContext } from "./types";

const ctx: StepContext = { now: new Date("2026-11-02T10:00:00Z") };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const any = undefined as any;

function expectNonImplemente(fn: () => unknown, name: string) {
  let err: unknown;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(NonImplemente);
  expect((err as NonImplemente).fonction).toBe(name);
}

async function expectNonImplementeAsync(fn: () => Promise<unknown>, name: string) {
  await expect(fn()).rejects.toMatchObject({ name: "NonImplemente", fonction: name });
}

describe("fonctions pas encore écrites", () => {
  it("les fonctions pures lèvent NonImplemente avec leur nom", () => {
    expectNonImplemente(() => isGscChangeSignificant(any, any), "isGscChangeSignificant");
    expectNonImplemente(() => evaluateAutoApproval(any), "evaluateAutoApproval");
    expectNonImplemente(() => findProtectedPathViolations([], []), "findProtectedPathViolations");
    expectNonImplemente(() => matchesGlob("a", "b"), "matchesGlob");
    expectNonImplemente(() => buildVerifierPrompt(any), "buildVerifierPrompt");
    expectNonImplemente(() => parseVerifierReport(null), "parseVerifierReport");
    expectNonImplemente(() => evaluateMergeEligibility(any), "evaluateMergeEligibility");
    expectNonImplemente(() => evaluateDeployment([], any), "evaluateDeployment");
    expectNonImplemente(() => compareWithBaseline(any, any), "compareWithBaseline");
    expectNonImplemente(() => renderWeeklySummary(any, ""), "renderWeeklySummary");
    expectNonImplemente(() => renderStatusReportMarkdown(any), "renderStatusReportMarkdown");
  });

  it("les fonctions asynchrones rejettent NonImplemente avec leur nom", async () => {
    await expectNonImplementeAsync(() => detectSiteEvents("s"), "detectSiteEvents");
    await expectNonImplementeAsync(() => capturePageSnapshot("https://exemple.test"), "capturePageSnapshot");
    await expectNonImplementeAsync(() => buildWeeklySummary(ctx.now), "buildWeeklySummary");
    await expectNonImplementeAsync(() => generateStatusReport("s"), "generateStatusReport");
    await expectNonImplementeAsync(() => monthlyAiSpendUsd(null, ctx.now), "monthlyAiSpendUsd");
    await expectNonImplementeAsync(() => checkAiBudget("s"), "checkAiBudget");
  });

  it("le port GitHub réel lève NonImplemente pour chaque méthode", () => {
    const port = createGithubPort();
    const names = ["getPullRequest", "mergePullRequest", "listWorkflowRuns", "getDefaultBranchHealth", "createRevertPullRequest", "createFilePullRequest", "getDefaultBranch"] as const;
    for (const n of names) expectNonImplemente(() => (port[n] as () => unknown)(), n);
  });
});

describe("étapes neutres", () => {
  it("chaque étape par défaut renvoie le résultat neutre", async () => {
    const steps = [runEventTriggers, runAutoApproval, startVerifications, collectVerifications, runAutoMerge, runDeployWatch, runPostDeployChecks, runRollbacks, runWeeklyStatusReports];
    for (const step of steps) expect(await step(ctx)).toEqual({ processed: 0, notes: [], errors: [] });
  });

  it("collectAutopilotAlerts renvoie une liste vide", async () => {
    expect(await collectAutopilotAlerts({ alertAutopilot: true, autopilotWeekly: true }, { now: ctx.now, since: ctx.now, appUrl: "https://exemple.test" })).toEqual([]);
  });
});

describe("statusReportFileName", () => {
  it("utilise le jour UTC", () => {
    expect(statusReportFileName(new Date("2026-11-02T10:00:00Z"))).toBe("2026-11-02-etat-des-lieux.md");
    expect(statusReportFileName(new Date("2026-11-02T23:59:59Z"))).toBe("2026-11-02-etat-des-lieux.md");
  });
});

describe("resolveAuthMode", () => {
  const base = { apiUntil: "2026-11-16", apiSpentUsd: 0, apiBudgetUsd: 10, now: new Date("2026-11-02T10:00:00Z") };

  it("mode API fixe", () => {
    expect(resolveAuthMode({ ...base, authMode: "API", now: new Date("2027-01-01T00:00:00Z") })).toEqual({ mode: "API", reason: "FIXED_API" });
  });
  it("abonnement fixe", () => {
    expect(resolveAuthMode({ ...base, authMode: "SUBSCRIPTION" })).toEqual({ mode: "SUBSCRIPTION", reason: "FIXED_SUBSCRIPTION" });
  });
  it("API puis abonnement : avant la date, l'API", () => {
    expect(resolveAuthMode({ ...base, authMode: "API_THEN_SUBSCRIPTION", now: new Date("2026-11-15T23:59:59Z") })).toEqual({ mode: "API", reason: "API_BEFORE_DATE" });
  });
  it("API puis abonnement : à la date à 00:00 UTC, l'abonnement", () => {
    expect(resolveAuthMode({ ...base, authMode: "API_THEN_SUBSCRIPTION", now: new Date("2026-11-16T00:00:00Z") })).toEqual({ mode: "SUBSCRIPTION", reason: "DATE_REACHED" });
  });
  it("API puis abonnement : plafond atteint avant la date, l'abonnement", () => {
    expect(resolveAuthMode({ ...base, authMode: "API_THEN_SUBSCRIPTION", apiSpentUsd: 10 })).toEqual({ mode: "SUBSCRIPTION", reason: "API_BUDGET_EXHAUSTED" });
  });
});

describe("gardes d'état : verdict lié au commit et intention de fusion", () => {
  const ok = { verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: "abc123" } as const;

  it("un verdict n'est utilisable que terminé, OK, et pour exactement le commit de tête actuel", () => {
    expect(isVerdictUsable(ok, "abc123")).toBe(true);
    expect(isVerdictUsable(ok, "def456")).toBe(false); // nouveau commit : verdict périmé
    expect(isVerdictUsable({ ...ok, verifyState: "RUNNING" }, "abc123")).toBe(false);
    expect(isVerdictUsable({ ...ok, verifyState: null }, "abc123")).toBe(false);
    expect(isVerdictUsable({ ...ok, verifyVerdict: "REFUS" }, "abc123")).toBe(false);
    expect(isVerdictUsable({ ...ok, verifyVerdict: null }, "abc123")).toBe(false);
    expect(isVerdictUsable({ ...ok, verifiedHeadSha: null }, "abc123")).toBe(false);
    expect(isVerdictUsable(ok, "")).toBe(false);
    expect(isVerdictUsable(null, "abc123")).toBe(false);
  });

  it("le lancement d'une vérification efface l'ancien verdict dans le MÊME patch que le nouveau commit visé", () => {
    const patch = verificationLaunchPatch("def456", "run1", 1);
    expect(patch).toMatchObject({ verifyState: "RUNNING", verifyVerdict: null, verifyReasons: null, verifiedAt: null, verifiedHeadSha: "def456", verifyRunId: "run1", verifyAttempts: 1 });
    // Appliqué sur un état déjà validé pour l'ancien commit, le verdict n'est plus réutilisable, ni pour l'ancien ni pour le nouveau commit.
    const after = { ...ok, ...patch };
    expect(isVerdictUsable(after, "abc123")).toBe(false);
    expect(isVerdictUsable(after, "def456")).toBe(false);
  });

  it("l'intention de fusion est posée avant l'appel à GitHub, puis confirmée ou annulée", () => {
    const now = new Date("2026-11-02T10:00:00Z");
    const intent = mergeIntentPatch(now);
    expect(intent).toEqual({ mergedBy: "AUTOPILOT", mergedAt: now, mergeCommitSha: null });
    expect(hasAutopilotMergeIntent({ mergedBy: "AUTOPILOT", mergedAt: now })).toBe(true);
    expect(mergeConfirmPatch("sha1")).toEqual({ mergedBy: "AUTOPILOT", mergeCommitSha: "sha1" });
    const cancel = mergeCancelPatch();
    expect(cancel).toEqual({ mergedBy: null, mergedAt: null, mergeCommitSha: null });
    expect(hasAutopilotMergeIntent({ mergedBy: cancel.mergedBy ?? null, mergedAt: cancel.mergedAt ?? null })).toBe(false);
    expect(hasAutopilotMergeIntent({ mergedBy: "USER", mergedAt: now })).toBe(false);
    expect(hasAutopilotMergeIntent(null)).toBe(false);
  });

  it("les chemins protégés couvrent routes serveur, base, paiement, configuration et sources éditoriales ; les rapports restent permis", () => {
    for (const p of ["**/api/**", "prisma/**", "**/migrations/**", "next.config.*", "**/middleware.*", "**/checkout*", "**/webhook*", ".github/**", "deploy/**", "package.json", "yarn.lock", ".env.*", "knowledge.md", "docs/knowledge.md"]) {
      expect(DEFAULT_PROTECTED_PATHS, p).toContain(p);
    }
    expect(ALWAYS_ALLOWED_PATHS).toEqual(["docs/seo/rapports/**"]);
    expect(protectedPatternForSource("docs/seo/regles-editoriales/")).toBe("docs/seo/regles-editoriales/**");
    expect(protectedPatternForSource("./knowledge.md")).toBe("knowledge.md");
  });
});

describe("index", () => {
  it("exporte les noms attendus", () => {
    const expected = [
      "runAutopilotCycle", "detectSiteEvents", "isGscChangeSignificant", "runEventTriggers", "evaluateAutoApproval", "runAutoApproval",
      "findProtectedPathViolations", "matchesGlob", "buildVerifierPrompt", "parseVerifierReport", "startVerifications", "collectVerifications",
      "evaluateMergeEligibility", "runAutoMerge", "evaluateDeployment", "runDeployWatch", "capturePageSnapshot", "compareWithBaseline",
      "runPostDeployChecks", "runRollbacks", "collectAutopilotAlerts", "buildWeeklySummary", "renderWeeklySummary", "generateStatusReport",
      "renderStatusReportMarkdown", "statusReportFileName", "runWeeklyStatusReports", "resolveAuthMode", "monthlyAiSpendUsd", "checkAiBudget",
      "createGithubPort", "NonImplemente", "CYCLE_STEPS", "isVerdictUsable", "verificationLaunchPatch", "mergeIntentPatch", "loadGlobalPolicy", "isAutopilotCycleEnabled", "recordEvent",
    ];
    for (const name of expected) expect(autopilote, name).toHaveProperty(name);
  });
});
