import { CircleCheck, CircleDashed, CircleX, Clock, ExternalLink, GitBranch, GitPullRequest } from "lucide-react";
import { ago } from "@/lib/format";
import { activityOf, shortRepoName } from "@/lib/repos";
import type { CiStatus, RepoDto } from "@/lib/types";
import { cn } from "@/lib/utils";

const CI_META: Record<CiStatus, { label: string; cls: string; icon: typeof CircleCheck }> = {
  SUCCESS: { label: "CI verte", cls: "text-ok", icon: CircleCheck },
  FAILURE: { label: "CI en échec", cls: "text-urgent", icon: CircleX },
  PENDING: { label: "CI en cours", cls: "text-high", icon: Clock },
  NONE: { label: "Pas de CI", cls: "text-muted-foreground", icon: CircleDashed },
};

/** État de la CI : pastille colorée + texte pour les lecteurs d'écran (la couleur seule ne suffit pas). */
export function CiIcon({ status, className }: { status: CiStatus | null; className?: string }) {
  const meta = status ? CI_META[status] : null;
  const Icon = meta?.icon ?? CircleDashed;
  return (
    <span className={cn("inline-flex shrink-0", meta?.cls ?? "text-muted-foreground/60", className)} title={meta?.label ?? "CI inconnue"}>
      <Icon className="size-3.5" aria-hidden />
      <span className="sr-only">{meta?.label ?? "CI inconnue"}</span>
    </span>
  );
}

/** Résumé compact des dépôts d'un projet (carte de la vue d'ensemble — ne contient aucun lien : la carte entière en est un). */
export function RepoSummary({ projectName, repos, lastCommitAt }: { projectName: string; repos: RepoDto[]; lastCommitAt: string | null }) {
  const shown = repos.slice(0, 3);
  const stale = activityOf(lastCommitAt) === "stale";
  // Un seul dépôt qui porte le nom du projet : le répéter n'apprend rien, on n'affiche que son état.
  const nameless = repos.length === 1 && shortRepoName(repos[0].fullName).toLowerCase() === projectName.trim().toLowerCase();
  return (
    <div className="space-y-1.5 border-t border-border/60 pt-2.5 text-xs">
      <ul className="space-y-1">
        {shown.map((r) => (
          <li key={r.id} className="flex items-center gap-1.5">
            <CiIcon status={r.ci?.status ?? null} />
            {nameless ? (
              <span className="min-w-0 truncate text-muted-foreground">{r.lastCommit ? `Dernier commit ${ago(r.lastCommit.at)}` : "Pas encore relevé par OpenClaw"}</span>
            ) : (
              <>
                <span className="min-w-0 truncate font-medium">{shortRepoName(r.fullName)}</span>
                <span className="shrink-0 text-muted-foreground">{r.lastCommit ? `· ${ago(r.lastCommit.at)}` : "· pas encore relevé"}</span>
              </>
            )}
            {!!r.openPrs && (
              <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-muted-foreground" title={`${r.openPrs} pull request${r.openPrs > 1 ? "s" : ""} ouverte${r.openPrs > 1 ? "s" : ""}`}>
                <GitPullRequest className="size-3.5" aria-hidden /> {r.openPrs}
              </span>
            )}
          </li>
        ))}
      </ul>
      {repos.length > shown.length && <p className="text-muted-foreground">+ {repos.length - shown.length} autre{repos.length - shown.length > 1 ? "s" : ""} dépôt{repos.length - shown.length > 1 ? "s" : ""}</p>}
      {stale && <p className="font-medium text-high">Sans commit depuis {ago(lastCommitAt).replace(/^il y a /, "")}</p>}
    </div>
  );
}

/** Détail des dépôts d'un projet (en-tête de la page du tableau) : dernier commit, activité, PR, CI, liens GitHub. */
export function RepoPanel({ repos }: { repos: RepoDto[] }) {
  if (!repos.length) return null;
  return (
    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" aria-label="Dépôts GitHub du projet">
      {repos.map((r) => (
        <li key={r.id} className="space-y-1.5 rounded-lg border border-border bg-card p-2.5 text-xs">
          <div className="flex items-center gap-2">
            <CiIcon status={r.ci?.status ?? null} />
            <a href={r.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1 font-medium underline-offset-2 hover:underline" title={r.fullName}>
              <span className="truncate">{r.fullName}</span>
              <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span className="sr-only">(ouvre GitHub)</span>
            </a>
            {r.defaultBranch && (
              <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-muted-foreground">
                <GitBranch className="size-3" aria-hidden /> {r.defaultBranch}
              </span>
            )}
          </div>

          {r.lastCommit ? (
            <p className="truncate" title={r.lastCommit.message}>
              {r.lastCommit.message || "(sans message)"}
            </p>
          ) : (
            <p className="text-muted-foreground">{r.syncedAt ? "Aucun commit rapporté." : "En attente du premier relevé d'OpenClaw."}</p>
          )}

          {(r.lastCommit || r.commits7d !== null || r.openPrs !== null || r.ci?.status === "FAILURE") && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-muted-foreground">
              {r.lastCommit && (
                <span>
                  {r.lastCommit.author ? `${r.lastCommit.author} · ` : ""}
                  {ago(r.lastCommit.at)}
                </span>
              )}
              {r.commits7d !== null && (
                <span>
                  {r.commits7d} commit{r.commits7d > 1 ? "s" : ""} en 7 j
                </span>
              )}
              {r.openPrs !== null && (
                <span className="inline-flex items-center gap-1">
                  <GitPullRequest className="size-3" aria-hidden /> {r.openPrs} PR ouverte{r.openPrs > 1 ? "s" : ""}
                </span>
              )}
              {r.ci?.status === "FAILURE" && r.ci.url && (
                <a href={r.ci.url} target="_blank" rel="noopener noreferrer" className="font-medium text-urgent underline-offset-2 hover:underline">
                  Voir l&apos;échec de la CI
                </a>
              )}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
