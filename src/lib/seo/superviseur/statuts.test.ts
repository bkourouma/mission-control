import { describe, expect, it } from "vitest";
import { allowedTransitions, canTransition, isFinal, isStatus, transition, TransitionRefusee } from "./statuts";
import type { RecommendationKind, RecommendationStatus } from "./types";

const STATUTS: readonly RecommendationStatus[] = [
  "PROPOSED",
  "APPROVED",
  "IN_PROGRESS",
  "PR_OPEN",
  "INTEGRATED",
  "READY_TO_MERGE",
  "VERIFYING",
  "MERGED",
  "DEPLOYING",
  "DONE",
  "DISMISSED",
  "FAILED",
  "RESOLVED",
  "ROLLED_BACK",
];

const KINDS: readonly RecommendationKind[] = ["CODE", "WORDPRESS_DRAFT", "EXTERNAL_MANUAL", "EXTERNAL_AUTO"];

/** Table attendue, recopiée de docs/ARCHITECTURE.md (« Cycle de vie des statuts »), pour une recommandation CODE. */
const ATTENDU_CODE: Record<RecommendationStatus, readonly RecommendationStatus[]> = {
  PROPOSED: ["APPROVED", "DISMISSED", "RESOLVED"],
  APPROVED: ["IN_PROGRESS", "DONE", "DISMISSED", "FAILED"],
  IN_PROGRESS: ["PR_OPEN", "FAILED", "DISMISSED", "APPROVED", "RESOLVED"],
  PR_OPEN: ["INTEGRATED", "MERGED", "FAILED", "DISMISSED"],
  INTEGRATED: ["READY_TO_MERGE", "PR_OPEN", "MERGED", "FAILED", "DISMISSED"],
  READY_TO_MERGE: ["MERGED", "INTEGRATED", "PR_OPEN", "VERIFYING", "FAILED", "DISMISSED"],
  VERIFYING: ["READY_TO_MERGE", "INTEGRATED", "PR_OPEN", "MERGED", "FAILED", "DISMISSED"],
  MERGED: ["DONE", "DEPLOYING"],
  DEPLOYING: ["DONE", "ROLLED_BACK", "FAILED"],
  DONE: [],
  DISMISSED: ["PROPOSED"],
  FAILED: ["APPROVED", "DISMISSED"],
  RESOLVED: ["PROPOSED", "DISMISSED"],
  ROLLED_BACK: ["PROPOSED", "DISMISSED"],
};

/** Table attendue pour les recommandations hors CODE : aucun statut de pull request, IN_PROGRESS vers DONE permis. */
const ATTENDU_HORS_CODE: Record<RecommendationStatus, readonly RecommendationStatus[]> = {
  PROPOSED: ["APPROVED", "DISMISSED", "RESOLVED"],
  APPROVED: ["IN_PROGRESS", "DONE", "DISMISSED", "FAILED"],
  IN_PROGRESS: ["DONE", "FAILED", "DISMISSED", "APPROVED"],
  PR_OPEN: ["FAILED", "DISMISSED"],
  INTEGRATED: ["FAILED", "DISMISSED"],
  READY_TO_MERGE: ["FAILED", "DISMISSED"],
  VERIFYING: ["FAILED", "DISMISSED"],
  MERGED: ["DONE"],
  DEPLOYING: ["DONE", "FAILED"],
  DONE: [],
  DISMISSED: ["PROPOSED"],
  FAILED: ["APPROVED", "DISMISSED"],
  RESOLVED: ["PROPOSED", "DISMISSED"],
  ROLLED_BACK: ["PROPOSED", "DISMISSED"],
};

/** Une action à faire soi-même restée en cours trop longtemps est remise « à examiner » (IN_PROGRESS vers PROPOSED), seule exception. */
const ATTENDU_MANUEL: Record<RecommendationStatus, readonly RecommendationStatus[]> = {
  ...ATTENDU_HORS_CODE,
  IN_PROGRESS: [...ATTENDU_HORS_CODE.IN_PROGRESS, "PROPOSED"],
};

