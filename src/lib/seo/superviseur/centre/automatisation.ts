import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { isCentreAutoActive } from "./automatisation-config";
import {
  aUneExecutionEnVol,
  cleRegle,
  decisionRelance,
  echecsConsecutifs,
  estDue,
  estEnVol,
  EN_VOL_PEREMPTION_HEURES,
  grouperCandidats,
  indexerRegles,
  limiterCandidats,
  budgetPassage,
  MAX_LANCEMENTS_PAR_TICK,
  MAX_RELANCES_DEFAUT,
  PAUSE_REFUS_MINUTES,
  peutLancerAuto,
  prochaineEcheance,
  regleEffective,
  type Candidat,
  type ExecutionLue,
  type RegleEffective,
  type RegleStockee,
} from "./automatisation-logic";
import { lireEtatCentre } from "./etat";
import { synchroniserExecutions } from "./journal-executions";
import { lancerAction } from "./lanceurs";
import { CENTRE_ACTIONS } from "./registre";
import {
  CENTRE_ACTION_IDS,
  CENTRE_MAX_SITES,
  CENTRE_SITE_GLOBAL,
  isCentreActionId,
  type CentreActionEtat,
  type CentreActionId,
  type CentreLancementEntree,
  type CentreLancementResultat,
  type CentreRegleAuto,
  type CentreRegleEntree,
} from "./types";

/**
 * Automatisation du centre de pilotage (lot B). Règles de gestion (décisions de l'utilisateur, voir `types.ts`) :
 *
 * - H1 : une action GRATUITE et `automatisable` est ACTIVE par défaut pour tous les sites, sans migration. La règle globale est
 *   VIRTUELLE tant qu'aucune ligne `siteId = "*"` n'existe : `listerRegles` la renvoie avec les valeurs par défaut du registre, et
 *   le tick la MATÉRIALISE (ligne réelle, active) à son premier passage pour y conserver son état (dernier lancement, échéance,
 *   échecs). La désactiver (`PUT` avec `active: false`) écrit une ligne ; la supprimer (`DELETE`) revient au défaut actif.
 * - H2 : une action PAYANTE (DATAFORSEO, IA, CLAUDE) ne part toute seule que si la règle est active ET que `maxCostUsd` est fixé
 *   (> 0). Le plafond de la règle est transmis à `lancerAction`, qui refuse tout devis supérieur. Jamais par défaut.
 * - H3 : après un échec, relance automatique (gratuites et payantes, avec le même plafond), `maxRelances` = 2 par défaut, espacées
 *   (30 min, puis 2 h…). Au-delà, plus de relance jusqu'au prochain succès ou à une relance manuelle ; l'échec reste visible
 *   (`echecsConsecutifs`).
 *
 * La règle d'un site gagne sur la règle globale. Les sites archivés sont ignorés ; les règles des sites supprimés sont effacées.
 * L'état par (site, action) (dernier lancement, échecs consécutifs, exécution en vol) se lit dans le journal `SeoCentreExecution` ;
 * les lignes de règle ne portent que l'agrégat d'affichage (`lastRunAt`, `nextRunAt`, `consecutiveFailures`).
 */

/** Dépendances du tick, injectables (tests ; par défaut, le lanceur et l'état réel du centre, et aucune synchronisation du journal). */
export interface CentreAutoDeps {
  lancer: (entree: CentreLancementEntree) => Promise<CentreLancementResultat[]>;
  /** Met à jour les lignes EN_FILE/EN_COURS du journal d'après l'état réel des runs, avant de décider. */
  synchroniser: () => Promise<unknown>;
  /** Interrupteur ; par défaut `isCentreAutoActive` (faux sous Vitest/NODE_ENV=test sans variable, faux si le superviseur est coupé). */
  actif: () => boolean;
  /**
   * État réel des actions des rubriques (`lireEtatCentre`), appelé UNE fois par passage. Sert de repli quand le journal du centre n'a aucune
   * exécution pour un (site, action) : la date de référence de l'échéance est alors la dernière exécution (ou le dernier succès) de la
   * rubrique, et un run déjà en file ou en cours empêche le lancement (pas de doublon avec `auditScheduleTick` ni les lancements manuels).
   */
  etat: (opts?: { siteIds?: string[] }) => Promise<CentreActionEtat[]>;
  /** Plafond de lancements par passage. */
  maxLancements: number;
}

