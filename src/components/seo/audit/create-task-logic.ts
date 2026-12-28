/**
 * Logique pure du bouton « Créer une tâche » : adresse et corps de la requête, lecture de la réponse, choix du message.
 * Le `fetch` est injecté (testable sans réseau, voir create-task-logic.test.ts) ; aucune erreur n'est levée.
 */

export const CREATE_TASK_LABEL = "Créer une tâche";
export const CREATE_TASK_PENDING_LABEL = "Création…";
export const CREATE_TASK_ACTIONS_LABEL = "Voir les actions";
/** États du bouton après la réponse du serveur, et lien vers la tâche. */
export const CREATE_TASK_DONE_LABEL = "Tâche créée";
export const CREATE_TASK_EXISTING_LABEL = "Tâche existante";
export const CREATE_TASK_SEE_LABEL = "Voir la tâche";
/** Infobulle du bouton quand aucune occurrence n'est disponible pour créer la tâche. */
export const CREATE_TASK_UNAVAILABLE_TIP =
  "Impossible de créer une tâche pour ce problème : aucune occurrence n'est disponible. Relancez l'audit ou actualisez la page.";
export const MSG_TASK_CREATED = "Tâche créée dans le plan d'actions.";
export const MSG_TASK_EXISTS = "Une tâche ouverte existe déjà pour ce problème. Aucune autre n'a été créée.";
export const MSG_TASK_FORBIDDEN = "Vous n'avez pas les droits pour créer une tâche.";
export const MSG_TASK_GONE = "Ce problème n'existe plus : relancez l'audit ou actualisez la page.";
export const MSG_TASK_FAILED = "La tâche n'a pas pu être créée. Réessayez dans un instant.";
export const MSG_TASK_NETWORK = "Impossible de joindre le serveur. Vérifiez votre connexion puis réessayez.";

export type CreateTaskFetch = (
  input: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export type CreateTaskOutcome =
  | { kind: "created"; message: string; taskId: string | null }
  | { kind: "existing"; message: string; taskId: string | null }
  | { kind: "error"; message: string };

/** Adresse de la tâche dans le plan d'actions (onglet des tâches, carte de la tâche) ; l'écran des tâches sans identifiant. */
export function taskLinkHref(siteId: string, taskId: string | null | undefined): string {
  const base = `/seo/${encodeURIComponent(siteId)}/actions?onglet=taches`;
  return taskId ? `${base}#tache-${encodeURIComponent(taskId)}` : base;
}

/** Identifiant de la tâche dans la réponse de la route ; null s'il manque. */
function taskIdOf(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body.task)) return null;
  const id = body.task.id;
  return typeof id === "string" && id.trim() ? id : null;
}

/** Texte et lien affichés à la place du bouton une fois la tâche créée (ou retrouvée). */
export function doneState(outcome: Extract<CreateTaskOutcome, { kind: "created" | "existing" }>, siteId: string): { label: string; message: string; href: string; linkLabel: string } {
  return {
    label: outcome.kind === "created" ? CREATE_TASK_DONE_LABEL : CREATE_TASK_EXISTING_LABEL,
    message: outcome.message,
    href: taskLinkHref(siteId, outcome.taskId),
    linkLabel: CREATE_TASK_SEE_LABEL,
  };
}

/** Adresse de la route de création d'une tâche depuis un problème d'audit. */
export function buildCreateTaskUrl(siteId: string): string {
  return `/api/seo/${encodeURIComponent(siteId)}/actions/taches/depuis-audit`;
}

/** Adresse de l'écran des actions du site. */
export function actionsHref(siteId: string): string {
  return `/seo/${encodeURIComponent(siteId)}/actions`;
}

/** Identifiant utilisable pour la route : entier strictement positif. */
export function usableIssueId(issueId: number | null | undefined): issueId is number {
  return typeof issueId === "number" && Number.isInteger(issueId) && issueId > 0;
}

/** Corps strict attendu par la route : `{ issueId }`. */
export function buildCreateTaskBody(issueId: number): string {
  return JSON.stringify({ issueId });
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function routeMessage(body: unknown): string {
  return isRecord(body) && typeof body.error === "string" && body.error.trim() ? body.error.trim() : MSG_TASK_FAILED;
}

/** Message d'erreur selon le code HTTP : 403 et 404 en phrases fixes, sinon le message de la route s'il existe. */
export function errorMessageFor(status: number, body: unknown): string {
  if (status === 403) return MSG_TASK_FORBIDDEN;
  if (status === 404) return MSG_TASK_GONE;
  return routeMessage(body);
}

/** Appelle la route et traduit la réponse en résultat affichable. Ne lève jamais. */
export async function createTaskFromIssue(fetchImpl: CreateTaskFetch, siteId: string, issueId: number | null | undefined): Promise<CreateTaskOutcome> {
  if (!usableIssueId(issueId)) return { kind: "error", message: MSG_TASK_GONE };
  try {
    const res = await fetchImpl(buildCreateTaskUrl(siteId), { method: "POST", headers: { "Content-Type": "application/json" }, body: buildCreateTaskBody(issueId) });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (!res.ok) return { kind: "error", message: errorMessageFor(res.status, body) };
    // `created` fait foi ; à défaut, 201 = créée et 200 = déjà existante.
    const created = isRecord(body) && typeof body.created === "boolean" ? body.created : res.status === 201;
    const taskId = taskIdOf(body);
    return created ? { kind: "created", message: MSG_TASK_CREATED, taskId } : { kind: "existing", message: MSG_TASK_EXISTS, taskId };
  } catch {
    return { kind: "error", message: MSG_TASK_NETWORK };
  }
}

/** Entrée et Espace activent le bouton sans sélectionner la ligne ; les autres touches (Échap, Tab) suivent leur cours. */
export function stopRowKeys(event: { key: string; stopPropagation: () => void }): void {
  if (event.key === "Enter" || event.key === " ") event.stopPropagation();
}