function attendu(kind: RecommendationKind) {
  return kind === "CODE" ? ATTENDU_CODE : kind === "EXTERNAL_MANUAL" ? ATTENDU_MANUEL : ATTENDU_HORS_CODE;
}

const MAINTENANT = new Date("2026-10-27T10:00:00.000Z");

describe("machine d'états : table complète des transitions", () => {
  for (const kind of KINDS) {
    describe(`type ${kind}`, () => {
      for (const de of STATUTS) {
        for (const vers of STATUTS) {
          const permis = attendu(kind)[de].includes(vers);
          it(`${de} vers ${vers} : ${permis ? "permis" : "refusé"}`, () => {
            expect(canTransition(de, vers, kind)).toBe(permis);
            if (permis) {
              expect(transition({ status: de, kind }, vers, MAINTENANT).status).toBe(vers);
            } else {
              expect(() => transition({ status: de, kind }, vers, MAINTENANT)).toThrow(TransitionRefusee);
            }
          });
        }
      }
    });
  }
});

describe("transition : patch renvoyé", () => {
  it("pose decidedAt avec la date fournie vers APPROVED", () => {
    expect(transition({ status: "PROPOSED", kind: "CODE" }, "APPROVED", MAINTENANT)).toEqual({ status: "APPROVED", decidedAt: MAINTENANT });
  });

  it("pose decidedAt avec la date fournie vers DISMISSED", () => {
    expect(transition({ status: "PROPOSED", kind: "EXTERNAL_MANUAL" }, "DISMISSED", MAINTENANT)).toEqual({
      status: "DISMISSED",
      decidedAt: MAINTENANT,
    });
  });

  it("ne pose pas decidedAt pour les autres statuts d'arrivée", () => {
    const patch = transition({ status: "APPROVED", kind: "CODE" }, "IN_PROGRESS", MAINTENANT);
    expect(patch).toEqual({ status: "IN_PROGRESS" });
    expect("decidedAt" in patch).toBe(false);
    expect(transition({ status: "APPROVED", kind: "WORDPRESS_DRAFT" }, "DONE", MAINTENANT)).toEqual({ status: "DONE" });
    expect(transition({ status: "APPROVED", kind: "CODE" }, "FAILED", MAINTENANT)).toEqual({ status: "FAILED" });
  });

  it("repose decidedAt à la nouvelle approbation après un échec", () => {
    expect(transition({ status: "FAILED", kind: "CODE" }, "APPROVED", MAINTENANT)).toEqual({ status: "APPROVED", decidedAt: MAINTENANT });
  });

  it("relâcher le verrou (IN_PROGRESS vers APPROVED) ne repose pas decidedAt", () => {
    for (const kind of KINDS) {
      const patch = transition({ status: "IN_PROGRESS", kind }, "APPROVED", MAINTENANT);
      expect(patch).toEqual({ status: "APPROVED" });
      expect("decidedAt" in patch).toBe(false);
    }
  });

  it("rouvrir une recommandation rejetée la remet à examiner, sans decidedAt", () => {
    expect(transition({ status: "DISMISSED", kind: "CODE" }, "PROPOSED", MAINTENANT)).toEqual({ status: "PROPOSED" });
  });

  it("utilise la date courante quand now est omis", () => {
    const avant = Date.now();
    const patch = transition({ status: "PROPOSED", kind: "CODE" }, "APPROVED");
    const apres = Date.now();
    expect(patch.decidedAt).toBeInstanceOf(Date);
    const pose = (patch.decidedAt as Date).getTime();
    expect(pose).toBeGreaterThanOrEqual(avant);
    expect(pose).toBeLessThanOrEqual(apres);
  });

  it("ne modifie pas la recommandation passée en entrée", () => {
    const reco = Object.freeze({ status: "PROPOSED" as RecommendationStatus, kind: "CODE" as RecommendationKind });
    const patch = transition(reco, "APPROVED", MAINTENANT);
    expect(reco).toEqual({ status: "PROPOSED", kind: "CODE" });
    expect(patch).not.toBe(reco);
  });
});

