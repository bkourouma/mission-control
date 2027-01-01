/**
 * Logique pure de l'écran « Journal » du centre de pilotage (aucun React, aucun réseau).
 * Les dates sont affichées à l'heure d'Abidjan (UTC+0, sans changement d'heure) pour un rendu identique serveur/navigateur.
 */
import { CENTRE_ACTIONS } from "@/lib/seo/superviseur/centre/registre";
import type { LancerBody } from "@/lib/seo/superviseur/centre/schemas";
import {
  CENTRE_ACTION_IDS,
  isCentreActionId,
  type CentreActionId,
  type CentreDeclencheur,
  type CentreExecutionDto,
  type CentreLancementResultat,
  type CentreStatutExecution,
} from "@/lib/seo/superviseur/centre/types";
import { echecNonRelancable } from "@/lib/seo/superviseur/centre/types";
import { messageLisible, texteSansReglage } from "../messages-lisibles";

export const LIMITE_INITIALE = 50;
export const LIMITE_MAX = 200;
export const PAS_PAGINATION = 50;
export const POLL_MS = 15_000;

export const LIBELLES_DECLENCHEUR: Record<CentreDeclencheur, string> = {
  MANUEL: "Manuel",
  AUTO: "Automatique",
  RELANCE: "Relance",
};

export function libelleDeclencheur(trigger: string): string {
  return (LIBELLES_DECLENCHEUR as Record<string, string>)[trigger] ?? trigger;
}

export const LIBELLES_STATUT_EXECUTION: Record<CentreStatutExecution, string> = {
  EN_FILE: "En file",
  EN_COURS: "En cours",
  OK: "Réussie",
  ECHEC: "Échec",
};

export function libelleStatutExecution(status: string): string {
  return (LIBELLES_STATUT_EXECUTION as Record<string, string>)[status] ?? status;
}

export type TonStatut = "neutre" | "info" | "succes" | "erreur";

export function tonStatut(status: string): TonStatut {
  switch (status) {
    case "OK":
      return "succes";
    case "ECHEC":
      return "erreur";
    case "EN_COURS":
      return "info";
    default:
      return "neutre";
  }
}

/** Libellé du registre, sinon l'identifiant brut (action supprimée ou inconnue). */
export function libelleActionJournal(actionId: string): string {
  return isCentreActionId(actionId) ? CENTRE_ACTIONS[actionId].libelle : actionId;
}

/** Vrai si l'action est connue ET non gratuite (DataForSEO, IA, Claude). Une action inconnue n'est pas « payante ». */
export function estActionPayante(actionId: string): boolean {
  return isCentreActionId(actionId) && CENTRE_ACTIONS[actionId].cout !== "GRATUIT";
}

const USD = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });

/**
 * Coût d'une exécution. `null` : « Gratuit » si l'action connue est gratuite, sinon « — » (coût non relevé).
 * Un coût de 0 s'affiche « Gratuit » pour une action gratuite et « 0,00 $US » sinon.
 */
export function formatCoutUsd(costUsd: number | null | undefined, actionId?: string): string {
  if (costUsd === null || costUsd === undefined || !Number.isFinite(costUsd)) {
    return actionId && isCentreActionId(actionId) && CENTRE_ACTIONS[actionId].cout === "GRATUIT" ? "Gratuit" : "—";
  }
  if (costUsd === 0 && actionId && isCentreActionId(actionId) && CENTRE_ACTIONS[actionId].cout === "GRATUIT") return "Gratuit";
  return USD.format(costUsd);
}

/** « 1re », « 2e », « 3e »... */
export function libelleTentative(n: number): string {
  if (!Number.isFinite(n) || n < 1) return "—";
  const v = Math.floor(n);
  return v === 1 ? "1re" : `${v}e`;
}

const DATE_FMT = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Africa/Abidjan",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDateExecution(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "—" : DATE_FMT.format(new Date(t));
}

const HEURE_FMT = new Intl.DateTimeFormat("fr-FR", { timeZone: "Africa/Abidjan", hour: "2-digit", minute: "2-digit", second: "2-digit" });

/** « HH:MM:SS » pour la mention « Mis à jour à ». */
export function formatHeure(ms: number): string {
  return Number.isFinite(ms) && ms > 0 ? HEURE_FMT.format(new Date(ms)) : "—";
}

