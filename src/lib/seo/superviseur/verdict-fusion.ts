/**
 * Verdict du vérificateur au moment où une pull request est fusionnée : pur, sans base ni réseau.
 *
 * Le verdict est stocké dans `AutopilotRecState` (`verifyState`, `verifyVerdict` OK | REFUS, `verifiedHeadSha`, `verifyReasons`) et ne vaut que pour
 * le commit vérifié (`verifiedHeadSha`) : voir `isVerdictUsable` (autopilote/garde-etat.ts), dont ce module reprend exactement la règle. Les
 * codes de garde-fou (`VERIFIER_REFUSE`, `VERIFIER_PERIME`, `VERIFIER_ABSENT`) sont ceux de `assessRecommendationMerge` (autopilote/fusion.ts) ;
 * `VERIFIER_REFUSED` est le nom de la règle d'attente de l'autopilote pour le même cas.
 */

export type VerdictVerificateur = "FAVORABLE" | "REFUSE" | "PERIME" | "ABSENT";

export interface EtatVerdict {
  verifyState: string | null;
  verifyVerdict: string | null;
  verifiedHeadSha: string | null;
}

/** Verdict applicable au commit `headSha` (le dernier commit de la PR). */
export function verdictPourCommit(etat: EtatVerdict | null | undefined, headSha: string): VerdictVerificateur {
  if (!etat || etat.verifyState !== "DONE" || !etat.verifiedHeadSha || (etat.verifyVerdict !== "OK" && etat.verifyVerdict !== "REFUS")) return "ABSENT";
  if (!headSha || etat.verifiedHeadSha !== headSha) return "PERIME";
  return etat.verifyVerdict === "OK" ? "FAVORABLE" : "REFUSE";
}

export interface FusionMalgreVerdict {
  /** Vrai : la PR est fusionnée alors que le vérificateur n'avait PAS donné de verdict favorable pour son dernier commit. Faux : verdict favorable. `null` : non applicable (PR non fusionnée) ou impossible à dire (aucune recommandation du dashboard ne suit cette PR). */
  fusionneAlorsQueVerdictDefavorable: boolean | null;
  verdict: VerdictVerificateur | "NON_SUIVI";
  /** Code du garde-fou correspondant (mêmes noms que la fusion par le chat), ou null. `VERIFIER_REFUSED` : refus explicite du commit fusionné. */
  codeGardeFou: "VERIFIER_REFUSED" | "VERIFIER_PERIME" | "VERIFIER_ABSENT" | null;
  /** Phrase écrite par le serveur (jamais de texte de la PR). */
  phrase: string;
}

/**
 * `fusionnee` : la PR est fusionnée sur GitHub. `suivie` : une recommandation du dashboard est liée à cette PR (sinon aucun vérificateur n'a pu
 * la relire : on ne dit ni oui ni non). `headSha` : dernier commit de la PR (celui qui a été fusionné).
 */
export function fusionMalgreVerdict(p: { fusionnee: boolean; suivie: boolean; etat: EtatVerdict | null; headSha: string }): FusionMalgreVerdict {
  if (!p.fusionnee) {
    return { fusionneAlorsQueVerdictDefavorable: null, verdict: p.suivie ? verdictPourCommit(p.etat, p.headSha) : "NON_SUIVI", codeGardeFou: null, phrase: "La PR n'est pas fusionnée : la question ne se pose pas encore." };
  }
  if (!p.suivie) {
    return { fusionneAlorsQueVerdictDefavorable: null, verdict: "NON_SUIVI", codeGardeFou: null, phrase: "Aucune recommandation du dashboard ne suit cette PR : aucun verdict du vérificateur à comparer, on ne peut pas dire si elle a été fusionnée sans son accord." };
  }
  const verdict = verdictPourCommit(p.etat, p.headSha);
  switch (verdict) {
    case "FAVORABLE":
      return { fusionneAlorsQueVerdictDefavorable: false, verdict, codeGardeFou: null, phrase: "Le vérificateur avait donné un verdict favorable pour le dernier commit de la PR avant sa fusion." };
    case "REFUSE":
      return { fusionneAlorsQueVerdictDefavorable: true, verdict, codeGardeFou: "VERIFIER_REFUSED", phrase: "ATTENTION : cette PR a été fusionnée alors que le vérificateur avait REFUSÉ son dernier commit (VERIFIER_REFUSED)." };
    case "PERIME":
      return { fusionneAlorsQueVerdictDefavorable: true, verdict, codeGardeFou: "VERIFIER_PERIME", phrase: "ATTENTION : cette PR a été fusionnée sans verdict favorable sur son dernier commit : le verdict du vérificateur portait sur un commit plus ancien (la PR a changé depuis sa relecture)." };
    case "ABSENT":
      return { fusionneAlorsQueVerdictDefavorable: true, verdict, codeGardeFou: "VERIFIER_ABSENT", phrase: "ATTENTION : cette PR a été fusionnée sans aucun verdict du vérificateur (pas relue, ou relecture inachevée)." };
  }
}
