/**
 * Filtre texte de la page « Projets » : PUR et sans dépendance (utilisable dans un composant client).
 * Insensible à la casse et aux accents ; porte sur le nom et le domaine du site.
 */
import type { ProjectCard, ProjectGroup } from "@/lib/seo/dashboard-types";

/** « Clinique Santé » → « clinique sante » : minuscules, sans accents, espaces ramenés à un seul. */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Une carte correspond si CHAQUE mot de la recherche figure dans son nom ou son domaine. Recherche vide = tout. */
export function cardMatches(card: Pick<ProjectCard, "name" | "domain">, query: string): boolean {
  const words = normalizeSearch(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const haystack = `${normalizeSearch(card.name)} ${normalizeSearch(card.domain)}`;
  return words.every((w) => haystack.includes(w));
}

/** Garde les cartes qui correspondent ; les dossiers devenus vides disparaissent. Recherche vide : groupes inchangés. */
export function filterCards(groups: ProjectGroup[], query: string): ProjectGroup[] {
  if (!normalizeSearch(query)) return groups;
  return groups
    .map((g) => ({ ...g, cards: g.cards.filter((c) => cardMatches(c, query)) }))
    .filter((g) => g.cards.length > 0);
}

/** Retire les cartes archivées (et les dossiers qui n'ont plus que des archivés). */
export function hideArchived(groups: ProjectGroup[]): ProjectGroup[] {
  return groups.map((g) => ({ ...g, cards: g.cards.filter((c) => !c.archived) })).filter((g) => g.cards.length > 0);
}

/** Nombre de cartes de tous les groupes. */
export function countCards(groups: ProjectGroup[]): number {
  return groups.reduce((n, g) => n + g.cards.length, 0);
}
