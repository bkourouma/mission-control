import { CENTRE_ACTIONS } from "./registre";
import type { CentreActionId } from "./types";
import { CENTRE_SITE_GLOBAL, echecNonRelancable } from "./types";

/**
 * Logique PURE de l'automatisation du centre (sans base ni horloge cachée) : règle effective, échéancier, relances, plafond.
 * Les règles de gestion viennent des décisions de l'utilisateur (voir l'en-tête de `types.ts`) :
 * - H1 : une action GRATUITE et `automatisable` est active par défaut pour tous les sites (règle virtuelle `DEFAUT`) ;
 * - H2 : une action PAYANTE ne part toute seule que si une règle est active ET `maxCostUsd` est fixé (> 0) ;
 * - H3 : relance automatique après échec (gratuites et payantes, ces dernières avec le même plafond), `maxRelances` = 2 par défaut,
 *   espacées par un retrait progressif ; au-delà, plus de relance jusqu'au prochain succès ou à une relance manuelle.
 */

export const MAX_RELANCES_DEFAUT = 2;
/** Nombre maximal de lancements (échéances + relances) par passage du tick, pour ne pas saturer la machine. */
export const MAX_LANCEMENTS_PAR_TICK = 20;
/** Nombre maximal d'exécutions du centre en file ou en cours en même temps (bornes de concurrence de la machine). */
export const MAX_EN_VOL = 10;
/** Délais avant la relance n° 1, 2, 3… (minutes) : 30 min, 2 h, 6 h, puis 12 h. */
export const RELANCE_DELAIS_MINUTES = [30, 120, 360, 720] as const;
/** Une exécution en file ou en cours depuis plus longtemps est considérée comme perdue et ne bloque plus un nouveau lancement. */
export const EN_VOL_PEREMPTION_HEURES = 24;
/** Un échec plus ancien que cela n'est plus relancé automatiquement (la prochaine échéance reprend la main). */
export const RELANCE_FENETRE_HEURES = 48;
/** Pause avant de redemander un lancement refusé ou en erreur (mémoire du processus, perdue au redémarrage). */
export const PAUSE_REFUS_MINUTES = { DEJA_EN_COURS: 15, ERREUR: 30, INDISPONIBLE: 360, PLAFOND: 360, DEVIS_REQUIS: 360 } as const;

const HEURE_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** Règle telle que stockée dans `SeoCentreRegle`. */
export interface RegleStockee {
  id?: string;
  siteId: string;
  actionId: string;
  active: boolean;
  intervalHours: number;
  maxCostUsd: number | null;
  autoRetry: boolean;
  maxRetries: number;
}

export type OrigineRegle = "SITE" | "GLOBALE" | "DEFAUT" | "AUCUNE";

/** Règle qui s'applique réellement à un (site, action). `AUCUNE` = rien d'automatique. */
export interface RegleEffective {
  origine: OrigineRegle;
  active: boolean;
  intervalleHeures: number;
  maxCostUsd: number | null;
  relanceAuto: boolean;
  maxRelances: number;
}

export const cleRegle = (siteId: string, actionId: string): string => `${siteId}|${actionId}`;

export function indexerRegles(regles: readonly RegleStockee[]): Map<string, RegleStockee> {
  return new Map(regles.map((r) => [cleRegle(r.siteId, r.actionId), r]));
}

const depuisStockee = (r: RegleStockee, origine: OrigineRegle): RegleEffective => ({
  origine,
  active: r.active,
  intervalleHeures: r.intervalHours,
  maxCostUsd: r.maxCostUsd,
  relanceAuto: r.autoRetry,
  maxRelances: r.maxRetries,
});

/**
 * Règle effective d'un (site, action) : la règle du site gagne (même désactivée) sur la règle globale `"*"` ; sans aucune règle,
 * une action gratuite automatisable est ACTIVE par défaut (H1), toute autre est inactive (H2).
 */