export interface CentreAutoResume {
  /** Lancements planifiés acceptés. */
  lances: number;
  /** Relances acceptées. */
  relances: number;
  /** Erreurs inattendues (exception, résultat en erreur) ; le tick ne lève jamais. */
  erreurs: number;
  /** Lancements refusés par `lancerAction` (devis, plafond, site indisponible). */
  refuses: number;
}

const HEURE_MS = 3_600_000;
const MINUTE_MS = 60_000;
/** Profondeur du journal lue pour compter les échecs consécutifs et décider des relances. */
const JOURNAL_JOURS = 30;
/** Après un lancement accepté, on n'en redemande pas un autre tant que le journal n'a pas pris le relais (mémoire du processus). */
const GARDE_APRES_LANCEMENT_MS = HEURE_MS;

/** Actions que le tick peut planifier. */
const AUTOMATISABLES: CentreActionId[] = CENTRE_ACTION_IDS.filter((id) => CENTRE_ACTIONS[id].automatisable);
/** Actions dont la règle globale par défaut est active (H1). */
const GRATUITES_AUTOMATISABLES: CentreActionId[] = AUTOMATISABLES.filter((id) => CENTRE_ACTIONS[id].cout === "GRATUIT");

// Mémoire du processus du worker (perdue au redémarrage, sans conséquence : le journal reste la référence).
const pauses = new Map<string, number>();
const derniersLancements = new Map<string, number>();

/** Vide la mémoire du tick (tests). */
export function reinitialiserMemoireAuto(): void {
  pauses.clear();
  derniersLancements.clear();
}

const dateIso = (v: string | undefined): Date | null => {
  if (!v) return null;
  const t = new Date(v);
  return Number.isNaN(t.getTime()) ? null : t;
};
const maxDate = (a: Date | null, b: Date | null): Date | null => (a && b ? (a.getTime() >= b.getTime() ? a : b) : (a ?? b));
const memeDate = (a: Date | null, b: Date | null): boolean => (a === null || b === null ? a === b : a.getTime() === b.getTime());

interface LigneRegle extends RegleStockee {
  nextRunAt: Date | null;
  lastRunAt: Date | null;
  consecutiveFailures: number;
}

const versStockee = (r: LigneRegle): RegleStockee => ({
  id: r.id,
  siteId: r.siteId,
  actionId: r.actionId,
  active: r.active,
  intervalHours: r.intervalHours,
  maxCostUsd: r.maxCostUsd,
  autoRetry: r.autoRetry,
  maxRetries: r.maxRetries,
});

const versDto = (r: LigneRegle): CentreRegleAuto => ({
  siteId: r.siteId === CENTRE_SITE_GLOBAL ? null : r.siteId,
  actionId: r.actionId as CentreActionId,
  active: r.active,
  intervalleHeures: r.intervalHours,
  ...(r.maxCostUsd !== null ? { maxCostUsd: r.maxCostUsd } : {}),
  relanceAuto: r.autoRetry,
  maxRelances: r.maxRetries,
  prochaineExecution: r.nextRunAt ? r.nextRunAt.toISOString() : null,
  derniereExecution: r.lastRunAt ? r.lastRunAt.toISOString() : null,
  echecsConsecutifs: r.consecutiveFailures,
});

/** Règle globale par défaut d'une action gratuite automatisable (H1) : valeurs du registre, active. */
function reglePourDefaut(actionId: CentreActionId): CentreRegleAuto {
  return {
    siteId: null,
    actionId,
    active: true,
    intervalleHeures: CENTRE_ACTIONS[actionId].intervalleParDefautHeures,
    relanceAuto: true,
    maxRelances: MAX_RELANCES_DEFAUT,
    prochaineExecution: null,
    derniereExecution: null,
    echecsConsecutifs: 0,
  };
}

/**
 * Toutes les règles : globales (`siteId` nul) puis par site, dans l'ordre du registre. Les règles globales par défaut des actions
 * gratuites automatisables sont renvoyées VIRTUELLES (actives, valeurs du registre) tant qu'aucune ligne n'existe (H1). Les règles
 * de sites supprimés sont ignorées.
 */
