import { activityOf, worstCi } from "@/lib/repos";
import type { CiStatus, ProjectSummaryDto } from "@/lib/types";

/**
 * Résumé des projets au format WhatsApp (texte, français, court). PUR : aucune base, aucun réseau.
 * Utilisé par le résumé du matin (moteur d'alertes) et, plus tard, par une route d'agent.
 */

/** Les projets de démonstration portent ce suffixe (voir `db:seed`) ; ils n'alertent ni ne figurent dans les résumés. */
export const DEMO_TAG = " (démo)";
export const isDemoProject = (p: { name: string }) => p.name.trim().endsWith(DEMO_TAG.trim());

/** Projets actifs (ni en pause, ni terminés) et non démo. */
export const activeProjects = <T extends { name: string; status: string }>(projects: readonly T[]): T[] =>
  projects.filter((p) => p.status === "ACTIVE" && !isDemoProject(p));

export const DIGEST_MAX_CHARS = 1500;
const NAME_MAX = 50;
const DAY_MS = 86_400_000;

const CI_EMOJI: Record<CiStatus | "UNKNOWN", string> = { SUCCESS: "🟢", FAILURE: "🔴", PENDING: "🟠", NONE: "⚪", UNKNOWN: "⚪" };

const plural = (n: number, one: string, many: string) => (n > 1 ? many : one);
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

interface Facts {
  project: ProjectSummaryDto;
  blocked: number;
  overdue: number;
  ci: CiStatus | null;
  staleDays: number | null;
  score: number;
}

function factsOf(project: ProjectSummaryDto, now: Date): Facts {
  const blocked = project.counts.BLOCKED;
  const overdue = project.overdue;
  const ci = worstCi(project.repos);
  const stale = activityOf(project.lastCommitAt, now) === "stale";
  const staleDays = stale && project.lastCommitAt ? Math.floor((now.getTime() - new Date(project.lastCommitAt).getTime()) / DAY_MS) : null;
  // Pondération : ce qui bloque ou casse passe avant le retard, puis l'inactivité, puis une CI en cours.
  const score = (blocked > 0 ? 8 : 0) + (ci === "FAILURE" ? 8 : 0) + (overdue > 0 ? 4 : 0) + (staleDays !== null ? 2 : 0) + (ci === "PENDING" ? 1 : 0);
  return { project, blocked, overdue, ci, staleDays, score };
}

function lineOf(f: Facts): string {
  const notes: string[] = [];
  if (f.blocked > 0) notes.push(`🚧 ${f.blocked} ${plural(f.blocked, "bloquée", "bloquées")}`);
  if (f.overdue > 0) notes.push(`⏰ ${f.overdue} en retard`);
  if (f.staleDays !== null) notes.push(`💤 ${f.staleDays} j`);
  return `• ${CI_EMOJI[f.ci ?? "UNKNOWN"]} ${clip(f.project.name.trim(), NAME_MAX)}${notes.length ? ` — ${notes.join(" · ")}` : ""}`;
}

/**
 * Bilan en tête puis une ligne par projet actif, les plus urgents d'abord (bloqués, CI en échec, en retard).
 * Limité à ~1500 caractères : au-delà, les derniers projets sont remplacés par « … et N autres ».
 */
export function composeProjectsDigest(projects: ProjectSummaryDto[], opts: { now?: Date; appUrl: string; title?: string }): string {
  const now = opts.now ?? new Date();
  const title = opts.title ?? "📊 Point projets — Mission Control";
  const link = `${opts.appUrl.replace(/\/+$/, "")}/projects`;

  const facts = activeProjects(projects)
    .map((p) => factsOf(p, now))
    .sort((a, b) => b.score - a.score || a.project.name.localeCompare(b.project.name, "fr", { sensitivity: "base" }));

  if (!facts.length) return [title, "", "🗂️ Aucun projet actif pour l'instant.", "", link].join("\n");

  const n = facts.length;
  const blocked = facts.filter((f) => f.blocked > 0).length;
  const failing = facts.filter((f) => f.ci === "FAILURE").length;
  const stale = facts.filter((f) => f.staleDays !== null).length;
  const head = [title, `🗂️ ${n} ${plural(n, "projet actif", "projets actifs")} · ${blocked} ${plural(blocked, "bloqué", "bloqués")} · ${failing} CI en échec · ${stale} sans activité`, ""];

  const lines = facts.map(lineOf);
  const moreLine = (rest: number) => `… et ${rest} ${plural(rest, "autre", "autres")}`;
  const render = (shown: string[], rest: number) => [...head, ...shown, ...(rest > 0 ? [moreLine(rest)] : []), "", link].join("\n");

  // On garde le plus de lignes possible tout en réservant la place du « … et N autres ».
  let shown = 0;
  while (shown < lines.length && render(lines.slice(0, shown + 1), lines.length - shown - 1).length <= DIGEST_MAX_CHARS) shown++;
  return render(lines.slice(0, shown), lines.length - shown);
}
