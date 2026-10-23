/**
 * Accès aux données des écrans du plan d'actions (idées et tâches).
 *
 * Mêmes principes que `alerts/api-types.ts` : les écrans reçoivent un objet, jamais d'appel réseau direct ;
 * `actions-demo.ts` fournit la démonstration, `api-source.ts` choisit l'implémentation.
 */
import type {
  IdeaPriority,
  IdeaStatus,
  IdeaToTask,
  IdeaType,
  SeoIdeaDto,
  SeoTaskDto,
  TaskCreate,
  TaskPriority,
  TaskStatus,
  TaskType,
  TaskUpdate,
} from "@/lib/seo/actions/types";

export interface ActionsScreenContext {
  siteId: string;
}

export interface IdeasFilter {
  type?: IdeaType;
  priority?: IdeaPriority;
  /** Sans statut : toutes les idées (nouvelles, transformées, écartées). */
  status?: IdeaStatus;
}

export interface IdeasListResult {
  /** Les plus prioritaires d'abord. */
  ideas: SeoIdeaDto[];
  /**
   * Dernière actualisation du calcul des idées (ISO). L'accès réel la déduit de la dernière vue la plus récente des idées
   * reçues (le serveur ne renvoie pas de date) ; nulle si la liste est vide ou jamais calculée.
   */
  refreshedAt: string | null;
}

export interface IdeasApi {
  listIdeas(filter?: IdeasFilter): Promise<IdeasListResult>;
  /** Relance le calcul des idées (aucun appel payant), puis relit la liste avec le même filtre. */
  refreshIdeas(filter?: IdeasFilter): Promise<IdeasListResult>;
  /** Écarter (`DISMISSED`) ou rétablir (`NEW`) une idée. */
  setIdeaStatus(ideaId: string, status: "NEW" | "DISMISSED"): Promise<SeoIdeaDto>;
  /** Crée la tâche (`taskFromIdea`) et passe l'idée à « TASKED ». */
  ideaToTask(ideaId: string, options?: IdeaToTask): Promise<{ idea: SeoIdeaDto; task: SeoTaskDto }>;
}

export interface TasksFilter {
  status?: TaskStatus;
  type?: TaskType;
  priority?: TaskPriority;
}

export interface TasksApi {
  /** Toutes les tâches du site correspondant au filtre (le tri est fait par l'écran). */
  listTasks(filter?: TasksFilter): Promise<SeoTaskDto[]>;
  createTask(input: TaskCreate): Promise<SeoTaskDto>;
  /** `completedAt` est géré par le serveur (`nextCompletedAt`). */
  updateTask(taskId: string, update: TaskUpdate): Promise<SeoTaskDto>;
  deleteTask(taskId: string): Promise<void>;
}

export interface ActionsApi extends IdeasApi, TasksApi {
  /** `true` pour les données de démonstration : les écrans affichent un bandeau. */
  readonly demo: boolean;
}

/** Options communes des fabriques de démonstration. */
export interface ActionsDemoOptions {
  now?: Date;
  /** Création d'une tâche (utilisée par `ideaToTask` de la démonstration, pour que les deux onglets restent cohérents). */
  createTask?: (input: TaskCreate) => Promise<SeoTaskDto>;
}