export function regleEffective(siteId: string, actionId: CentreActionId, index: ReadonlyMap<string, RegleStockee>): RegleEffective {
  const def = CENTRE_ACTIONS[actionId];
  const duSite = index.get(cleRegle(siteId, actionId));
  if (duSite) return depuisStockee(duSite, "SITE");
  const globale = index.get(cleRegle(CENTRE_SITE_GLOBAL, actionId));
  if (globale) return depuisStockee(globale, "GLOBALE");
  if (def.automatisable && def.cout === "GRATUIT") {
    return {
      origine: "DEFAUT",
      active: true,
      intervalleHeures: def.intervalleParDefautHeures,
      maxCostUsd: null,
      relanceAuto: true,
      maxRelances: MAX_RELANCES_DEFAUT,
    };
  }
  return { origine: "AUCUNE", active: false, intervalleHeures: def.intervalleParDefautHeures, maxCostUsd: null, relanceAuto: true, maxRelances: MAX_RELANCES_DEFAUT };
}

/**
 * Vrai si l'action peut partir TOUTE SEULE avec cette règle (garde de dernier recours, appliquée juste avant chaque lancement) :
 * action automatisable, règle active, et pour une action payante un plafond strictement positif (H2).
 */
export function peutLancerAuto(actionId: CentreActionId, regle: RegleEffective): boolean {
  const def = CENTRE_ACTIONS[actionId];
  if (!def.automatisable || !regle.active) return false;
  if (def.cout === "GRATUIT") return true;
  return regle.maxCostUsd !== null && Number.isFinite(regle.maxCostUsd) && regle.maxCostUsd > 0;
}

/** Une exécution du journal, réduite à ce dont la logique a besoin. */
export interface ExecutionLue {
  status: string;
  trigger: string;
  startedAt: Date;
  finishedAt: Date | null;
  /** Message de fin ; un échec marqué « non relançable » n'est jamais relancé automatiquement. */
  message?: string | null;
}

export const estEnVol = (e: Pick<ExecutionLue, "status">): boolean => e.status === "EN_FILE" || e.status === "EN_COURS";

/** Vrai si une exécution en file ou en cours, assez récente, bloque un nouveau lancement. `lignes` : de la plus récente à la plus ancienne. */
export function aUneExecutionEnVol(lignes: readonly ExecutionLue[], now: Date): boolean {
  const limite = now.getTime() - EN_VOL_PEREMPTION_HEURES * HEURE_MS;
  return lignes.some((l) => estEnVol(l) && l.startedAt.getTime() > limite);
}

/** Échecs consécutifs les plus récents (les exécutions en vol sont ignorées ; un succès remet à zéro). `lignes` : plus récente d'abord. */
export function echecsConsecutifs(lignes: readonly ExecutionLue[]): number {
  let n = 0;
  for (const l of lignes) {
    if (estEnVol(l)) continue;
    if (l.status === "ECHEC") n += 1;
    else break;
  }
  return n;
}

/** Délai (ms) avant la relance qui suit `echecs` échecs consécutifs : 30 min après le 1er, 2 h après le 2e, puis 6 h, 12 h. */
export function delaiRelanceMs(echecs: number): number {
  const i = Math.min(Math.max(echecs, 1), RELANCE_DELAIS_MINUTES.length) - 1;
  return RELANCE_DELAIS_MINUTES[i]! * MINUTE_MS;
}

export type DecisionRelance =
  | { etat: "AUCUNE"; raison: "pas-d-echec" | "en-vol" | "desactivee" | "epuisee" | "trop-ancienne" | "non-relancable" }
  | { etat: "ATTENTE"; relancerA: Date }
  | { etat: "A_RELANCER"; relancerA: Date };

/**
 * Décision de relance d'un (site, action) (H3). Le dernier résultat doit être un échec récent ; la relance n'est possible que
 * tant que le nombre d'échecs consécutifs ne dépasse pas `maxRelances` (avec 2 : 1 lancement + 2 relances = 3 essais au plus ;
 * un 3e échec arrête les relances jusqu'au prochain succès, une relance manuelle réussie comprise). `ATTENTE` = relance prévue mais
 * pas encore due : elle bloque aussi le lancement planifié pendant ce temps.
 */
