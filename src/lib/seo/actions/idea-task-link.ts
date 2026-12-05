/**
 * Rattachement d'une idée du plan d'actions à sa tâche (fonctions PURES, aucune lecture en base).
 *
 * Aucune colonne ne relie les deux : le lien se lit dans les données existantes.
 *  - Tâche née d'une idée (bouton de l'idée) : `sourceKind = "idea"`, `sourceId = <identifiant de l'idée>`.
 *  - Tâche née d'un problème d'audit (bouton de l'audit) : `sourceKind = "audit_issue"`, `sourceId = "check:<contrôle>"`. L'idée
 *    équivalente est celle de la règle « audit-issue » dont l'objet (`subject`, dans la clé de dédoublonnage) est ce contrôle.
 */
import { candidateKey } from "./idea-candidate";
import { ruleOfDedupKey } from "./opportunity";

export const AUDIT_ISSUE_RULE = "audit-issue";
export const AUDIT_CHECK_SOURCE_PREFIX = "check:";
const SOURCE_ID_MAX = 100;

/** Identifiant d'origine stable d'une tâche d'audit : le CONTRÔLE (les occurrences changent à chaque nouveau calcul). */
export function auditCheckSourceId(checkId: string): string {
  return `${AUDIT_CHECK_SOURCE_PREFIX}${checkId}`.slice(0, SOURCE_ID_MAX);
}

/** Clé de dédoublonnage de l'idée d'audit d'un contrôle (celle que `refresh.ts` enregistre). */
export function auditIdeaDedupKey(siteId: string, checkId: string): string {
  return candidateKey(siteId, { rule: AUDIT_ISSUE_RULE, subject: checkId });
}

/** Objet (contrôle, mot-clé, page…) lu dans une clé `idea:<site>:<règle>:<objet>` ; null pour toute autre clé. */
export function subjectOfDedupKey(dedupKey: string): string | null {
  if (ruleOfDedupKey(dedupKey) === null) return null;
  const parts = dedupKey.split(":");
  try {
    return decodeURIComponent(parts.slice(3).join(":"));
  } catch {
    return null;
  }
}

export interface LinkableIdea {
  id: string;
  dedupKey: string;
  status: string;
}

export interface LinkableTask {
  id: string;
  sourceKind: string;
  sourceId: string | null;
  status: string;
  createdAt: Date | string;
}

const time = (d: Date | string) => (d instanceof Date ? d.getTime() : Date.parse(d));

/**
 * Tâche de chaque idée « transformée en tâche » : identifiant de l'idée → identifiant de la tâche. Une tâche non faite passe
 * avant une tâche faite, puis la plus ancienne. Une idée d'un autre statut, ou sans tâche retrouvée, est absente du résultat.
 */
export function linkTasksToIdeas(ideas: readonly LinkableIdea[], tasks: readonly LinkableTask[]): Map<string, string> {
  const ordered = [...tasks].sort((a, b) => Number(a.status === "DONE") - Number(b.status === "DONE") || time(a.createdAt) - time(b.createdAt) || a.id.localeCompare(b.id));
  const byIdea = new Map<string, string>();
  const byCheck = new Map<string, string>();
  for (const t of ordered) {
    if (!t.sourceId) continue;
    if (t.sourceKind === "idea" && !byIdea.has(t.sourceId)) byIdea.set(t.sourceId, t.id);
    if (t.sourceKind === "audit_issue" && t.sourceId.startsWith(AUDIT_CHECK_SOURCE_PREFIX)) {
      const key = t.sourceId.slice(AUDIT_CHECK_SOURCE_PREFIX.length).toLowerCase();
      if (!byCheck.has(key)) byCheck.set(key, t.id);
    }
  }
  const out = new Map<string, string>();
  for (const idea of ideas) {
    if (idea.status !== "TASKED") continue;
    let taskId = byIdea.get(idea.id);
    if (!taskId && ruleOfDedupKey(idea.dedupKey) === AUDIT_ISSUE_RULE) {
      const subject = subjectOfDedupKey(idea.dedupKey);
      if (subject) taskId = byCheck.get(subject.toLowerCase());
    }
    if (taskId) out.set(idea.id, taskId);
  }
  return out;
}

/** Adresse de l'écran des tâches du site, sur une tâche (l'ancre est celle de sa carte). */
export function taskHref(siteId: string, taskId: string): string {
  return `/seo/${encodeURIComponent(siteId)}/actions?onglet=taches#tache-${encodeURIComponent(taskId)}`;
}
