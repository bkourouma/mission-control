import { prisma } from "@/lib/db";
import { cleRun, lireRunsDetaille, type RunEtat, type RunRef } from "./suivi-runs";
import { isCentreActionId, type CentreActionId, type CentreDeclencheur, type CentreExecutionDto, type CentreStatutExecution } from "./types";

/**
 * Journal des exécutions du centre de pilotage (`SeoCentreExecution`). Une ligne par lancement (manuel, automatique ou relance).
 * Le lot B s'appuie dessus pour les relances (`attempt`, `status`) ; l'état du centre (`etat.ts`) le lit aussi.
 *
 * Vie d'une ligne : `EN_FILE` / `EN_COURS` à la création pour un travail de fond, puis `OK` ou `ECHEC` (`cloreExecution`, ou
 * `synchroniserExecutions` d'après l'état réel du run de la rubrique). Aucun secret ni identifiant technique dans `message`.
 */

export const MESSAGE_EXECUTION_MAX = 300;
/** Une ligne EN_FILE / EN_COURS sans run suivable est abandonnée au bout de ce délai. */
export const PEREMPTION_EXECUTION_MS = 3 * 3_600_000;
/** Délai de grâce avant de conclure qu'un run référencé est « introuvable ». */
export const GRACE_INTROUVABLE_MS = 10 * 60_000;
const MESSAGE_ABANDON = "Exécution interrompue : plus aucun signe de vie du travail de fond.";
const MESSAGE_INTROUVABLE = "Le suivi de cette exécution est introuvable dans la rubrique (il a peut-être été supprimé).";

export interface EnregistrerExecutionEntree {
  siteId: string;
  actionId: CentreActionId;
  trigger: CentreDeclencheur;
  /** `EN_COURS` par défaut. */
  status?: Extract<CentreStatutExecution, "EN_FILE" | "EN_COURS">;
  refId?: string | null;
  message?: string | null;
  /** 1 par défaut ; une relance reprend `attempt` de l'échec précédent + 1 (voir `prochaineTentative`). */
  attempt?: number;
  startedAt?: Date;
}

export interface CloreExecutionEntree {
  status: Extract<CentreStatutExecution, "OK" | "ECHEC">;
  message?: string | null;
  costUsd?: number | null;
  refId?: string | null;
  finishedAt?: Date;
}

export interface MajExecutionEntree {
  status?: Extract<CentreStatutExecution, "EN_FILE" | "EN_COURS">;
  refId?: string | null;
  message?: string | null;
  costUsd?: number | null;
}

type Ligne = Awaited<ReturnType<typeof prisma.seoCentreExecution.findFirstOrThrow>>;

const tronquer = (m: string | null | undefined): string | null => {
  if (m === null || m === undefined) return null;
  const t = m.trim();
  if (!t) return null;
  return t.length > MESSAGE_EXECUTION_MAX ? `${t.slice(0, MESSAGE_EXECUTION_MAX - 1)}…` : t;
};

/** Ligne de la base -> DTO du contrat (dates ISO). */
export function versDto(r: Ligne): CentreExecutionDto {
  return {
    id: r.id,
    siteId: r.siteId,
    actionId: r.actionId,
    trigger: r.trigger as CentreExecutionDto["trigger"],
    status: r.status as CentreExecutionDto["status"],
    refId: r.refId,
    costUsd: r.costUsd,
    message: r.message,
    attempt: r.attempt,
    startedAt: r.startedAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}

/** Crée la ligne d'un lancement (EN_COURS par défaut). */
export async function enregistrerExecution(entree: EnregistrerExecutionEntree): Promise<CentreExecutionDto> {
  const row = await prisma.seoCentreExecution.create({
    data: {
      siteId: entree.siteId,
      actionId: entree.actionId,
      trigger: entree.trigger,
      status: entree.status ?? "EN_COURS",
      refId: entree.refId ?? null,
      message: tronquer(entree.message),
      attempt: Math.max(1, Math.floor(entree.attempt ?? 1)),
      ...(entree.startedAt ? { startedAt: entree.startedAt } : {}),
    },
  });
  return versDto(row);
}

/** Complète une ligne encore EN_FILE / EN_COURS (statut d'attente, identifiant du run, message). `null` si la ligne n'existe plus ou est déjà close. */
export async function majExecution(id: string, patch: MajExecutionEntree): Promise<CentreExecutionDto | null> {
  const { count } = await prisma.seoCentreExecution.updateMany({
    where: { id, status: { in: ["EN_FILE", "EN_COURS"] } },
    data: {
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.refId !== undefined ? { refId: patch.refId } : {}),
      ...(patch.message !== undefined ? { message: tronquer(patch.message) } : {}),
      ...(patch.costUsd !== undefined ? { costUsd: patch.costUsd } : {}),
    },
  });
  if (count === 0) return null;
  const row = await prisma.seoCentreExecution.findUnique({ where: { id } });
  return row ? versDto(row) : null;
}

/**
 * Clôt une ligne (OK ou ECHEC) avec sa date de fin. Idempotent : une ligne déjà close n'est pas modifiée (renvoie `null`),
 * ce qui évite qu'une clôture tardive écrase le résultat posé par `synchroniserExecutions`.
 */
