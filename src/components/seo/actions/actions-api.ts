/**
 * Accès réel au plan d'actions : appels des routes d'API du site (`/api/seo/[siteId]/actions/**`).
 *
 * Les écrans ne connaissent pas les enveloppes du serveur : tout est converti ici vers les types de `api-types.ts`.
 * Les erreurs du serveur (409 site archivé, idée déjà transformée, limite de tâches atteinte…) gardent le message
 * français du serveur : `api` en fait une `ApiError` que les écrans affichent telle quelle.
 *
 * Idées : le serveur n'indique pas la date du dernier calcul, seulement si une actualisation a eu lieu. La date affichée
 * est donc celle de la dernière vue (`lastSeenAt`) la plus récente parmi les idées reçues ; elle est nulle pour une liste
 * vide. Une idée vue lors d'un calcul porte la date de ce calcul : c'est la meilleure estimation disponible.
 * La lecture actualise elle-même les idées si elles datent de plus de 6 heures ; on ne demande jamais de s'en passer.
 */
import { api } from "@/lib/api-client";
import type { IdeaToTask, SeoIdeaDto, SeoTaskDto, TaskCreate, TaskUpdate } from "@/lib/seo/actions/types";
import type { ActionsApi, IdeasFilter, IdeasListResult, TasksFilter } from "./api-types";

/** Plafonds de la route pour une liste : toute la liste est demandée d'un coup. */
export const IDEAS_LIMIT = 200;
export const TASKS_LIMIT = 500;

function query(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) sp.set(key, String(value));
  const text = sp.toString();
  return text ? `?${text}` : "";
}

/** Date de dernière vue la plus récente (ISO) ; nulle si la liste est vide. */
export function latestSeen(ideas: readonly Pick<SeoIdeaDto, "lastSeenAt">[]): string | null {
  let latest: string | null = null;
  let latestTime = -Infinity;
  for (const { lastSeenAt } of ideas) {
    const time = Date.parse(lastSeenAt);
    if (Number.isFinite(time) && time > latestTime) {
      latest = lastSeenAt;
      latestTime = time;
    }
  }
  return latest;
}

export function createRemoteActionsApi(siteId: string): ActionsApi {
  const base = `/api/seo/${encodeURIComponent(siteId)}/actions`;
  const ideaUrl = (ideaId: string) => `${base}/idees/${encodeURIComponent(ideaId)}`;
  const taskUrl = (taskId: string) => `${base}/taches/${encodeURIComponent(taskId)}`;
  const ideasQuery = (filter: IdeasFilter | undefined, extra: Record<string, string | number | undefined> = {}) =>
    query({ type: filter?.type, status: filter?.status, priority: filter?.priority, limit: IDEAS_LIMIT, ...extra });

  return {
    demo: false,

    async listIdeas(filter): Promise<IdeasListResult> {
      const { ideas, refreshed } = await api<{ ideas: SeoIdeaDto[]; refreshed: boolean }>(`${base}/idees${ideasQuery(filter)}`);
      // Un calcul vient d'avoir lieu à l'ouverture : l'heure est maintenant, même si le filtre ne garde aucune idée.
      return { ideas, refreshedAt: refreshed ? new Date().toISOString() : latestSeen(ideas) };
    },

    async refreshIdeas(filter): Promise<IdeasListResult> {
      // Le calcul renvoie toutes les idées du site : leur date donne l'heure du calcul, même si le filtre n'en garde aucune.
      const refreshed = await api<{ ideas: SeoIdeaDto[] }>(`${base}/idees/actualiser`, { method: "POST" });
      // Le filtre est appliqué par le serveur sur une relecture sans nouveau calcul.
      const { ideas } = await api<{ ideas: SeoIdeaDto[] }>(`${base}/idees${ideasQuery(filter, { sans_actualisation: 1 })}`);
      return { ideas, refreshedAt: latestSeen(refreshed.ideas) ?? new Date().toISOString() };
    },

    async setIdeaStatus(ideaId, status) {
      return (await api<{ idea: SeoIdeaDto }>(ideaUrl(ideaId), { method: "PATCH", body: { status } })).idea;
    },

    async ideaToTask(ideaId, options?: IdeaToTask) {
      return api<{ idea: SeoIdeaDto; task: SeoTaskDto }>(`${ideaUrl(ideaId)}/tache`, { method: "POST", body: options ?? {} });
    },

    async listTasks(filter?: TasksFilter) {
      const qs = query({ status: filter?.status, type: filter?.type, priority: filter?.priority, limit: TASKS_LIMIT });
      return (await api<{ tasks: SeoTaskDto[] }>(`${base}/taches${qs}`)).tasks;
    },

    async createTask(input: TaskCreate) {
      return (await api<{ task: SeoTaskDto }>(`${base}/taches`, { method: "POST", body: input })).task;
    },

    async updateTask(taskId: string, update: TaskUpdate) {
      return (await api<{ task: SeoTaskDto }>(taskUrl(taskId), { method: "PATCH", body: update })).task;
    },

    async deleteTask(taskId) {
      await api<{ deleted: true }>(taskUrl(taskId), { method: "DELETE" });
    },
  };
}