export async function listerRegles(): Promise<CentreRegleAuto[]> {
  const [lignes, sites] = await Promise.all([prisma.seoCentreRegle.findMany(), prisma.site.findMany({ select: { id: true } })]);
  const idsSites = new Set(sites.map((s) => s.id));
  const valides = lignes.filter(
    (l) => isCentreActionId(l.actionId) && CENTRE_ACTIONS[l.actionId].automatisable && (l.siteId === CENTRE_SITE_GLOBAL || idsSites.has(l.siteId)),
  );
  const globalesPresentes = new Set(valides.filter((l) => l.siteId === CENTRE_SITE_GLOBAL).map((l) => l.actionId));
  const dtos: CentreRegleAuto[] = valides.map((l) => versDto(l));
  for (const id of GRATUITES_AUTOMATISABLES) if (!globalesPresentes.has(id)) dtos.push(reglePourDefaut(id));
  const rang = (id: string) => CENTRE_ACTION_IDS.indexOf(id as CentreActionId);
  return dtos.sort(
    (a, b) =>
      (a.siteId === null ? 0 : 1) - (b.siteId === null ? 0 : 1) || rang(a.actionId) - rang(b.actionId) || (a.siteId ?? "").localeCompare(b.siteId ?? ""),
  );
}

/**
 * Crée ou met à jour la règle (unique par site et action). `siteId` nul ou `"*"` = règle globale. Refuse : une action non
 * automatisable, un site inconnu, un intervalle ou un plafond invalide, et l'activation d'une action payante sans plafond (H2).
 * `maxCostUsd` absent conserve le plafond existant ; `null` l'efface. Les champs d'état (échéance, échecs) restent gérés par le tick.
 */
export async function enregistrerRegle(entree: CentreRegleEntree): Promise<CentreRegleAuto> {
  if (!isCentreActionId(entree.actionId)) throw new HttpError(400, "Action inconnue.");
  const def = CENTRE_ACTIONS[entree.actionId];
  if (!def.automatisable) throw new HttpError(400, `L'action « ${def.libelle} » ne peut pas être automatisée : elle a déjà sa propre planification.`);
  const brut = typeof entree.siteId === "string" ? entree.siteId.trim() : "";
  const siteId = brut === "" || brut === CENTRE_SITE_GLOBAL ? CENTRE_SITE_GLOBAL : brut;
  if (!Number.isInteger(entree.intervalleHeures) || entree.intervalleHeures < 1 || entree.intervalleHeures > 8760) {
    throw new HttpError(400, "L'intervalle doit être un nombre entier d'heures, entre 1 et 8 760.");
  }
  if (!Number.isInteger(entree.maxRelances) || entree.maxRelances < 0 || entree.maxRelances > 5) {
    throw new HttpError(400, "Le nombre de relances doit être un entier entre 0 et 5.");
  }
  if (entree.maxCostUsd !== undefined && entree.maxCostUsd !== null && (!Number.isFinite(entree.maxCostUsd) || entree.maxCostUsd < 0 || entree.maxCostUsd > 10_000)) {
    throw new HttpError(400, "Le plafond de coût doit être un montant en dollars compris entre 0 et 10 000.");
  }
  if (siteId !== CENTRE_SITE_GLOBAL) {
    const site = await prisma.site.findUnique({ where: { id: siteId }, select: { id: true } });
    if (!site) throw new HttpError(404, "Site introuvable.");
  }
  const existante = await prisma.seoCentreRegle.findUnique({ where: { siteId_actionId: { siteId, actionId: entree.actionId } } });
  const plafond = entree.maxCostUsd !== undefined ? entree.maxCostUsd : (existante?.maxCostUsd ?? null);
  if (def.cout !== "GRATUIT" && entree.active && (plafond === null || plafond <= 0)) {
    throw new HttpError(400, `« ${def.libelle} » est une action payante : fixez un plafond de coût supérieur à 0 $ avant de l'activer.`);
  }
  const donnees = {
    active: entree.active,
    intervalHours: entree.intervalleHeures,
    maxCostUsd: plafond,
    autoRetry: entree.relanceAuto,
    maxRetries: entree.maxRelances,
  };
  const ligne = await prisma.seoCentreRegle.upsert({
    where: { siteId_actionId: { siteId, actionId: entree.actionId } },
    create: { siteId, actionId: entree.actionId, ...donnees },
    update: donnees,
  });
  return versDto(ligne);
}

