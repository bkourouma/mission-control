/**
 * Accès de démonstration au plan d'actions : les idées créent leurs tâches dans le même magasin que l'onglet Tâches, pour
 * que les deux onglets restent cohérents. Aucune requête réseau, données déterministes (dates tirées de `options.now`).
 */
import type { ActionsApi, ActionsDemoOptions } from "./api-types";
import { createDemoIdeasApi } from "./demo-ideas";
import { createDemoTasksApi } from "./demo-tasks";

export function createDemoActionsApi(options: Pick<ActionsDemoOptions, "now"> = {}): ActionsApi {
  const tasks = createDemoTasksApi(options);
  const ideas = createDemoIdeasApi({ ...options, createTask: tasks.createTask });
  return { demo: true, ...tasks, ...ideas };
}