describe("transition : refus", () => {
  it("lève TransitionRefusee avec un message français et les propriétés de et vers", () => {
    let erreur: unknown;
    try {
      transition({ status: "PROPOSED", kind: "CODE" }, "DONE", MAINTENANT);
    } catch (e) {
      erreur = e;
    }
    expect(erreur).toBeInstanceOf(TransitionRefusee);
    expect(erreur).toBeInstanceOf(Error);
    const refus = erreur as TransitionRefusee;
    expect(refus.name).toBe("TransitionRefusee");
    expect(refus.de).toBe("PROPOSED");
    expect(refus.vers).toBe("DONE");
    expect(refus.message).toContain("Transition refusée");
    expect(refus.message).toContain("À examiner");
    expect(refus.message).toContain("Terminée");
  });

  it("refuse de rester sur le même statut", () => {
    expect(() => transition({ status: "APPROVED", kind: "CODE" }, "APPROVED")).toThrow(/le statut ne change pas/);
  });

  it("réserve les statuts de pull request au type CODE", () => {
    for (const kind of KINDS.filter((k) => k !== "CODE")) {
      expect(() => transition({ status: "IN_PROGRESS", kind }, "PR_OPEN")).toThrow(/pull request/);
      expect(canTransition("PR_OPEN", "INTEGRATED", kind)).toBe(false);
      expect(canTransition("PR_OPEN", "MERGED", kind)).toBe(false);
      expect(canTransition("INTEGRATED", "READY_TO_MERGE", kind)).toBe(false);
    }
    expect(canTransition("IN_PROGRESS", "PR_OPEN", "CODE")).toBe(true);
  });

  it("interdit IN_PROGRESS vers DONE pour CODE, et le permet pour les autres types", () => {
    expect(canTransition("IN_PROGRESS", "DONE", "CODE")).toBe(false);
    expect(() => transition({ status: "IN_PROGRESS", kind: "CODE" }, "DONE")).toThrow(TransitionRefusee);
    for (const kind of KINDS.filter((k) => k !== "CODE")) {
      expect(canTransition("IN_PROGRESS", "DONE", kind)).toBe(true);
    }
  });

  it("permet DISMISSED vers PROPOSED et FAILED vers APPROVED", () => {
    for (const kind of KINDS) {
      expect(canTransition("DISMISSED", "PROPOSED", kind)).toBe(true);
      expect(canTransition("FAILED", "APPROVED", kind)).toBe(true);
    }
  });

  it("RESOLVED : PROPOSED vers RESOLVED sans decidedAt, RESOLVED vers PROPOSED ou DISMISSED", () => {
    for (const kind of KINDS) {
      expect(transition({ status: "PROPOSED", kind }, "RESOLVED", MAINTENANT)).toEqual({ status: "RESOLVED" });
      expect(transition({ status: "RESOLVED", kind }, "PROPOSED", MAINTENANT)).toEqual({ status: "PROPOSED" });
      expect(transition({ status: "RESOLVED", kind }, "DISMISSED", MAINTENANT)).toEqual({ status: "DISMISSED", decidedAt: MAINTENANT });
      expect(canTransition("RESOLVED", "APPROVED", kind)).toBe(false);
      expect(canTransition("APPROVED", "RESOLVED", kind)).toBe(false);
    }
  });

  it("IN_PROGRESS vers RESOLVED : Claude n'a rien modifié, sans decidedAt, réservé aux modifications du site (CODE)", () => {
    expect(transition({ status: "IN_PROGRESS", kind: "CODE" }, "RESOLVED", MAINTENANT)).toEqual({ status: "RESOLVED" });
    for (const kind of KINDS.filter((k) => k !== "CODE")) {
      expect(canTransition("IN_PROGRESS", "RESOLVED", kind)).toBe(false);
      expect(() => transition({ status: "IN_PROGRESS", kind }, "RESOLVED")).toThrow(TransitionRefusee);
    }
  });

  it("IN_PROGRESS vers PROPOSED : réservé aux actions à faire soi-même", () => {
    expect(transition({ status: "IN_PROGRESS", kind: "EXTERNAL_MANUAL" }, "PROPOSED", MAINTENANT)).toEqual({ status: "PROPOSED" });
    for (const kind of KINDS.filter((k) => k !== "EXTERNAL_MANUAL")) {
      expect(canTransition("IN_PROGRESS", "PROPOSED", kind)).toBe(false);
      expect(() => transition({ status: "IN_PROGRESS", kind }, "PROPOSED")).toThrow(TransitionRefusee);
    }
  });

  it("autopilote : chemins VERIFYING, DEPLOYING et ROLLED_BACK pour CODE", () => {
    expect(canTransition("READY_TO_MERGE", "VERIFYING", "CODE")).toBe(true);
    expect(canTransition("VERIFYING", "READY_TO_MERGE", "CODE")).toBe(true);
    expect(canTransition("VERIFYING", "MERGED", "CODE")).toBe(true);
    expect(canTransition("MERGED", "DEPLOYING", "CODE")).toBe(true);
    expect(canTransition("DEPLOYING", "DONE", "CODE")).toBe(true);
    expect(canTransition("DEPLOYING", "ROLLED_BACK", "CODE")).toBe(true);
    expect(canTransition("ROLLED_BACK", "PROPOSED", "CODE")).toBe(true);
    expect(canTransition("DEPLOYING", "PR_OPEN", "CODE")).toBe(false);
    expect(canTransition("DEPLOYING", "MERGED", "CODE")).toBe(false);
    expect(canTransition("ROLLED_BACK", "DONE", "CODE")).toBe(false);
    expect(canTransition("PR_OPEN", "VERIFYING", "CODE")).toBe(false);
  });

  it("autopilote : aucun nouveau statut ne s'atteint hors CODE, et decidedAt n'est pas posé", () => {
    for (const kind of KINDS.filter((k) => k !== "CODE")) {
      expect(canTransition("READY_TO_MERGE", "VERIFYING", kind)).toBe(false);
      expect(canTransition("MERGED", "DEPLOYING", kind)).toBe(false);
      expect(canTransition("DEPLOYING", "ROLLED_BACK", kind)).toBe(false);
    }
    expect(transition({ status: "READY_TO_MERGE", kind: "CODE" }, "VERIFYING", MAINTENANT)).toEqual({ status: "VERIFYING" });
    expect(transition({ status: "DEPLOYING", kind: "CODE" }, "ROLLED_BACK", MAINTENANT)).toEqual({ status: "ROLLED_BACK" });
    expect(isFinal("DEPLOYING")).toBe(false);
    expect(isFinal("ROLLED_BACK")).toBe(false);
  });

  it("n'autorise aucune sortie depuis DONE", () => {
    for (const vers of STATUTS) expect(canTransition("DONE", vers, "CODE")).toBe(false);
  });
});

describe("allowedTransitions", () => {
  for (const kind of KINDS) {
    it(`renvoie les statuts atteignables pour ${kind}`, () => {
      for (const de of STATUTS) {
        expect([...allowedTransitions(de, kind)].sort()).toEqual([...attendu(kind)[de]].sort());
      }
    });
  }

  it("renvoie une copie : la modifier ne change pas la table", () => {
    const liste = allowedTransitions("PROPOSED", "CODE");
    liste.push("DONE");
    expect(allowedTransitions("PROPOSED", "CODE")).not.toContain("DONE");
  });
});

describe("isStatus", () => {
  it("reconnaît les onze statuts", () => {
    for (const s of STATUTS) expect(isStatus(s)).toBe(true);
  });

  it("refuse les valeurs inconnues ou d'un autre type", () => {
    for (const v of ["proposed", "", "OPEN", "PR_OPENED", null, undefined, 3, {}, []]) {
      expect(isStatus(v)).toBe(false);
    }
  });
});

describe("isFinal", () => {
  it("ne considère que DONE comme final", () => {
    for (const s of STATUTS) expect(isFinal(s)).toBe(s === "DONE");
  });
});