/** Supprime la règle d'un site (ou la règle globale si `siteId` est nul ou `"*"`) : retour au comportement par défaut. Renvoie vrai si une règle existait. */
export async function supprimerRegle(siteId: string | null, actionId: CentreActionId): Promise<boolean> {
  const cle = siteId === null || siteId === "" || siteId === CENTRE_SITE_GLOBAL ? CENTRE_SITE_GLOBAL : siteId;
  const { count } = await prisma.seoCentreRegle.deleteMany({ where: { siteId: cle, actionId } });
  return count > 0;
}

interface Paire {
  siteId: string;
  actionId: CentreActionId;
  regle: RegleEffective;
  echecs: number;
  dernier: Date | null;
}

/** Durée de pause (ms) d'après le code d'un lancement non accepté. */
const pauseDe = (code: CentreLancementResultat["code"]): number => {
  const minutes = code && code in PAUSE_REFUS_MINUTES ? PAUSE_REFUS_MINUTES[code as keyof typeof PAUSE_REFUS_MINUTES] : PAUSE_REFUS_MINUTES.ERREUR;
  return minutes * MINUTE_MS;
};

/**
 * Passage de l'automatisation (toutes les 5 minutes, `centreAutoTick` du worker) : (a) synchronise le journal, (b) calcule la règle
 * effective de chaque (site actif, action automatisable), (c) lance les actions dues, (d) relance les échecs récents selon H3,
 * (e) met à jour l'agrégat d'affichage des règles. Jamais deux fois la même (site, action) si une exécution est en file ou en cours ;
 * au plus `maxLancements` (20) lancements par passage, et jamais plus de `MAX_EN_VOL` (10) exécutions en vol à la fois (le budget du
 * passage est réduit du nombre d'exécutions déjà en file ou en cours). Les lancements sont regroupés par (action, déclencheur, plafond).
 * Pour une paire sans aucune exécution au journal (déploiement, runs lancés depuis les rubriques), `etat` donne la référence de
 * l'échéance et signale un run déjà en cours ; si `etat` échoue, ces paires attendent le passage suivant. Ne lève jamais : les erreurs sont comptées.
 */
export async function runCentreAutoTick(now: Date = new Date(), deps: Partial<CentreAutoDeps> = {}): Promise<CentreAutoResume> {
  const d: CentreAutoDeps = {
    lancer: lancerAction,
    synchroniser: () => synchroniserExecutions(),
    etat: lireEtatCentre,
    actif: () => isCentreAutoActive(),
    maxLancements: MAX_LANCEMENTS_PAR_TICK,
    ...deps,
  };
  const resume: CentreAutoResume = { lances: 0, relances: 0, erreurs: 0, refuses: 0 };
  try {
    if (!d.actif()) return resume;
    try {
      await d.synchroniser();
    } catch {
      resume.erreurs += 1;
    }
    await passer(now, d, resume);
  } catch {
    resume.erreurs += 1;
  }
  return resume;
}

