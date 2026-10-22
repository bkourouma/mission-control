/**
 * Repères de réalisation affichés sur les courbes du site (vue d'ensemble, positions, trafic) : une tâche du plan d'actions
 * passée à « Fait » donne un trait vertical à la date de sa réalisation. Lecture directe de `SeoTask` (une seule requête
 * indexée sur `[siteId, status]`), calcul pur par `taskMarkers` du contrat. Jamais bloquant : un échec de lecture rend une
 * liste vide (la courbe s'affiche sans repères).
 */
import { prisma } from "@/lib/db";
import { taskMarkers, type TaskMarker } from "@/lib/seo/actions/types";
import { shiftDays } from "@/lib/seo/period";

/** Nombre maximal de tâches lues pour une courbe (au-delà, les plus anciennes ne sont pas dessinées). */
const MAX_MARKER_TASKS = 200;

/** Repères des tâches faites du site entre `from` et `to` (AAAA-MM-JJ, bornes incluses, jours UTC), triés par date. */
export async function loadTaskMarkers(siteId: string, range: { from: string; to: string }): Promise<TaskMarker[]> {
  if (!siteId || range.from > range.to) return [];
  try {
    const rows = await prisma.seoTask.findMany({
      where: {
        siteId,
        status: "DONE",
        completedAt: { gte: new Date(`${range.from}T00:00:00.000Z`), lt: new Date(`${shiftDays(range.to, 1)}T00:00:00.000Z`) },
      },
      select: { id: true, title: true, status: true, completedAt: true },
      orderBy: { completedAt: "desc" },
      take: MAX_MARKER_TASKS,
    });
    return taskMarkers(
      rows.map((r) => ({ id: r.id, title: r.title, status: "DONE" as const, completedAt: r.completedAt ? r.completedAt.toISOString() : null })),
      range,
    );
  } catch (error) {
    console.error("[seo] repères de réalisation illisibles", error);
    return [];
  }
}