export async function cloreExecution(id: string, fin: CloreExecutionEntree): Promise<CentreExecutionDto | null> {
  const { count } = await prisma.seoCentreExecution.updateMany({
    where: { id, status: { in: ["EN_FILE", "EN_COURS"] } },
    data: {
      status: fin.status,
      finishedAt: fin.finishedAt ?? new Date(),
      ...(fin.message !== undefined ? { message: tronquer(fin.message) } : {}),
      ...(fin.costUsd !== undefined ? { costUsd: fin.costUsd } : {}),
      ...(fin.refId !== undefined ? { refId: fin.refId } : {}),
    },
  });
  if (count === 0) return null;
  const row = await prisma.seoCentreExecution.findUnique({ where: { id } });
  return row ? versDto(row) : null;
}

/** Supprime une ligne (lancement finalement refusé avant tout travail, ex. déjà en cours). */
export async function retirerExecution(id: string): Promise<void> {
  await prisma.seoCentreExecution.deleteMany({ where: { id } });
}

/** Dernière exécution de l'action pour le site (la plus récente), ou `null`. */
export async function derniereExecution(siteId: string, actionId: CentreActionId): Promise<CentreExecutionDto | null> {
  const row = await prisma.seoCentreExecution.findFirst({ where: { siteId, actionId }, orderBy: [{ startedAt: "desc" }, { id: "desc" }] });
  return row ? versDto(row) : null;
}

/**
 * Numéro de tentative d'un nouveau lancement : une RELANCE reprend `attempt` de la dernière exécution de la paire (site, action) + 1 ; sinon 1.
 * (Le lot B s'en sert pour borner `maxRelances` ; les lancements manuels repartent de 1.)
 */
export async function prochaineTentative(siteId: string, actionId: CentreActionId, trigger: CentreDeclencheur): Promise<number> {
  if (trigger !== "RELANCE") return 1;
  const derniere = await derniereExecution(siteId, actionId);
  return derniere ? derniere.attempt + 1 : 1;
}

/**
 * Met à jour les lignes EN_FILE / EN_COURS d'après l'état réel du run de la rubrique (`lireRuns`) : OK / ECHEC + `finishedAt` +
 * `costUsd` + `message`, ou passage EN_FILE -> EN_COURS. Les lignes sans `refId` (vitesse, backlinks...) sont abandonnées (ECHEC) après
 * `PEREMPTION_EXECUTION_MS` ; celles dont le run a disparu après un délai de grâce de 10 min.
 * Renvoie le nombre de lignes examinées et modifiées.
 */
export async function synchroniserExecutions(opts: { now?: Date; siteIds?: string[]; limite?: number } = {}): Promise<{ examinees: number; misesAJour: number }> {
  const now = opts.now ?? new Date();
  const lignes = await prisma.seoCentreExecution.findMany({
    where: { status: { in: ["EN_FILE", "EN_COURS"] }, ...(opts.siteIds ? { siteId: { in: opts.siteIds } } : {}) },
    orderBy: { startedAt: "asc" },
    take: opts.limite ?? 500,
  });
  if (lignes.length === 0) return { examinees: 0, misesAJour: 0 };

  const refs: RunRef[] = lignes.flatMap((l) => (l.refId && isCentreActionId(l.actionId) ? [{ actionId: l.actionId, siteId: l.siteId, refId: l.refId }] : []));
  // Lecture en échec : on ne conclut RIEN (ni « introuvable », ni abandon) sur les lignes dont le run n'a pas pu être lu.
  let runs = new Map<string, RunEtat>();
  let illisibles = new Set<string>();
  if (refs.length > 0) {
    try {
      ({ runs, illisibles } = await lireRunsDetaille(refs, { now }));
    } catch (err) {
      console.error("[centre] synchronisation : lecture des runs impossible :", err instanceof Error ? err.message : "inconnue");
      return { examinees: lignes.length, misesAJour: 0 };
    }
  }

  let misesAJour = 0;
  for (const l of lignes) {
    const age = now.getTime() - l.startedAt.getTime();
    const cle = l.refId && isCentreActionId(l.actionId) ? cleRun({ actionId: l.actionId, siteId: l.siteId, refId: l.refId }) : null;
    if (cle !== null && illisibles.has(cle)) continue;
    const run = cle !== null ? runs.get(cle) : undefined;
    let modifie = false;
    if (run) {
      if (run.statut === "OK" || run.statut === "ECHEC") {
        const clos = await cloreExecution(l.id, {
          status: run.statut,
          message: run.message ?? l.message,
          costUsd: run.costUsd ?? l.costUsd ?? null,
          finishedAt: run.finishedAt ?? now,
        });
        modifie = clos !== null;
      } else if (run.statut !== l.status) {
        modifie = (await majExecution(l.id, { status: run.statut })) !== null;
      }
      // Run encore en cours : la rubrique applique ses propres seuils d'abandon.
    } else if (l.refId ? age > GRACE_INTROUVABLE_MS : age > PEREMPTION_EXECUTION_MS) {
      const clos = await cloreExecution(l.id, { status: "ECHEC", message: l.refId ? MESSAGE_INTROUVABLE : MESSAGE_ABANDON, finishedAt: now });
      modifie = clos !== null;
    }
    if (modifie) misesAJour++;
  }
  return { examinees: lignes.length, misesAJour };
}
