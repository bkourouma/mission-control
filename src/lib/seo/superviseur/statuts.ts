import type { RecommendationKind, RecommendationStatus } from "./types";
import { PULL_REQUEST_STATUSES, RECOMMENDATION_STATUSES, STATUS_LABELS } from "./types";

/**
 * Machine d'états d'une recommandation (voir « Cycle de vie des statuts » dans docs/ARCHITECTURE.md). Pure : aucun accès à la base.
 * Les transitions listées ici sont celles que le type de recommandation permet, voir `canTransition`.
 */
export const TRANSITIONS: Readonly<Record<RecommendationStatus, readonly RecommendationStatus[]>> = {
  PROPOSED: ["APPROVED", "DISMISSED", "RESOLVED"],
  APPROVED: ["IN_PROGRESS", "DONE", "DISMISSED", "FAILED"],
  IN_PROGRESS: ["PR_OPEN", "DONE", "FAILED", "DISMISSED", "APPROVED", "RESOLVED", "PROPOSED"],
  PR_OPEN: ["INTEGRATED", "MERGED", "FAILED", "DISMISSED"],
  INTEGRATED: ["READY_TO_MERGE", "PR_OPEN", "MERGED", "FAILED", "DISMISSED"],
  READY_TO_MERGE: ["MERGED", "INTEGRATED", "PR_OPEN", "VERIFYING", "FAILED", "DISMISSED"],
  VERIFYING: ["READY_TO_MERGE", "INTEGRATED", "PR_OPEN", "MERGED", "FAILED", "DISMISSED"],
  MERGED: ["DONE", "DEPLOYING"],
  DEPLOYING: ["DONE", "ROLLED_BACK", "FAILED"],
  ROLLED_BACK: ["PROPOSED", "DISMISSED"],
  DONE: [],
  DISMISSED: ["PROPOSED"],
  FAILED: ["APPROVED", "DISMISSED"],
  RESOLVED: ["PROPOSED", "DISMISSED"],
};

/** Erreur levée quand une transition est interdite : le message est en français et sans donnée sensible. */
export class TransitionRefusee extends Error {
  constructor(
    readonly de: RecommendationStatus,
    readonly vers: RecommendationStatus,
    motif: string,
  ) {
    super(`Transition refusée : « ${STATUS_LABELS[de]} » vers « ${STATUS_LABELS[vers]} » (${motif}).`);
    this.name = "TransitionRefusee";
  }
}

/** Vrai si le statut est une valeur connue (garde pour les données lues en base). */
export function isStatus(value: unknown): value is RecommendationStatus {
  return typeof value === "string" && (RECOMMENDATION_STATUSES as readonly string[]).includes(value);
}

/** Statuts atteignables depuis `from` pour une recommandation de ce type. */
export function allowedTransitions(from: RecommendationStatus, kind: RecommendationKind): RecommendationStatus[] {
  return TRANSITIONS[from].filter((to) => motifRefus(from, to, kind) === null);
}

/** Motif du refus, ou null si la transition est permise. */
function motifRefus(from: RecommendationStatus, to: RecommendationStatus, kind: RecommendationKind): string | null {
  if (!TRANSITIONS[from].includes(to)) return from === to ? "le statut ne change pas" : "chemin non prévu par le cycle de vie";
  if (kind !== "CODE" && PULL_REQUEST_STATUSES.includes(to)) return "seules les modifications du site passent par une pull request";
  if (kind === "CODE" && from === "IN_PROGRESS" && to === "DONE") return "une modification du site se termine par une pull request";
  // « Claude n'a rien modifié » ne concerne que les modifications du site.
  if (from === "IN_PROGRESS" && to === "RESOLVED" && kind !== "CODE") return "seule une modification du site peut être résolue sans changement";
  // Une action manuelle restée en cours trop longtemps est remise « à examiner » ; une exécution de code ne revient jamais à PROPOSED.
  if (from === "IN_PROGRESS" && to === "PROPOSED" && kind !== "EXTERNAL_MANUAL") return "seule une action à faire vous-même peut être remise à examiner";
  return null;
}

export function canTransition(from: RecommendationStatus, to: RecommendationStatus, kind: RecommendationKind): boolean {
  return motifRefus(from, to, kind) === null;
}

/** Changements à écrire en base pour une transition acceptée. */
export interface StatusPatch {
  status: RecommendationStatus;
  /** Posé à l'approbation et au rejet. */
  decidedAt?: Date;
}

/**
 * Valide la transition de `reco` vers `vers` et renvoie les champs à écrire. Lève `TransitionRefusee` si elle est interdite.
 * Ne modifie pas `reco`.
 */
export function transition(
  reco: { status: RecommendationStatus; kind: RecommendationKind },
  vers: RecommendationStatus,
  now: Date = new Date(),
): StatusPatch {
  const motif = motifRefus(reco.status, vers, reco.kind);
  if (motif !== null) throw new TransitionRefusee(reco.status, vers, motif);
  const patch: StatusPatch = { status: vers };
  // IN_PROGRESS -> APPROVED = relâchement du verrou : la décision d'origine (decidedAt) est conservée.
  if ((vers === "APPROVED" && reco.status !== "IN_PROGRESS") || vers === "DISMISSED") patch.decidedAt = now;
  return patch;
}

/** Vrai si le statut est final : plus aucune transition ne part de lui. */
export function isFinal(status: RecommendationStatus): boolean {
  return TRANSITIONS[status].length === 0;
}
