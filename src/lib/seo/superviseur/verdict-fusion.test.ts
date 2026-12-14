import { describe, expect, it } from "vitest";
import { fusionMalgreVerdict, verdictPourCommit, type EtatVerdict } from "./verdict-fusion";

const SHA = "a".repeat(40);
const AUTRE = "b".repeat(40);
const etat = (over: Partial<EtatVerdict> = {}): EtatVerdict => ({ verifyState: "DONE", verifyVerdict: "OK", verifiedHeadSha: SHA, ...over });

describe("verdictPourCommit", () => {
  it("favorable : verdict OK pour le même commit", () => {
    expect(verdictPourCommit(etat(), SHA)).toBe("FAVORABLE");
  });

  it("refusé : verdict REFUS pour le même commit", () => {
    expect(verdictPourCommit(etat({ verifyVerdict: "REFUS" }), SHA)).toBe("REFUSE");
  });

  it("périmé : verdict (OK ou REFUS) portant sur un autre commit, ou commit courant vide", () => {
    expect(verdictPourCommit(etat(), AUTRE)).toBe("PERIME");
    expect(verdictPourCommit(etat({ verifyVerdict: "REFUS" }), AUTRE)).toBe("PERIME");
    expect(verdictPourCommit(etat(), "")).toBe("PERIME");
  });

  it("absent : pas d'état, relecture inachevée, verdict inconnu ou commit vérifié manquant", () => {
    expect(verdictPourCommit(null, SHA)).toBe("ABSENT");
    expect(verdictPourCommit(undefined, SHA)).toBe("ABSENT");
    for (const verifyState of ["PENDING", "RUNNING", "FAILED", null]) expect(verdictPourCommit(etat({ verifyState }), SHA)).toBe("ABSENT");
    expect(verdictPourCommit(etat({ verifyVerdict: null }), SHA)).toBe("ABSENT");
    expect(verdictPourCommit(etat({ verifyVerdict: "PEUT-ETRE" }), SHA)).toBe("ABSENT");
    expect(verdictPourCommit(etat({ verifiedHeadSha: null }), SHA)).toBe("ABSENT");
    expect(verdictPourCommit(etat({ verifiedHeadSha: "" }), SHA)).toBe("ABSENT");
  });

  it("un état absent l'emporte sur un commit vide (ABSENT, pas PERIME)", () => {
    expect(verdictPourCommit(null, "")).toBe("ABSENT");
  });
});

describe("fusionMalgreVerdict", () => {
  it("PR non fusionnée : non applicable, aucun code, verdict seulement si suivie", () => {
    const suivie = fusionMalgreVerdict({ fusionnee: false, suivie: true, etat: etat(), headSha: SHA });
    expect(suivie).toMatchObject({ fusionneAlorsQueVerdictDefavorable: null, verdict: "FAVORABLE", codeGardeFou: null });
    const nonSuivie = fusionMalgreVerdict({ fusionnee: false, suivie: false, etat: etat(), headSha: SHA });
    expect(nonSuivie).toMatchObject({ fusionneAlorsQueVerdictDefavorable: null, verdict: "NON_SUIVI", codeGardeFou: null });
  });

  it("PR fusionnée mais non suivie : impossible à dire, jamais « fusionnée sans accord »", () => {
    const r = fusionMalgreVerdict({ fusionnee: true, suivie: false, etat: etat({ verifyVerdict: "REFUS" }), headSha: SHA });
    expect(r).toMatchObject({ fusionneAlorsQueVerdictDefavorable: null, verdict: "NON_SUIVI", codeGardeFou: null });
  });

  it("fusionnée avec verdict favorable : faux, aucun code", () => {
    expect(fusionMalgreVerdict({ fusionnee: true, suivie: true, etat: etat(), headSha: SHA })).toMatchObject({ fusionneAlorsQueVerdictDefavorable: false, verdict: "FAVORABLE", codeGardeFou: null });
  });

  it("fusionnée malgré un refus : VERIFIER_REFUSED", () => {
    const r = fusionMalgreVerdict({ fusionnee: true, suivie: true, etat: etat({ verifyVerdict: "REFUS" }), headSha: SHA });
    expect(r).toMatchObject({ fusionneAlorsQueVerdictDefavorable: true, verdict: "REFUSE", codeGardeFou: "VERIFIER_REFUSED" });
    expect(r.phrase).toContain("VERIFIER_REFUSED");
  });

  it("fusionnée avec un verdict périmé : VERIFIER_PERIME", () => {
    expect(fusionMalgreVerdict({ fusionnee: true, suivie: true, etat: etat(), headSha: AUTRE })).toMatchObject({ fusionneAlorsQueVerdictDefavorable: true, verdict: "PERIME", codeGardeFou: "VERIFIER_PERIME" });
  });

  it("fusionnée sans verdict (état absent ou inachevé) : VERIFIER_ABSENT", () => {
    expect(fusionMalgreVerdict({ fusionnee: true, suivie: true, etat: null, headSha: SHA })).toMatchObject({ fusionneAlorsQueVerdictDefavorable: true, verdict: "ABSENT", codeGardeFou: "VERIFIER_ABSENT" });
    expect(fusionMalgreVerdict({ fusionnee: true, suivie: true, etat: etat({ verifyState: "RUNNING" }), headSha: SHA }).codeGardeFou).toBe("VERIFIER_ABSENT");
  });

  it("la phrase est écrite par le serveur et jamais vide", () => {
    for (const fusionnee of [true, false]) for (const suivie of [true, false]) expect(fusionMalgreVerdict({ fusionnee, suivie, etat: null, headSha: SHA }).phrase.length).toBeGreaterThan(10);
  });
});
