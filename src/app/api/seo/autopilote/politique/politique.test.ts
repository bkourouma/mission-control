import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { HttpError } from "@/lib/http";
import { PolitiqueInvalide } from "@/lib/seo/autopilote/politique";
import { globalPolicyPatchSchema, sitePolicyPatchSchema } from "@/lib/seo/autopilote/schemas";
import type { AutopilotEnvDto } from "@/components/seo/autopilote/reglages/types";
import { computeGeneralState, computeMergeState, readEnvFlags } from "./etat";
import { messageForIssue, parsePatch, traduireErreurs } from "./erreurs";
import { changeMessage, changeSeverity, diffFields, sameValue } from "./journalisation";
import { toGlobalDto, toOverrideDto } from "./serialisation";

const okEnv: AutopilotEnvDto = { cycleEnabled: true, supervisorEnabled: true, mergeAllowedByEnv: true, mergeTokenConfigured: true };
const on = { enabled: true, mergeEnabled: true };

describe("états", () => {
  it("applique l'ordre de priorité de l'état général", () => {
    expect(computeGeneralState(on, okEnv)).toBe("ACTIVE");
    expect(computeGeneralState({ enabled: false }, okEnv)).toBe("OFF_POLICY");
    expect(computeGeneralState({ enabled: false }, { ...okEnv, supervisorEnabled: false })).toBe("OFF_SUPERVISOR");
    expect(computeGeneralState({ enabled: false }, { ...okEnv, supervisorEnabled: false, cycleEnabled: false })).toBe("OFF_ENV");
  });

  it("applique l'ordre de priorité de l'état des fusions", () => {
    expect(computeMergeState(on, okEnv)).toBe("ACTIVE");
    expect(computeMergeState(on, { ...okEnv, cycleEnabled: false })).toBe("OFF_GENERAL");
    expect(computeMergeState({ enabled: false, mergeEnabled: false }, okEnv)).toBe("OFF_GENERAL");
    expect(computeMergeState({ enabled: true, mergeEnabled: false }, { ...okEnv, mergeAllowedByEnv: false })).toBe("OFF_POLICY");
    expect(computeMergeState(on, { ...okEnv, mergeAllowedByEnv: false, mergeTokenConfigured: false })).toBe("OFF_ENV");
    expect(computeMergeState(on, { ...okEnv, mergeTokenConfigured: false })).toBe("NO_TOKEN");
  });

  it("n'expose que des indicateurs, jamais une valeur de variable", () => {
    const flags = readEnvFlags({ MC_SEO_AUTONOMY_ENABLED: "1", GITHUB_MERGE_TOKEN: "secret-test" } as unknown as NodeJS.ProcessEnv);
    expect(flags.mergeTokenConfigured).toBe(true);
    expect(JSON.stringify(flags)).not.toContain("secret-test");
    expect(Object.values(flags).every((v) => typeof v === "boolean")).toBe(true);
  });
});

describe("différences et journal", () => {
  it("compare les listes sans tenir compte de l'ordre", () => {
    expect(sameValue(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameValue(["a"], ["a", "b"])).toBe(false);
    expect(sameValue(null, undefined)).toBe(true);
    expect(sameValue(3, 5)).toBe(false);
  });

  it("ne retient que les champs réellement modifiés", () => {
    const changes = diffFields({ a: 1, l: ["x", "y"], z: true }, { a: 1, l: ["y", "x"], z: false }, ["a", "l", "z"]);
    expect(changes).toEqual({ z: { de: true, vers: false } });
  });

  it("rédige un message en français et fixe la gravité", () => {
    const changes = { enabled: { de: true, vers: false }, maxMergesPerDay: { de: 3, vers: 5 } };
    expect(changeMessage(changes)).toBe("Réglages de l'autopilote modifiés par vous : autopilote coupé ; fusions par jour 3 → 5.");
    expect(changeSeverity(changes)).toBe("WARNING");
    expect(changeSeverity({ maxOpenPrs: { de: 1, vers: 2 } })).toBe("INFO");
    expect(changeSeverity({ enabled: { de: false, vers: true } })).toBe("INFO");
    expect(changeMessage({ maxOpenPrs: { de: null, vers: 2 } }, "Mon site")).toBe(
      "Réglages de l'autopilote modifiés par vous pour Mon site : propositions de modification (PR) ouvertes hérité → 2.",
    );
  });
});

describe("traduction des erreurs", () => {
  it("traduit les clés inconnues", () => {
    expect(() => parsePatch(globalPolicyPatchSchema, { pausedAt: "x" })).toThrow(new HttpError(400, "Réglage inconnu : pausedAt."));
    expect(() => parsePatch(sitePolicyPatchSchema, { pauseReason: "x" })).toThrow("Réglage inconnu : pauseReason.");
  });

  it("garde les messages français du schéma et remplace les messages anglais par défaut", () => {
    expect(() => parsePatch(globalPolicyPatchSchema, { maxMergesPerDay: 9999 })).toThrow(/Fusions par jour/);
    expect(() => parsePatch(globalPolicyPatchSchema, [])).toThrow("Le corps de la requête doit être un objet JSON.");
    expect(messageForIssue({ code: "too_small", message: "Too small: expected string", path: ["x"] })).toBe("Valeur invalide.");
  });

  it("convertit PolitiqueInvalide et laisse passer les erreurs techniques", async () => {
    await expect(traduireErreurs(async () => { throw new PolitiqueInvalide("Site introuvable."); })).rejects.toMatchObject({ status: 404 });
    await expect(traduireErreurs(async () => { throw new PolitiqueInvalide("Autre."); })).rejects.toMatchObject({ status: 400, message: "Autre." });
    await expect(traduireErreurs(async () => { throw new ZodError([]); })).rejects.toBeInstanceOf(HttpError);
    await expect(traduireErreurs(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
  });
});

describe("sérialisation", () => {
  it("convertit les dates en texte ISO ou null", () => {
    const d = new Date("2026-10-01T10:00:00Z");
    const g = toGlobalDto({ authSwitchedAt: d, updatedAt: null } as never);
    expect(g.authSwitchedAt).toBe(d.toISOString());
    expect(g.updatedAt).toBeNull();
    const o = toOverrideDto({ pausedAt: d, updatedAt: d } as never);
    expect(o.pausedAt).toBe(d.toISOString());
  });
});
