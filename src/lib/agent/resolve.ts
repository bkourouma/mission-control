import { HttpError } from "@/lib/http";
import { repoKey, shortRepoName } from "@/lib/repos";

/**
 * Résolution d'une référence de projet donnée par l'agent (message WhatsApp → API) :
 * id exact, nom (casse / accents / espaces extérieurs ignorés) ou nom d'un dépôt du projet.
 */

export interface ProjectCandidate {
  id: string;
  name: string;
  status: "ACTIVE" | "PAUSED" | "DONE";
  /** Noms complets des dépôts (« proprietaire/depot »). */
  repos: readonly string[];
}

export type ProjectMatch =
  | { kind: "found"; project: ProjectCandidate }
  | { kind: "none" }
  | { kind: "ambiguous"; candidates: ProjectCandidate[] };

/** « Évolution  Immo » → « evolution immo » : minuscules, sans accents, espaces extérieurs retirés et espaces internes réduits à un. */
export function normalizeRef(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

/**
 * Rapproche `ref` des projets, par niveaux : id exact, puis nom, puis dépôt (nom complet ou nom court).
 * Un niveau sans résultat laisse la main au suivant ; dans un niveau, les projets non terminés priment sur les terminés.
 * Plusieurs résultats restants = ambigu (l'agent doit demander lequel).
 */
export function matchProject(ref: string, projects: readonly ProjectCandidate[]): ProjectMatch {
  const raw = ref.trim();
  const key = normalizeRef(raw);
  if (!key) return { kind: "none" };

  const tiers: ((p: ProjectCandidate) => boolean)[] = [
    (p) => p.id === raw,
    (p) => normalizeRef(p.name) === key,
    (p) => p.repos.some((r) => repoKey(r) === key || normalizeRef(shortRepoName(r)) === key),
  ];
  for (const test of tiers) {
    let hits = projects.filter(test);
    if (hits.some((p) => p.status !== "DONE")) hits = hits.filter((p) => p.status !== "DONE");
    if (hits.length === 1) return { kind: "found", project: hits[0] };
    if (hits.length > 1) return { kind: "ambiguous", candidates: hits };
  }
  return { kind: "none" };
}

/** Erreur (404 / 409) correspondant à un rapprochement non concluant. */
export function matchError(ref: string, match: Exclude<ProjectMatch, { kind: "found" }>): HttpError {
  const shown = ref.trim().slice(0, 80);
  if (match.kind === "none") {
    return new HttpError(404, `Aucun projet ne correspond à « ${shown} ». Liste les projets (GET /api/agent/projects) pour voir les noms exacts.`);
  }
  const list = match.candidates.map((c) => `« ${c.name} » (id ${c.id})`).join(", ");
  return new HttpError(409, `Plusieurs projets correspondent à « ${shown} » : ${list}. Précise le nom exact ou utilise l'id.`);
}

/** Lit les projets en base puis résout `ref` ; lève 404 (aucun) ou 409 (plusieurs, candidats dans le message). */
export async function resolveProject(ref: string): Promise<{ id: string; name: string }> {
  // Import différé : la logique pure ci-dessus reste testable sans ouvrir la base.
  const { prisma } = await import("@/lib/db");
  const rows = await prisma.project.findMany({ select: { id: true, name: true, status: true, repos: { select: { fullName: true } } } });
  const match = matchProject(
    ref,
    rows.map((r) => ({ id: r.id, name: r.name, status: r.status, repos: r.repos.map((x) => x.fullName) })),
  );
  if (match.kind !== "found") throw matchError(ref, match);
  return { id: match.project.id, name: match.project.name };
}
