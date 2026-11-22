"use client";

import { ChevronRight, Cloud, ExternalLink, GitBranch, GitPullRequest, Monitor, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { SessionStateBadge } from "@/components/sessions/session-state-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { NativeSelect } from "@/components/ui/native-select";
import { AGENT_STALE_MS } from "@/lib/claude-session-state";
import { ago } from "@/lib/format";
import { shortRepoName } from "@/lib/repos";
import { useSessions } from "@/lib/session-hooks";
import type { SessionDto, SessionsListDto } from "@/lib/types";

const folderName = (cwd: string | null) => cwd?.split(/[\\/]/).filter(Boolean).pop() ?? null;
const isOpen = (s: SessionDto) => s.localState !== "ENDED";

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** L'agent du PC est ce qui alimente la liste : s'il se tait, on le dit en clair plutôt que d'afficher des sessions « ouvertes » périmées. */
function AgentStatus({ lastSeenAt, now }: { lastSeenAt: string | null; now: number }) {
  if (!lastSeenAt) {
    return (
      <div role="status" className="flex gap-2.5 rounded-lg bg-muted p-3 text-sm">
        <Monitor className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="space-y-1">
          <p className="font-medium">L&apos;agent du PC n&apos;a encore rien rapporté</p>
          <p className="text-muted-foreground">
            Sur le PC, dans le dossier du dashboard : <code className="rounded bg-background px-1 py-0.5 font-mono text-xs">node scripts/sync-claude-sessions.mjs --watch</code> (réglages dans <code className="font-mono text-xs">docs/SESSIONS.md</code>).
          </p>
        </div>
      </div>
    );
  }
  const silent = now - new Date(lastSeenAt).getTime() > AGENT_STALE_MS;
  return silent ? (
    <div role="alert" className="flex gap-2.5 rounded-lg bg-high/10 p-3 text-sm text-high ring-1 ring-high/25">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <p>
        L&apos;agent du PC ne répond plus (dernier rapport {ago(lastSeenAt)}). Les sessions ci-dessous sont le dernier état connu : le PC est peut-être éteint ou l&apos;agent arrêté.
      </p>
    </div>
  ) : (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="size-1.5 rounded-full bg-ok" aria-hidden /> Agent du PC actif · dernier rapport {ago(lastSeenAt)}
    </p>
  );
}

function LocalRow({ s }: { s: SessionDto }) {
  const where = [s.projectName ?? s.repo ?? folderName(s.cwd), s.branch].filter(Boolean);
  return (
    <li>
      <Link href={`/sessions/${s.id}`} className="group flex min-h-10 flex-col items-start gap-1.5 rounded px-1 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:gap-3">
        <SessionStateBadge session={s} className="sm:w-24 sm:justify-center" />
        <span className="w-full min-w-0 sm:flex-1">
          <span className="line-clamp-2 font-medium break-words group-hover:underline sm:line-clamp-1">{s.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {where.join(" · ")}
            {where.length ? " · " : ""}
            {ago(s.lastActivityAt)}
          </span>
          {s.lastText && s.localState !== "ENDED" && <span className="mt-0.5 block truncate text-xs text-muted-foreground/80">{s.lastText}</span>}
        </span>
        <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
      </Link>
    </li>
  );
}

function CloudRow({ s }: { s: SessionDto }) {
  const link = "inline-flex min-h-10 items-center gap-1 rounded text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0";
  return (
    <li className="flex flex-col items-start gap-1.5 px-1 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-3">
      <SessionStateBadge session={s} className="sm:w-28 sm:justify-center" />
      <span className="w-full min-w-0 sm:flex-1">
        <span className="line-clamp-2 font-medium break-words sm:line-clamp-1">{s.title}</span>
        <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
          {s.repo ? shortRepoName(s.repo) : "—"} ·
          <GitBranch className="size-3 shrink-0" aria-hidden />
          <span className="truncate font-mono">{s.branch}</span> · {ago(s.lastActivityAt)}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 sm:flex-col sm:items-end sm:gap-x-0">
        {s.prUrl && (
          <a href={s.prUrl} target="_blank" rel="noopener noreferrer" className={link}>
            <GitPullRequest className="size-3" aria-hidden /> PR n°{s.prNumber} <ExternalLink className="size-3" aria-hidden />
            <span className="sr-only">(ouvre GitHub)</span>
          </a>
        )}
        {s.sessionUrl && (
          <a href={s.sessionUrl} target="_blank" rel="noopener noreferrer" className={link}>
            Session <ExternalLink className="size-3" aria-hidden />
            <span className="sr-only">(ouvre claude.ai)</span>
          </a>
        )}
      </span>
    </li>
  );
}

function Section({ icon: Icon, title, hint, count, children }: { icon: typeof Monitor; title: string; hint: string; count: number; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="space-y-1 rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <Icon className="size-4 text-primary" aria-hidden />
        <h2 className="text-sm font-medium">{title}</h2>
        <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground" aria-label={`${count} session${count > 1 ? "s" : ""}`}>{count}</span>
        <span className="basis-full text-xs text-muted-foreground sm:basis-auto">{hint}</span>
      </div>
      {children}
    </section>
  );
}

function filtered(data: SessionsListDto, project: string) {
  const keep = (s: SessionDto) => project === "all" || (project === "none" ? s.projectId === null : s.projectId === project);
  return { local: data.local.filter(keep), cloud: data.cloud.filter(keep) };
}

export function SessionsView() {
  const { data, isLoading, error } = useSessions();
  const now = useNow(5_000);
  const [project, setProject] = useState("all");

  const projects = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of [...(data?.local ?? []), ...(data?.cloud ?? [])]) if (s.projectId && s.projectName) seen.set(s.projectId, s.projectName);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1], "fr"));
  }, [data]);
  const hasOrphans = [...(data?.local ?? []), ...(data?.cloud ?? [])].some((s) => !s.projectId);

  const view = data ? filtered(data, project) : null;
  const open = view?.local.filter(isOpen) ?? [];
  const closed = view?.local.filter((s) => !isOpen(s)) ?? [];
  const working = open.filter((s) => s.localState === "WORKING").length;

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-6">
      <header className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-xl font-semibold tracking-tight">Sessions Claude</h1>
          <p className="text-sm text-muted-foreground">
            {data ? `${open.length} ouverte${open.length > 1 ? "s" : ""} sur le PC${working ? ` dont ${working} qui travaille${working > 1 ? "nt" : ""}` : ""}` : "Ce que Claude fait en ce moment, sur le PC et sur le web."}
          </p>
        </div>
        {(projects.length > 1 || (projects.length > 0 && hasOrphans)) && (
          <div className="w-full sm:w-52">
            <label htmlFor="sessions-project" className="sr-only">
              Filtrer par projet
            </label>
            <NativeSelect id="sessions-project" value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="all">Tous les projets</option>
              {projects.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
              {hasOrphans && <option value="none">Sans projet</option>}
            </NativeSelect>
          </div>
        )}
      </header>

      {data && <AgentStatus lastSeenAt={data.agentLastSeenAt} now={now} />}
      {error && !data && (
        <p role="alert" className="rounded-lg bg-urgent/10 p-3 text-sm text-urgent ring-1 ring-urgent/25">
          Lecture impossible ({(error as Error).message}).
        </p>
      )}

      {isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Chargement des sessions">
          <Skeleton className="h-40" />
          <Skeleton className="h-24" />
        </div>
      ) : (
        view && (
          <>
            <Section icon={Monitor} title="Sur ce PC" hint="Claude Desktop et Claude Code, lues sur le disque" count={view.local.length}>
              {view.local.length === 0 ? (
                <p className="py-3 text-sm text-muted-foreground">Aucune session récente{project !== "all" ? " pour ce filtre" : ""}.</p>
              ) : (
                <>
                  {open.length > 0 && <ul className="divide-y divide-border/60">{open.map((s) => <LocalRow key={s.id} s={s} />)}</ul>}
                  {closed.length > 0 && (
                    <details className="group" open={open.length === 0}>
                      <summary className="flex min-h-10 cursor-pointer list-none items-center rounded py-2 text-xs font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                        <span className="group-open:hidden">Afficher les {closed.length} fermées récemment</span>
                        <span className="hidden group-open:inline">Fermées récemment ({closed.length})</span>
                      </summary>
                      <ul className="divide-y divide-border/60">{closed.map((s) => <LocalRow key={s.id} s={s} />)}</ul>
                    </details>
                  )}
                </>
              )}
            </Section>

            <Section icon={Cloud} title="Sur le web (via GitHub)" hint="Branches claude/* et PR portant un lien de session, 14 derniers jours" count={view.cloud.length}>
              {view.cloud.length === 0 ? (
                <p className="py-3 text-sm text-muted-foreground">Rien repéré sur GitHub pour l&apos;instant{project !== "all" ? " pour ce filtre" : ""}.</p>
              ) : (
                <ul className="divide-y divide-border/60">{view.cloud.map((s) => <CloudRow key={s.id} s={s} />)}</ul>
              )}
              <p className="pt-1 text-xs text-muted-foreground">
                GitHub ne dit pas si une session web tourne encore ni ce qu&apos;elle écrit : on voit ses branches et ses pull requests, relevées toutes les 30 minutes. Pour le détail, le lien « Session » ouvre claude.ai.
              </p>
            </Section>
          </>
        )
      )}
    </div>
  );
}