/** Durée lisible (« 45 s », « 3 min 05 s », « 2 h 10 min ») ; chaîne vide sans fin ou si les dates sont invalides. */
export function formatDuree(startedAt: string, finishedAt: string | null | undefined): string {
  if (!finishedAt) return "";
  const a = Date.parse(startedAt);
  const b = Date.parse(finishedAt);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return "";
  const s = Math.round((b - a) / 1000);
  if (s < 1) return "< 1 s";
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) {
    const r = s % 60;
    return r === 0 ? `${m} min` : `${m} min ${String(r).padStart(2, "0")} s`;
  }
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm === 0 ? `${h} h` : `${h} h ${String(rm).padStart(2, "0")} min`;
}

/** Tronque à `max` caractères (ellipse comprise) en coupant de préférence sur un espace. */
export function tronquerMessage(msg: string | null | undefined, max: number): { texte: string; tronque: boolean } {
  const brut = (msg ?? "").replace(/\s+/g, " ").trim();
  if (brut.length <= max) return { texte: brut, tronque: false };
  const coupe = brut.slice(0, Math.max(1, max - 1));
  const espace = coupe.lastIndexOf(" ");
  const base = espace > max * 0.6 ? coupe.slice(0, espace) : coupe;
  return { texte: `${base.trimEnd()}…`, tronque: true };
}

// ---------- Filtres ----------

export interface FiltresJournal {
  /** Identifiant de site, ou "" pour tous. Le site est aussi envoyé au serveur. */
  siteId: string;
  actionId: string;
  statut: string;
  declencheur: string;
}

export const FILTRES_VIDES: FiltresJournal = { siteId: "", actionId: "", statut: "", declencheur: "" };

export function filtresActifs(f: FiltresJournal): boolean {
  return Boolean(f.siteId || f.actionId || f.statut || f.declencheur);
}

export function filtrerExecutions(executions: readonly CentreExecutionDto[], f: FiltresJournal): CentreExecutionDto[] {
  return executions.filter(
    (e) =>
      (!f.siteId || e.siteId === f.siteId) &&
      (!f.actionId || e.actionId === f.actionId) &&
      (!f.statut || e.status === f.statut) &&
      (!f.declencheur || e.trigger === f.declencheur),
  );
}

/** Actions (ordre du registre, puis inconnues) et sites présents dans les lignes chargées. */
export function optionsFiltres(executions: readonly CentreExecutionDto[]): { actions: string[]; sites: string[] } {
  const actions = new Set<string>();
  const sites = new Set<string>();
  for (const e of executions) {
    actions.add(e.actionId);
    sites.add(e.siteId);
  }
  const connues = CENTRE_ACTION_IDS.filter((id) => actions.has(id)) as string[];
  const inconnues = [...actions].filter((a) => !isCentreActionId(a)).sort();
  return { actions: [...connues, ...inconnues], sites: [...sites].sort() };
}

// ---------- Relance ----------

/** Dernier coût non nul connu (le plus récent par `startedAt`) pour cette action et ce site, ou null. */
export function derniereCoutConnu(executions: readonly CentreExecutionDto[], actionId: string, siteId: string): number | null {
  let meilleur: CentreExecutionDto | null = null;
  let t = -Infinity;
  for (const e of executions) {
    if (e.actionId !== actionId || e.siteId !== siteId || e.costUsd === null || e.costUsd === undefined || e.costUsd === 0) continue;
    const d = Date.parse(e.startedAt);
    const dv = Number.isNaN(d) ? -Infinity : d;
    if (meilleur === null || dv > t) {
      meilleur = e;
      t = dv;
    }
  }
  return meilleur ? meilleur.costUsd : null;
}

/** Une relance n'est proposée que pour une exécution en échec dont l'action est connue, et jamais si le message la déconseille. */
export function peutRelancer(exec: Pick<CentreExecutionDto, "status" | "actionId" | "message">): boolean {
  return exec.status === "ECHEC" && isCentreActionId(exec.actionId) && !echecNonRelancable(exec.message);
}

export type PlafondValide = { ok: true; valeur: number } | { ok: false; erreur: string };

