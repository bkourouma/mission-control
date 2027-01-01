"use client";

import { Loader2, SearchX } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { FollowButton, useFollow } from "@/components/runs/follow";
import { readErrorText } from "@/components/runs/logic";
import { TimelineRow } from "@/components/runs/run-view";
import { TouchedFiles } from "@/components/runs/touched-files";
import { SessionStateBadge } from "@/components/sessions/session-state-badge";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { buildTimeline, touchedFiles } from "@/lib/claude-run-events";
import { LOCAL_STATE_META } from "@/lib/claude-session-state";
import { ago, fullDate } from "@/lib/format";
import { useSessionStream } from "@/lib/session-hooks";
import type { SessionDto } from "@/lib/types";

function Meta({ s }: { s: SessionDto }) {
  const bits = [s.projectName ?? s.repo, s.branch, s.model, s.entrypoint, s.host].filter(Boolean) as string[];
  return (
    <div role="group" aria-label="Informations sur la session" className="type-caption min-w-0 space-y-1 text-muted-foreground [overflow-wrap:anywhere]">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {bits.map((b, i) => (
          <span key={`${b}-${i}`} className={i === 1 || i === 2 ? "font-mono" : i === 0 ? "font-medium text-foreground" : undefined}>
            {b}
          </span>
        ))}
        {s.startedAt && <span title={fullDate(s.startedAt)}>Ouverte {ago(s.startedAt)}</span>}
        {s.lastActivityAt && <span title={fullDate(s.lastActivityAt)}>Dernière activité {ago(s.lastActivityAt)}</span>}
      </p>
      {s.cwd && <p className="font-mono">{s.cwd}</p>}
    </div>
  );
}

/** Suivi en direct d'une session Claude du PC : messages, outils utilisés, fichiers touchés. */
export function SessionView({ id }: { id: string }) {
  // « Réessayer » relance la lecture en repartant de zéro.
  const [attempt, setAttempt] = useState(0);
  return <SessionContent key={`${id}-${attempt}`} id={id} onRetry={() => setAttempt((n) => n + 1)} />;
}

function SessionSkeleton() {
  return (
    <PageShell className="max-w-4xl" aria-busy="true" aria-label="Chargement de la session">
      <div className="space-y-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-full max-w-md" />
        <Skeleton className="h-4 w-2/3" />
      </div>
      <div className="space-y-2.5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-11 w-full rounded-lg" />
        ))}
      </div>
    </PageShell>
  );
}

function SessionContent({ id, onRetry }: { id: string; onRetry: () => void }) {
  const { session, events, error, notFound } = useSessionStream(id);
  const items = useMemo(() => buildTimeline(events), [events]);
  const files = useMemo(() => touchedFiles(events), [events]);
  const working = session?.localState === "WORKING";
  const { end, showResume, resume } = useFollow(working, items.length);

  if (notFound) {
    return (
      <PageShell size="narrow">
        <h1 className="sr-only">Session introuvable</h1>
        <EmptyState
          bordered
          icon={<SearchX />}
          title="Session introuvable"
          description="Elle a peut-être été supprimée, ou le lien est incomplet."
          action={
            <Link href="/sessions" className={buttonVariants({ variant: "outline" })}>
              Retour aux sessions
            </Link>
          }
        />
      </PageShell>
    );
  }
  if (!session) {
    if (!error) return <SessionSkeleton />;
    return (
      <PageShell size="narrow">
        <ErrorState title="Impossible de charger cette session" description={`${readErrorText(error)}. Un nouvel essai est aussi fait automatiquement.`} onRetry={onRetry} />
      </PageShell>
    );
  }

  return (
    <PageShell className="max-w-4xl">
      <div className="space-y-3">
        <PageHeader
          breadcrumbs={[{ label: "Sessions Claude", href: "/sessions" }, { label: "Suivi d'une session" }]}
          title={<span className="[overflow-wrap:anywhere]">{session.title}</span>}
          actions={<SessionStateBadge session={session} />}
        />
        <Meta s={session} />
      </div>

      {session.localState === "OFFLINE" && (
        <Alert variant="info">
          {LOCAL_STATE_META.OFFLINE.hint}. Dernier rapport {ago(session.lastSeenAt)}.
        </Alert>
      )}
      {error && (
        <Alert
          variant="warning"
          title="La mise à jour en direct est interrompue"
          action={
            <Button variant="outline" onClick={onRetry}>
              Réessayer
            </Button>
          }
        >
          {readErrorText(error)}. Un nouvel essai est aussi fait automatiquement.
        </Alert>
      )}

      <TouchedFiles files={files} note="depuis le début affiché" />

      <section aria-label="Déroulé" className="space-y-2.5">
        <h2 className="type-section-title">Déroulé</h2>
        <p className="type-caption text-muted-foreground">
          {events.length} événement{events.length > 1 ? "s" : ""}
          {session.eventCount > events.length ? ` sur ${session.eventCount}` : ""}. Les messages et les outils utilisés : le contenu des fichiers lus et les sorties de commandes restent sur le PC.
        </p>
        {items.length === 0 ? (
          <p className="type-body rounded-xl border border-dashed border-border-strong px-4 py-8 text-center text-muted-foreground">Rien à afficher pour l&apos;instant : les messages apparaîtront ici au fur et à mesure.</p>
        ) : (
          <ol className="space-y-2.5" role={working ? "log" : undefined} aria-live={working ? "polite" : undefined} aria-relevant={working ? "additions" : undefined} aria-label="Déroulé de la session">
            {items.map((item) => (
              <li key={item.seq} className="min-w-0">
                <TimelineRow item={item} live={working} />
              </li>
            ))}
          </ol>
        )}
        {working && items.length > 0 && (
          <p role="status" className="type-caption flex items-center gap-2 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Claude travaille…
          </p>
        )}
      </section>

      <div ref={end} />
      {showResume && <FollowButton onClick={resume} />}
    </PageShell>
  );
}
