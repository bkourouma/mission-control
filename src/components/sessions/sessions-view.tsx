"use client";

import { ChevronRight, CircleCheck, Cloud, ExternalLink, GitBranch, GitPullRequest, Monitor, SquareTerminal } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { SessionStateBadge } from "@/components/sessions/session-state-badge";
import { TechHelp } from "@/components/sessions/tech-help";
import { readErrorText } from "@/components/runs/logic";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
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
      <div className="space-y-2">
        <Alert variant="info" title="Le programme installé sur le PC n'a encore rien envoyé">
          Les sessions ouvertes sur votre ordinateur apparaîtront dès qu&apos;il sera lancé.
        </Alert>
        <TechHelp />
      </div>
    );
  }
  const silent = now - new Date(lastSeenAt).getTime() > AGENT_STALE_MS;
  return silent ? (
    <div className="space-y-2">
      <Alert variant="warning" title={`Le PC ne répond plus (dernier envoi ${ago(lastSeenAt)})`}>
        Les sessions du PC ci-dessous sont le dernier état connu. Le PC est peut-être éteint, ou le programme d&apos;envoi arrêté : rallumez le PC pour reprendre le suivi.
      </Alert>
      <TechHelp />
    </div>
  ) : (
    <p className="type-caption flex items-center gap-1.5 text-muted-foreground">
      <CircleCheck className="size-3.5 shrink-0 text-success" aria-hidden /> PC connecté · dernier envoi {ago(lastSeenAt)}
    </p>
  );
}

const ROW = "flex flex-col items-start gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:gap-3";

function LocalRow({ s }: { s: SessionDto }) {
  const where = [s.projectName ?? s.repo ?? folderName(s.cwd), s.branch].filter(Boolean);
  return (
    <li>
      <Link href={`/sessions/${s.id}`} className={`group min-h-11 outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset ${ROW}`}>
        <SessionStateBadge session={s} className="sm:w-28" />
        <span className="w-full min-w-0 sm:flex-1">
          <span className="line-clamp-2 font-medium [overflow-wrap:anywhere] group-hover:underline sm:line-clamp-1">{s.title}</span>
          <span className="type-caption block text-muted-foreground [overflow-wrap:anywhere]">
            {where.join(" · ")}
            {where.length ? " · " : ""}
            {ago(s.lastActivityAt)}
          </span>
          {s.lastText && s.localState !== "ENDED" && <span className="type-caption mt-0.5 line-clamp-2 text-muted-foreground [overflow-wrap:anywhere] sm:line-clamp-1">{s.lastText}</span>}
        </span>
        <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
      </Link>
    </li>
  );
}

function CloudRow({ s }: { s: SessionDto }) {
  const link = "inline-flex min-h-8 items-center gap-1 rounded-sm text-xs text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11 pointer-coarse:min-w-11";
  return (
    <li className={ROW}>
      <SessionStateBadge session={s} className="sm:w-32" />
      <span className="w-full min-w-0 sm:flex-1">
        <span className="line-clamp-2 font-medium [overflow-wrap:anywhere] sm:line-clamp-1">{s.title}</span>
        <span className="type-caption flex min-w-0 flex-wrap items-center gap-x-1 text-muted-foreground [overflow-wrap:anywhere]">
          {s.repo ? shortRepoName(s.repo) : "Dépôt inconnu"} ·
          <GitBranch className="size-3 shrink-0" aria-hidden />
          <span className="min-w-0 font-mono">{s.branch}</span> · {ago(s.lastActivityAt)}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap items-center gap-x-4 sm:flex-col sm:items-end sm:gap-x-0">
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
    <section aria-label={title} className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-border px-4 py-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="type-card-title">{title}</h2>
        <span className="rounded-full bg-primary/12 px-1.5 text-xs font-semibold tabular-nums text-primary">
          {count}
          <span className="sr-only"> session{count > 1 ? "s" : ""}</span>
        </span>
        <span className="type-caption basis-full text-muted-foreground sm:basis-auto">{hint}</span>
      </div>
      {children}
    </section>
  );
}

function SessionsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Chargement des sessions">
      {[0, 1].map((section) => (
        <div key={section} className="space-y-3 rounded-xl border border-border bg-card p-4">
          <Skeleton className="h-5 w-40" />
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3">
              <Skeleton className="h-5 w-24 shrink-0 rounded-full" />
              <Skeleton className="h-10 flex-1" />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Aucune session nulle part : l'écran dit à quoi il sert et comment le remplir. */
function Onboarding() {
  return (
    <EmptyState
      bordered
      headingLevel={2}
      icon={<SquareTerminal />}
      title="Aucune session à suivre pour le moment"
      description="Cet écran montre ce que Claude fait pour vous : les conversations de travail ouvertes sur votre ordinateur, et celles lancées sur le web."
      action={
        <Link href="/projects" className={buttonVariants()}>
          Voir les projets
        </Link>
      }
    >
      <ol className="type-body mt-2 w-full max-w-xl space-y-3 text-left">
        <li className="flex gap-3">
          <Monitor className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            <span className="font-medium">Sur votre ordinateur :</span> faites installer le petit programme d&apos;envoi, puis ouvrez une session dans Claude. Elle apparaît ici en quelques secondes.
          </span>
        </li>
        <li className="flex gap-3">
          <Cloud className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            <span className="font-medium">Sur le web :</span> reliez le dépôt GitHub (le code) à un projet. Le travail de Claude y est repéré toutes les 30 minutes.
          </span>
        </li>
      </ol>
      <TechHelp />
    </EmptyState>
  );
}

function filtered(data: SessionsListDto, project: string) {
  const keep = (s: SessionDto) => project === "all" || (project === "none" ? s.projectId === null : s.projectId === project);
  return { local: data.local.filter(keep), cloud: data.cloud.filter(keep) };
}

export function SessionsView() {
  const { data, isLoading, error, refetch, isFetching } = useSessions();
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
  const nothing = !!data && data.local.length === 0 && data.cloud.length === 0;

  const emptyLine = (text: string) => (
    <div className="type-body flex flex-wrap items-center justify-between gap-2 px-4 py-4 text-muted-foreground">
      <p>
        {text}
        {project !== "all" ? " pour ce filtre" : ""}.
      </p>
      {project !== "all" && (
        <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={() => setProject("all")}>
          Voir tous les projets
        </Button>
      )}
    </div>
  );

  return (
    <PageShell className="max-w-5xl">
      <PageHeader
        title="Sessions Claude"
        description={
          data && !nothing
            ? `${open.length} ouverte${open.length > 1 ? "s" : ""} sur le PC${working ? ` dont ${working} qui travaille${working > 1 ? "nt" : ""}` : ""}`
            : "Ce que Claude fait en ce moment, sur le PC et sur le web."
        }
        actions={
          (projects.length > 1 || (projects.length > 0 && hasOrphans)) && (
            <div className="w-52 max-w-full">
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
          )
        }
      />

      {isLoading ? (
        <SessionsSkeleton />
      ) : !data || !view ? (
        <ErrorState title="Impossible de charger les sessions" description={error ? `${readErrorText((error as Error).message)}. Réessayez dans un instant.` : undefined} onRetry={() => void refetch()} retrying={isFetching} />
      ) : (
        <>
          {error && (
            <Alert
              variant="warning"
              title="L'actualisation a échoué"
              action={
                <Button variant="outline" onClick={() => void refetch()} loading={isFetching}>
                  Réessayer
                </Button>
              }
            >
              La liste affichée date de la dernière lecture réussie.
            </Alert>
          )}
          {nothing ? (
            <>
              {data.agentLastSeenAt && <AgentStatus lastSeenAt={data.agentLastSeenAt} now={now} />}
              <Onboarding />
            </>
          ) : (
            <>
              <AgentStatus lastSeenAt={data.agentLastSeenAt} now={now} />

              <Section icon={Monitor} title="Sur ce PC" hint="Claude Desktop et Claude Code" count={view.local.length}>
                {view.local.length === 0 ? (
                  emptyLine("Aucune session récente")
                ) : (
                  <>
                    {open.length > 0 && <ul className="divide-y divide-border">{open.map((s) => <LocalRow key={s.id} s={s} />)}</ul>}
                    {closed.length > 0 && (
                      <details className="group border-t border-border first:border-t-0" open={open.length === 0}>
                        <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 px-4 py-2 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
                          <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
                          <span className="group-open:hidden">{closed.length > 1 ? `Afficher les ${closed.length} fermées récemment` : "Afficher la session fermée récemment"}</span>
                          <span className="hidden group-open:inline">Fermées récemment ({closed.length})</span>
                        </summary>
                        <ul className="divide-y divide-border border-t border-border">{closed.map((s) => <LocalRow key={s.id} s={s} />)}</ul>
                      </details>
                    )}
                  </>
                )}
              </Section>

              <Section icon={Cloud} title="Sur le web (via GitHub)" hint="Travail de Claude repéré sur GitHub, 14 derniers jours" count={view.cloud.length}>
                {view.cloud.length === 0 ? emptyLine("Rien repéré sur GitHub pour l'instant") : <ul className="divide-y divide-border">{view.cloud.map((s) => <CloudRow key={s.id} s={s} />)}</ul>}
                <p className="type-caption border-t border-border px-4 py-3 text-muted-foreground">
                  GitHub ne dit pas si une session web tourne encore ni ce qu&apos;elle écrit : on voit ses branches <span className="font-mono">claude/…</span> et ses pull requests (PR, les propositions de modification), relevées toutes les 30
                  minutes. Pour le détail, le lien « Session » ouvre claude.ai.
                </p>
              </Section>
            </>
          )}
        </>
      )}
    </PageShell>
  );
}
