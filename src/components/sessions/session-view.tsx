"use client";

import { ArrowDown, ArrowLeft, Loader2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { TimelineRow } from "@/components/runs/run-view";
import { SessionStateBadge } from "@/components/sessions/session-state-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { buildTimeline, touchedFiles } from "@/lib/claude-run-events";
import { LOCAL_STATE_META } from "@/lib/claude-session-state";
import { ago, fullDate } from "@/lib/format";
import { useSessionStream } from "@/lib/session-hooks";
import type { SessionDto } from "@/lib/types";

function Meta({ s }: { s: SessionDto }) {
  const bits = [s.projectName ?? s.repo, s.branch, s.model, s.entrypoint, s.host].filter(Boolean) as string[];
  return (
    <div role="group" aria-label="Informations sur la session" className="space-y-1 text-xs text-muted-foreground">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {bits.map((b, i) => (
          <span key={`${b}-${i}`} className={i === 1 || i === 2 ? "font-mono" : i === 0 ? "font-medium text-foreground" : undefined}>
            {b}
          </span>
        ))}
        {s.startedAt && <span title={fullDate(s.startedAt)}>Ouverte {ago(s.startedAt)}</span>}
        {s.lastActivityAt && <span title={fullDate(s.lastActivityAt)}>Dernière activité {ago(s.lastActivityAt)}</span>}
      </p>
      {s.cwd && <p className="truncate font-mono" title={s.cwd}>{s.cwd}</p>}
    </div>
  );
}

/** Suivi en direct d'une session Claude du PC : messages, outils utilisés, fichiers touchés. */
export function SessionView({ id }: { id: string }) {
  const { session, events, error, notFound } = useSessionStream(id);
  const items = useMemo(() => buildTimeline(events), [events]);
  const files = useMemo(() => touchedFiles(events), [events]);
  const working = session?.localState === "WORKING";
  const [follow, setFollow] = useState(true);
  const end = useRef<HTMLDivElement>(null);

  // Suivi en direct : on reste en bas tant que l'utilisateur n'est pas remonté lire plus haut.
  useEffect(() => {
    const onScroll = () => setFollow(document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 160);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  useEffect(() => {
    if (follow && working) end.current?.scrollIntoView({ block: "end" });
  }, [items.length, follow, working]);

  if (notFound) {
    return (
      <div role="alert" className="mx-auto max-w-md p-10 text-center">
        <h1 className="font-medium">Session introuvable</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {error && !/^Session introuvable\.?$/.test(error) ? error : "Le lien est peut-être erroné, ou la session n'est plus suivie."}
        </p>
        <Link href="/sessions" className="mt-4 inline-flex min-h-10 items-center rounded text-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
          ← Retour aux sessions
        </Link>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="space-y-4 p-4 md:p-6" aria-busy="true" aria-label="Chargement de la session">
        <Skeleton className="h-8 max-w-80" />
        <Skeleton className="h-5 w-2/3" />
        <Skeleton className="h-64" />
        {error && <p role="alert" className="text-sm text-urgent">{error}</p>}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
      <header className="space-y-3">
        <Link href="/sessions" className="inline-flex min-h-10 items-center gap-1 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:min-h-0">
          <ArrowLeft className="size-3.5" aria-hidden /> Sessions Claude
        </Link>
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <h1 className="min-w-0 flex-1 basis-64 text-lg font-semibold tracking-tight break-words md:text-xl">{session.title}</h1>
          <SessionStateBadge session={session} />
        </div>
        <Meta s={session} />
      </header>

      {session.localState === "OFFLINE" && (
        <p role="status" className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          {LOCAL_STATE_META.OFFLINE.hint}. Dernier rapport {ago(session.lastSeenAt)}.
        </p>
      )}
      {error && !notFound && (
        <p role="alert" className="rounded-lg bg-high/10 p-3 text-sm text-high ring-1 ring-high/25">
          Lecture interrompue ({error}). Nouvel essai en cours…
        </p>
      )}

      {files.length > 0 && (
        <section aria-label="Fichiers modifiés" className="space-y-1.5 rounded-lg border border-border bg-card p-3">
          <h2 className="text-xs font-medium text-muted-foreground">
            {files.length} fichier{files.length > 1 ? "s" : ""} modifié{files.length > 1 ? "s" : ""} (depuis le début affiché)
          </h2>
          <ul className="flex flex-wrap gap-1.5">
            {files.map((f) => (
              <li key={f} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all">
                {f}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Déroulé" className="space-y-2.5">
        <h2 className="text-xs font-medium text-muted-foreground">
          Déroulé · {events.length} événement{events.length > 1 ? "s" : ""}
          {session.eventCount > events.length ? ` sur ${session.eventCount}` : ""}
        </h2>
        <p className="text-xs text-muted-foreground">Les messages et les outils utilisés. Le contenu des fichiers lus et les sorties de commandes restent sur le PC.</p>
        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Rien à afficher pour l&apos;instant…</p>
        ) : (
          <ol className="space-y-2.5" role={working ? "log" : undefined} aria-live={working ? "polite" : undefined} aria-relevant={working ? "additions" : undefined} aria-label="Déroulé de la session">
            {items.map((item) => (
              <li key={item.seq}>
                <TimelineRow item={item} live={working} />
              </li>
            ))}
          </ol>
        )}
        {working && items.length > 0 && (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden /> Claude travaille…
          </p>
        )}
      </section>

      <div ref={end} />
      {working && !follow && (
        <Button size="sm" aria-label="Revenir au bas et suivre en direct" className="fixed right-4 bottom-20 z-20 shadow-lg max-md:min-h-10 md:bottom-6" onClick={() => (setFollow(true), end.current?.scrollIntoView({ behavior: "smooth", block: "end" }))}>
          <ArrowDown data-icon="inline-start" /> Suivre en direct
        </Button>
      )}
    </div>
  );
}