async function passer(now: Date, d: CentreAutoDeps, resume: CentreAutoResume): Promise<void> {
  const nowMs = now.getTime();
  for (const [k, jusqua] of pauses) if (jusqua <= nowMs) pauses.delete(k);
  for (const [k, quand] of derniersLancements) if (nowMs - quand > 7 * 24 * HEURE_MS) derniersLancements.delete(k);

  // Sites : actifs (non archivés) ; les règles de sites supprimés sont effacées.
  const sites = await prisma.site.findMany({ select: { id: true, archivedAt: true } });
  const tous = new Set(sites.map((s) => s.id));
  const actifs = sites.filter((s) => s.archivedAt === null).map((s) => s.id);
  try {
    const toutes = await prisma.seoCentreRegle.findMany({ select: { id: true, siteId: true } });
    const orphelines = toutes.filter((r) => r.siteId !== CENTRE_SITE_GLOBAL && !tous.has(r.siteId));
    if (orphelines.length > 0) await prisma.seoCentreRegle.deleteMany({ where: { id: { in: orphelines.map((r) => r.id) } } });
  } catch {
    resume.erreurs += 1;
  }
  // H1 : matérialise la règle globale active par défaut des actions gratuites automatisables (sans écraser une règle existante).
  for (const id of GRATUITES_AUTOMATISABLES) {
    try {
      await prisma.seoCentreRegle.upsert({
        where: { siteId_actionId: { siteId: CENTRE_SITE_GLOBAL, actionId: id } },
        create: {
          siteId: CENTRE_SITE_GLOBAL,
          actionId: id,
          active: true,
          intervalHours: CENTRE_ACTIONS[id].intervalleParDefautHeures,
          autoRetry: true,
          maxRetries: MAX_RELANCES_DEFAUT,
        },
        update: {},
      });
    } catch {
      resume.erreurs += 1;
    }
  }

  const lignesRegles = await prisma.seoCentreRegle.findMany();
  const regles = lignesRegles.filter((r) => isCentreActionId(r.actionId) && CENTRE_ACTIONS[r.actionId].automatisable);
  const index = indexerRegles(regles.map(versStockee));

  // Journal : dernier lancement par (site, action) et historique récent (échecs, exécutions en vol).
  const filtre = { siteId: { in: actifs }, actionId: { in: AUTOMATISABLES } };
  const [maxima, recentes] =
    actifs.length === 0
      ? [[], []]
      : await Promise.all([
          prisma.seoCentreExecution.groupBy({ by: ["siteId", "actionId"], where: filtre, _max: { startedAt: true } }),
          prisma.seoCentreExecution.findMany({
            where: { ...filtre, startedAt: { gte: new Date(nowMs - JOURNAL_JOURS * 24 * HEURE_MS) } },
            orderBy: { startedAt: "desc" },
            select: { siteId: true, actionId: true, status: true, trigger: true, startedAt: true, finishedAt: true, message: true },
          }),
        ]);
  const dernierJournal = new Map(maxima.map((m) => [cleRegle(m.siteId, m.actionId), m._max.startedAt]));
  const historique = new Map<string, ExecutionLue[]>();
  for (const e of recentes) {
    const cle = cleRegle(e.siteId, e.actionId);
    const liste = historique.get(cle) ?? [];
    liste.push({ status: e.status, trigger: e.trigger, startedAt: e.startedAt, finishedAt: e.finishedAt, message: e.message });
    historique.set(cle, liste);
  }

  // État réel des rubriques : un seul appel par passage (repli des paires sans exécution dans le journal).
  const etatsReels = new Map<string, CentreActionEtat>();
  let etatDisponible = true;
  if (actifs.length > 0) {
    try {
      for (const e of await d.etat({ siteIds: actifs })) etatsReels.set(cleRegle(e.siteId, e.actionId), e);
    } catch {
      etatDisponible = false; // les paires sans journal attendent le passage suivant (on ne sait pas si un run est en cours)
      resume.erreurs += 1;
    }
  }

  // Calcul par paire (site actif, action automatisable) : règle effective, candidats au lancement.
  const paires = new Map<string, Paire>();
  const candidats: Candidat[] = [];
  let enVol = 0; // exécutions en file ou en cours (récentes), toutes paires confondues
  const limiteEnVol = nowMs - EN_VOL_PEREMPTION_HEURES * HEURE_MS;
  for (const siteId of actifs) {
    for (const actionId of AUTOMATISABLES) {
      const cle = cleRegle(siteId, actionId);
      const lignes = historique.get(cle) ?? [];
      const regle = regleEffective(siteId, actionId, index);
      const memLancement = derniersLancements.get(cle);
      const sansJournal = !dernierJournal.has(cle);
      const reel = sansJournal ? etatsReels.get(cle) : undefined;
      const referenceReelle = reel ? maxDate(dateIso(reel.derniereExecution), dateIso(reel.dernierSucces)) : null;
      const dernier = maxDate(maxDate(dernierJournal.get(cle) ?? null, referenceReelle), memLancement !== undefined ? new Date(memLancement) : null);
      paires.set(cle, { siteId, actionId, regle, echecs: echecsConsecutifs(lignes), dernier });
      enVol += lignes.filter((l) => estEnVol(l) && l.startedAt.getTime() > limiteEnVol).length;

      if (sansJournal && !etatDisponible) continue; // état réel inconnu : pas de lancement à l'aveugle

      if (!peutLancerAuto(actionId, regle)) continue; // inactive, ou payante sans plafond (H2)
      if ((pauses.get(cle) ?? 0) > nowMs) continue;
      if (aUneExecutionEnVol(lignes, now)) continue; // jamais deux fois la même (site, action)
      if (reel && (reel.statut === "EN_FILE" || reel.statut === "EN_COURS")) continue; // run de la rubrique déjà en cours (aucune trace dans le journal)
      const dernierLigne = lignes[0]?.startedAt.getTime() ?? 0;
      if (memLancement !== undefined && memLancement > dernierLigne && nowMs - memLancement < GARDE_APRES_LANCEMENT_MS) continue; // lancé, pas encore au journal

      const decision = decisionRelance(lignes, regle, now);
      if (decision.etat === "A_RELANCER") {
        candidats.push({ siteId, actionId, type: "RELANCE", maxCostUsd: regle.maxCostUsd, priorite: decision.relancerA.getTime() });
      } else if (decision.etat === "AUCUNE" && estDue(dernier, regle.intervalleHeures, now)) {
        candidats.push({ siteId, actionId, type: "AUTO", maxCostUsd: regle.maxCostUsd, priorite: dernier ? dernier.getTime() : 0 });
      }
      // ATTENTE : une relance est prévue plus tard, le lancement planifié patiente.
    }
  }

  // Lancements : plafonnés, regroupés par (action, type, plafond).
  const retenus = limiterCandidats(candidats, budgetPassage(d.maxLancements, enVol));
  for (const groupe of grouperCandidats(retenus)) {
    for (let i = 0; i < groupe.siteIds.length; i += CENTRE_MAX_SITES) {
      const siteIds = groupe.siteIds.slice(i, i + CENTRE_MAX_SITES);
      let resultats: CentreLancementResultat[] = [];
      try {
        resultats = await d.lancer({
          actionId: groupe.actionId,
          siteIds,
          ...(groupe.maxCostUsd !== null ? { maxCostUsd: groupe.maxCostUsd } : {}),
          declencheur: groupe.type === "RELANCE" ? "RELANCE" : "AUTO",
        });
      } catch {
        resultats = [];
      }
      const parSite = new Map(resultats.map((r) => [r.siteId, r]));
      for (const siteId of siteIds) {
        const cle = cleRegle(siteId, groupe.actionId);
        const r = parSite.get(siteId);
        if (r?.ok) {
          derniersLancements.set(cle, nowMs);
          const p = paires.get(cle);
          if (p) p.dernier = now;
          if (groupe.type === "RELANCE") resume.relances += 1;
          else resume.lances += 1;
        } else if (r?.code && r.code !== "ERREUR") {
          pauses.set(cle, nowMs + pauseDe(r.code));
          if (r.code !== "DEJA_EN_COURS") resume.refuses += 1;
        } else {
          pauses.set(cle, nowMs + pauseDe("ERREUR"));
          resume.erreurs += 1;
        }
      }
    }
  }

  // Agrégat d'affichage porté par les lignes de règle : dernier lancement, prochaine échéance, échecs consécutifs.
  for (const ligne of regles) {
    try {
      const actionId = ligne.actionId as CentreActionId;
      const globale = ligne.siteId === CENTRE_SITE_GLOBAL;
      const gouvernees = [...paires.values()].filter(
        (p) => p.actionId === actionId && (globale ? p.regle.origine === "GLOBALE" || p.regle.origine === "DEFAUT" : p.siteId === ligne.siteId),
      );
      let dernier: Date | null = ligne.lastRunAt;
      let prochain: Date | null = null;
      let echecs = 0;
      for (const p of gouvernees) {
        dernier = maxDate(dernier, p.dernier);
        echecs = Math.max(echecs, p.echecs);
        if (ligne.active && peutLancerAuto(actionId, p.regle)) {
          const e = prochaineEcheance(p.dernier, p.regle.intervalleHeures) ?? now;
          if (prochain === null || e.getTime() < prochain.getTime()) prochain = e;
        }
      }
      if (gouvernees.length === 0) echecs = ligne.consecutiveFailures;
      if (!memeDate(dernier, ligne.lastRunAt) || !memeDate(prochain, ligne.nextRunAt) || echecs !== ligne.consecutiveFailures) {
        await prisma.seoCentreRegle.updateMany({ where: { id: ligne.id }, data: { lastRunAt: dernier, nextRunAt: prochain, consecutiveFailures: echecs } });
      }
    } catch {
      resume.erreurs += 1;
    }
  }
}
