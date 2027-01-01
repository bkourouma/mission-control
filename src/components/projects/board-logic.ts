import { normalizeRepoName } from "@/lib/repos";
import type { ProjectSummaryDto } from "@/lib/types";

/** Logique d'affichage des projets (sans React) : ce qui est testé. */

/** Projets à montrer d'abord (tâche bloquée ou en retard) puis les autres ; l'ordre du serveur est conservé dans chaque groupe. */
export function splitByAttention<T extends Pick<ProjectSummaryDto, "blockers" | "overdue">>(projects: readonly T[]): { attention: T[]; others: T[] } {
  const attention: T[] = [];
  const others: T[] = [];
  for (const p of projects) (p.blockers.length > 0 || p.overdue > 0 ? attention : others).push(p);
  return { attention, others };
}

/** Un dépôt par ligne (espaces, virgules et points-virgules séparent aussi). `invalid` : saisies que le serveur refuserait. */
export function parseRepos(text: string): { repos: string[]; invalid: string[] } {
  const repos = text.split(/[\s,;]+/).filter(Boolean);
  return { repos, invalid: repos.filter((r) => normalizeRepoName(r) === null) };
}

/**
 * Zones de dépôt réellement affichées : sur téléphone, les colonnes masquées mesurent 0 et ne doivent pas
 * pouvoir recevoir une tâche glissée près du coin de l'écran.
 */
export function visibleContainers<T extends { id: string | number }>(containers: readonly T[], rects: ReadonlyMap<string | number, { width: number; height: number }>): T[] {
  return containers.filter((c) => {
    const r = rects.get(c.id);
    return !!r && r.width > 0 && r.height > 0;
  });
}
