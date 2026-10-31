import { describe, expect, it } from "vitest";
import { AUTOPILOT_RULES } from "@/lib/seo/autopilote/types";
import {
  AUTH_MODE_DISPLAY,
  GENERAL_STATE_REASONS,
  GENERAL_STATE_TITLES,
  KIND_DISPLAY,
  MERGE_STATE_HINTS,
  MERGE_STATE_LABELS,
  PATTERN_HELP,
  RULE_LABELS,
  generalStateReason,
  generalTechnicalDetail,
  mergeStopReason,
  mergeTechnicalDetail,
} from "./labels";
import { FIELD_HELP, GROUP_HELP, KIND_HELP } from "./global/texts";
import { GENERAL_STATES, MERGE_STATES } from "./types";

const FORBIDDEN = /MC_SEO_|GITHUB_MERGE_TOKEN|jeton|pull request/i;

describe("generalStateReason", () => {
  it("promet la mise en ligne seulement si les fusions sont actives", () => {
    expect(generalStateReason("ACTIVE", "ACTIVE")).toContain("met en ligne seul");
    for (const m of ["OFF_GENERAL", "OFF_POLICY", "OFF_ENV", "NO_TOKEN"] as const) {
      expect(generalStateReason("ACTIVE", m)).toBe("Il détecte, approuve et vérifie seul ; les mises en ligne sont à l'arrêt (voir ci-dessous).");
    }
  });
  it("les autres états ne dépendent pas des fusions", () => {
    for (const s of ["OFF_ENV", "OFF_SUPERVISOR", "OFF_POLICY"] as const) {
      for (const m of MERGE_STATES) expect(generalStateReason(s, m)).toBe(GENERAL_STATE_REASONS[s]);
    }
  });
});

describe("textes sans terme technique", () => {
  it("états et fusions : aucun nom de variable ni « jeton » dans le texte principal", () => {
    for (const s of GENERAL_STATES) expect(`${GENERAL_STATE_TITLES[s]} ${GENERAL_STATE_REASONS[s]}`).not.toMatch(FORBIDDEN);
    for (const m of MERGE_STATES) expect(`${MERGE_STATE_LABELS[m]} ${MERGE_STATE_HINTS[m]} ${mergeStopReason(m) ?? ""}`).not.toMatch(FORBIDDEN);
  });
  it("règles, modes de paiement, types d'actions, aides : rien d'interdit", () => {
    for (const r of AUTOPILOT_RULES) expect(RULE_LABELS[r], r).toBeTruthy();
    for (const r of AUTOPILOT_RULES) expect(RULE_LABELS[r], r).not.toMatch(FORBIDDEN);
    expect(Object.values(AUTH_MODE_DISPLAY).join(" ")).not.toMatch(/authentification/i);
    expect(Object.values(KIND_DISPLAY).join(" ")).not.toMatch(FORBIDDEN);
    expect(Object.values({ ...KIND_HELP, ...GROUP_HELP, ...FIELD_HELP }).join(" ")).not.toMatch(FORBIDDEN);
  });
  it("textes exacts demandés", () => {
    expect(GENERAL_STATE_REASONS.OFF_ENV).toBe(
      "L'autopilote n'est pas encore mis en service sur le serveur. Tant que ce n'est pas fait, il ne fait rien. Cela se règle à l'installation du serveur, pas depuis cet écran.",
    );
    expect(GENERAL_STATE_REASONS.OFF_SUPERVISOR).toBe(
      "Le superviseur SEO, qui prépare les propositions, est éteint sur le serveur. Sans lui, l'autopilote ne fait rien. Cela se règle à l'installation du serveur, pas depuis cet écran.",
    );
    expect(MERGE_STATE_HINTS.OFF_ENV).toBe("Le serveur interdit les mises en ligne automatiques. Cela se règle à l'installation du serveur.");
    expect(MERGE_STATE_LABELS.NO_TOKEN).toBe("Mises en ligne impossibles : l'autorisation de mise en ligne n'est pas configurée sur le serveur.");
    expect(AUTH_MODE_DISPLAY).toEqual({
      API: "Clé API (paiement à l'usage)",
      SUBSCRIPTION: "Abonnement Claude",
      API_THEN_SUBSCRIPTION: "Clé API, puis abonnement à la date choisie",
    });
  });
  it("motifs de chemins expliqués avec exemples", () => {
    expect(PATTERN_HELP).toContain("Un chemin par ligne");
    expect(PATTERN_HELP).toContain("« docs/** »");
    expect(PATTERN_HELP).toContain("« **/tarifs* »");
    expect(FIELD_HELP.protectedPaths).toContain(PATTERN_HELP);
  });
});

describe("détails techniques", () => {
  it("le nom exact du réglage n'est donné que pour l'état concerné", () => {
    expect(generalTechnicalDetail("OFF_ENV")).toContain("MC_SEO_AUTONOMY_ENABLED");
    expect(generalTechnicalDetail("OFF_SUPERVISOR")).toContain("MC_SEO_SUPERVISOR_ENABLED");
    expect(generalTechnicalDetail("ACTIVE")).toBeNull();
    expect(generalTechnicalDetail("OFF_POLICY")).toBeNull();
    expect(mergeTechnicalDetail("OFF_ENV")).toContain("MC_SEO_AUTONOMY_MERGE_ENABLED");
    expect(mergeTechnicalDetail("NO_TOKEN")).toContain("GITHUB_MERGE_TOKEN");
    for (const m of ["ACTIVE", "OFF_GENERAL", "OFF_POLICY"] as const) expect(mergeTechnicalDetail(m)).toBeNull();
  });
});