/** Plafond saisi (virgule ou point acceptés) : nombre strictement positif, 10 000 $ au plus. */
export function validerPlafondRelance(texte: string): PlafondValide {
  const brut = texte.replace(/\s/g, "").replace(",", ".").replace(/\$/g, "");
  if (brut === "") return { ok: false, erreur: "Indiquez un plafond en dollars." };
  if (!/^\d+(\.\d+)?$/.test(brut)) return { ok: false, erreur: "Le plafond doit être un nombre." };
  const n = Number(brut);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, erreur: "Le plafond doit être supérieur à 0." };
  if (n > 10_000) return { ok: false, erreur: "Plafond trop élevé (10 000 $ au plus)." };
  return { ok: true, valeur: n };
}

/** Pré-remplissage du champ plafond (vide si aucun coût connu). */
export function plafondParDefaut(cout: number | null): string {
  return cout === null ? "" : String(Math.round(cout * 10_000) / 10_000).replace(".", ",");
}

/** Erreur locale (pas d'appel serveur) : son message est écrit pour l'utilisateur et doit être affiché tel quel. */
export class ActionInconnueError extends Error {
  constructor(message = "Action inconnue : relance impossible.") {
    super(message);
    this.name = "ActionInconnueError";
  }
}

/** Corps de `POST .../lancer` pour relancer une exécution. Le plafond n'est transmis que pour une action payante. */
export function corpsRelance(exec: Pick<CentreExecutionDto, "actionId" | "siteId">, plafond?: number): LancerBody {
  if (!isCentreActionId(exec.actionId)) throw new ActionInconnueError();
  const base: LancerBody = { actionId: exec.actionId as CentreActionId, siteIds: [exec.siteId], declencheur: "RELANCE" };
  return estActionPayante(exec.actionId) && plafond !== undefined ? { ...base, maxCostUsd: plafond } : base;
}

export interface MessageRelance {
  ton: "succes" | "erreur";
  titre: string;
  detail?: string;
  /** Vrai : renvoyer vers l'onglet Pilotage (`/seo/superviseur`). */
  versPilotage?: boolean;
}

const USD_COURT = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });

export function messageResultatRelance(r: CentreLancementResultat | undefined, siteNom: string): MessageRelance {
  if (!r) return { ton: "erreur", titre: "Réponse inattendue du serveur", detail: "Aucun résultat reçu. Vérifiez le journal puis réessayez." };
  const action = libelleActionJournal(r.actionId);
  if (r.ok) return { ton: "succes", titre: `Relance lancée pour « ${action} » sur ${siteNom}`, detail: r.message && texteSansReglage(r.message) };
  const detail = r.message && messageLisible(r.message);
  switch (r.code) {
    case "DEVIS_REQUIS":
      return {
        ton: "erreur",
        titre: "Un devis est nécessaire avant de relancer",
        detail: detail ?? "Cette action payante doit d'abord être chiffrée depuis l'onglet Pilotage.",
        versPilotage: true,
      };
    case "PLAFOND": {
      const cout = r.devis?.coutUsd;
      return {
        ton: "erreur",
        titre: cout != null ? `Le coût estimé (${USD_COURT.format(cout)}) dépasse votre plafond` : "Le coût estimé dépasse votre plafond",
        detail: detail ?? "Relevez le plafond puis relancez.",
      };
    }
    case "DEJA_EN_COURS":
      return { ton: "erreur", titre: "Cette action est déjà en cours sur ce site", detail };
    case "INDISPONIBLE":
      return { ton: "erreur", titre: "Action indisponible pour ce site", detail };
    default:
      return { ton: "erreur", titre: "La relance a échoué", detail };
  }
}

// ---------- Pagination ----------

/** Prochaine limite (50 → 100 → 150 → 200) ; null si tout est chargé (moins de lignes que demandé) ou si le maximum est atteint. */
export function prochainePage(limit: number, recus: number): number | null {
  if (recus < limit) return null;
  if (limit >= LIMITE_MAX) return null;
  return Math.min(LIMITE_MAX, limit + PAS_PAGINATION);
}

/** Vrai si le plafond de 200 est atteint avec des lignes pleines (d'autres, plus anciennes, existent peut-être). */
export function limiteMaxAtteinte(limit: number, recus: number): boolean {
  return limit >= LIMITE_MAX && recus >= limit;
}
