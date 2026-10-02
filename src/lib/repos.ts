import type { CiStatus, RepoDto } from "@/lib/types";

/**
 * Dépôts GitHub reliés aux projets : normalisation des noms saisis, rapprochement avec ce que rapporte
 * OpenClaw, lecture de l'activité. Aucune dépendance serveur : utilisable dans le navigateur et testable.
 */

/** Un projet sans commit depuis ce nombre de jours est « sans activité ». */
export const STALE_AFTER_DAYS = 7;

const FULL_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const URL_PREFIX = /^(?:git@github\.com:|(?:https?:\/\/)?(?:www\.)?github\.com\/)/i;

/**
 * Ce que l'utilisateur a saisi → « proprietaire/depot » (casse conservée), ou null si ce n'est pas un dépôt.
 * Accepte aussi une adresse GitHub : https://github.com/o/d, …/d.git, …/d/tree/main, git@github.com:o/d.git
 */
export function normalizeRepoName(input: string): string | null {
  const raw = input.trim().replace(/[?#].*$/, "");
  const isUrl = URL_PREFIX.test(raw);
  const parts = raw.replace(URL_PREFIX, "").replace(/\/+$/, "").split("/");
  if (parts.length < 2 || (!isUrl && parts.length !== 2)) return null;
  const name = `${parts[0]}/${parts[1].replace(/\.git$/i, "")}`;
  // « . » et « .. » passeraient l'expression mais ne sont pas des noms de dépôt.
  return FULL_NAME.test(name) && !parts.slice(0, 2).some((p) => p === "." || p === "..") ? name : null;
}

/** Clé de comparaison : GitHub ignore la casse (« Bkourouma/OpenSEO » = « bkourouma/openseo »). */
export const repoKey = (fullName: string) => fullName.toLowerCase();

export const repoUrl = (fullName: string) => `https://github.com/${fullName}`;

/** « bkourouma/immotopia » → « immotopia » */
export const shortRepoName = (fullName: string) => fullName.split("/")[1] ?? fullName;

/** Première ligne d'un message de commit, bornée (le corps et les signatures n'ont pas leur place ici). */
export function commitTitle(message: string, max = 200): string {
  return message.split(/\r?\n/, 1)[0].trim().slice(0, max);
}

/**
 * Rapproche les dépôts rapportés par OpenClaw de ceux qui sont suivis, sans tenir compte de la casse.
 * Un dépôt rapporté mais non suivi est renvoyé dans `unmatched` (jamais créé automatiquement).
 */
export function matchReported<T extends { fullName: string }, R extends { fullName: string }>(
  tracked: readonly T[],
  reported: readonly R[],
): { matched: { repo: T; report: R }[]; unmatched: string[] } {
  const byKey = new Map(tracked.map((t) => [repoKey(t.fullName), t]));
  const matched: { repo: T; report: R }[] = [];
  const unmatched: string[] = [];
  for (const report of reported) {
    const repo = byKey.get(repoKey(report.fullName));
    if (repo) matched.push({ repo, report });
    else unmatched.push(report.fullName);
  }
  return { matched, unmatched };
}

// ── Lecture de l'activité ─────────────────────────────────────

export type Activity = "active" | "stale" | "unknown";

/** `unknown` tant qu'aucun commit n'a été rapporté ; `stale` au-delà de STALE_AFTER_DAYS jours sans commit. */
export function activityOf(lastCommitAt: string | null | undefined, now: Date = new Date()): Activity {
  if (!lastCommitAt) return "unknown";
  return now.getTime() - new Date(lastCommitAt).getTime() > STALE_AFTER_DAYS * 86_400_000 ? "stale" : "active";
}

/** Le plus mauvais état de CI des dépôts d'un projet (un seul dépôt en échec suffit), ou null s'il n'y a rien à dire. */
export function worstCi(repos: readonly Pick<RepoDto, "ci">[]): CiStatus | null {
  const order: CiStatus[] = ["FAILURE", "PENDING", "SUCCESS", "NONE"];
  const seen = new Set(repos.map((r) => r.ci?.status).filter((s): s is CiStatus => !!s));
  return order.find((s) => seen.has(s)) ?? null;
}
