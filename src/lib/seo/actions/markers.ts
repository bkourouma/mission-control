/**
 * Marqueurs de réalisation affichés sur les courbes d'un site : une tâche « Fait » apparaît à la date de sa réalisation.
 * Le calcul du marqueur est dans le contrat (`taskMarkers`) ; ici on ne fait que lire les tâches de l'intervalle.
 */
import { prisma } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { toTaskDto } from "@/lib/seo/actions/tasks";
import { taskMarkers, type TaskMarker } from "@/lib/seo/actions/types";
import { isIsoDate } from "@/lib/seo/period";

/** Intervalle le plus long accepté, en jours (bornes comprises). */
export const MAX_MARKER_RANGE_DAYS = 800;
/** Nombre maximal de tâches lues pour un appel. */
export const MAX_MARKER_ROWS = 500;

const DAY_MS = 86_400_000;

export async function loadTaskMarkers(siteId: string, from: string, to: string): Promise<TaskMarker[]> {
  if (!isIsoDate(from) || !isIsoDate(to)) throw new HttpError(400, "Dates invalides (AAAA-MM-JJ attendu).");
  if (from > to) throw new HttpError(400, "La date de début doit précéder la date de fin.");
  const start = Date.parse(`${from}T00:00:00.000Z`);
  const end = Date.parse(`${to}T23:59:59.999Z`);
  if (Math.floor((end - start) / DAY_MS) + 1 > MAX_MARKER_RANGE_DAYS) {
    throw new HttpError(400, `L'intervalle est trop long (${MAX_MARKER_RANGE_DAYS} jours au plus).`);
  }
  const rows = await prisma.seoTask.findMany({
    where: { siteId, status: "DONE", completedAt: { gte: new Date(start), lte: new Date(end) } },
    orderBy: { completedAt: "asc" },
    take: MAX_MARKER_ROWS,
  });
  return taskMarkers(rows.map(toTaskDto), { from, to });
}