export function decisionRelance(lignes: readonly ExecutionLue[], regle: RegleEffective, now: Date): DecisionRelance {
  const derniere = lignes[0];
  if (!derniere || derniere.status === "OK") return { etat: "AUCUNE", raison: "pas-d-echec" };
  if (estEnVol(derniere)) return { etat: "AUCUNE", raison: "en-vol" };
  if (echecNonRelancable(derniere.message)) return { etat: "AUCUNE", raison: "non-relancable" };
  if (!regle.active || !regle.relanceAuto) return { etat: "AUCUNE", raison: "desactivee" };
  const echecs = echecsConsecutifs(lignes);
  if (echecs > regle.maxRelances) return { etat: "AUCUNE", raison: "epuisee" };
  const reference = (derniere.finishedAt ?? derniere.startedAt).getTime();
  if (now.getTime() - reference > RELANCE_FENETRE_HEURES * HEURE_MS) return { etat: "AUCUNE", raison: "trop-ancienne" };
  const relancerA = new Date(reference + delaiRelanceMs(echecs));
  return now.getTime() >= relancerA.getTime() ? { etat: "A_RELANCER", relancerA } : { etat: "ATTENTE", relancerA };
}

/** Prochaine échéance planifiée : dernier lancement + intervalle ; `null` = jamais lancée (due tout de suite). */
export function prochaineEcheance(dernierLancement: Date | null, intervalleHeures: number): Date | null {
  return dernierLancement ? new Date(dernierLancement.getTime() + intervalleHeures * HEURE_MS) : null;
}

/** Vrai si l'échéance est atteinte (jamais lancée, ou dernier lancement + intervalle passé). */
export function estDue(dernierLancement: Date | null, intervalleHeures: number, now: Date): boolean {
  const e = prochaineEcheance(dernierLancement, intervalleHeures);
  return e === null || now.getTime() >= e.getTime();
}

export type TypeCandidat = "RELANCE" | "AUTO";

export interface Candidat {
  siteId: string;
  actionId: CentreActionId;
  type: TypeCandidat;
  maxCostUsd: number | null;
  /** Instant de référence pour l'ordre : date prévue de la relance ou dernier lancement (0 = jamais lancée). */
  priorite: number;
}

/**
 * Applique le plafond par passage : les relances d'abord (les plus anciennes en premier), puis les échéances (les actions jamais
 * lancées et les plus en retard d'abord). Renvoie les retenus ; le reste attend le passage suivant (5 minutes plus tard).
 */
export function limiterCandidats(candidats: readonly Candidat[], max: number): Candidat[] {
  const rang = (c: Candidat) => (c.type === "RELANCE" ? 0 : 1);
  return [...candidats]
    .sort((a, b) => rang(a) - rang(b) || a.priorite - b.priorite || a.siteId.localeCompare(b.siteId) || a.actionId.localeCompare(b.actionId))
    .slice(0, Math.max(0, max));
}

export interface GroupeLancement {
  actionId: CentreActionId;
  type: TypeCandidat;
  maxCostUsd: number | null;
  siteIds: string[];
}

/** Regroupe les candidats par (action, type, plafond) : un appel de lancement par groupe (200 sites au plus, découpés par l'appelant). */
export function grouperCandidats(candidats: readonly Candidat[]): GroupeLancement[] {
  const groupes = new Map<string, GroupeLancement>();
  for (const c of candidats) {
    const cle = `${c.actionId}|${c.type}|${c.maxCostUsd ?? ""}`;
    const g = groupes.get(cle) ?? { actionId: c.actionId, type: c.type, maxCostUsd: c.maxCostUsd, siteIds: [] };
    g.siteIds.push(c.siteId);
    groupes.set(cle, g);
  }
  return [...groupes.values()];
}

/** Budget de lancements d'un passage : `maxLancements` réduit du nombre d'exécutions déjà en vol, pour ne pas dépasser `MAX_EN_VOL`. */
export function budgetPassage(maxLancements: number, enVol: number): number {
  return Math.max(0, Math.min(maxLancements, MAX_EN_VOL - enVol));
}
