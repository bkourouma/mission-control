"use client";

import { AlertTriangle } from "lucide-react";
import type { ReactNode } from "react";
import { PublicationGateBanner } from "@/components/seo/publication/publication-gate-banner";
import { extractPublicationGateReport } from "@/components/seo/publication/publication-gate-logic";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ACTION_RUN_STATUS_LABELS, EFFORT_LABELS, KIND_LABELS, PRIORITY_LABELS, SOURCE_LABELS } from "@/lib/seo/superviseur/types";
import { ActionButtons } from "./action-buttons";
import { PriorityBadge, StatusBadge } from "./badges";
import { costLabel, durationLabel, fusionLines } from "./detail-logic";
import { ageLabel, dateTimeLabel, hasTrackingLinks, isNoChangeReason, seenLabel } from "./logic";
import { safeHttpUrl, TrackingLinks } from "./tracking-links";
import type { ActionRunDto, FusionDto, RecommendationDetailDto, RecommendationDto } from "./types";

export interface DetailPanelProps {
  open: boolean;
  detail: RecommendationDetailDto | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onApply: (rec: RecommendationDto) => void;
  onDismiss: (rec: RecommendationDto) => void;
  onReopen: (rec: RecommendationDto) => void;
  onDone: (rec: RecommendationDto) => void;
  onRetry: () => void;
  now?: Date;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function RunItem({ run }: { run: ActionRunDto }) {
  const cost = costLabel(run.costUsd);
  const duration = durationLabel(run.startedAt, run.finishedAt);
  return (
    <li className="min-w-0 space-y-1.5 rounded-lg border border-border p-3 text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="font-medium">{ACTION_RUN_STATUS_LABELS[run.status]}</span>
        <span className="text-xs text-muted-foreground">{KIND_LABELS[run.kind]}</span>
      </p>
      <p className="text-xs text-muted-foreground">
        Début : {dateTimeLabel(run.startedAt)}
        {run.finishedAt ? ` · Fin : ${dateTimeLabel(run.finishedAt)}` : ""}
        {duration ? ` (${duration})` : ""}
        {cost ? ` · Coût : ${cost}` : ""}
      </p>
      {run.log.trim() && (
        <details>
          <summary className="min-h-8 cursor-pointer rounded-md text-sm text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10">
            Voir le journal
          </summary>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 text-xs">{run.log}</pre>
        </details>
      )}
    </li>
  );
}

function Facts({ rec, now }: { rec: RecommendationDto; now?: Date }) {
  const rows: [string, string][] = [
    ["Type d'action", KIND_LABELS[rec.kind]],
    ["Source", SOURCE_LABELS[rec.source]],
    ["Effort", EFFORT_LABELS[rec.effort]],
    ["Priorité", PRIORITY_LABELS[rec.priority]],
    ["Première vue", `${dateTimeLabel(rec.firstSeenAt)} (${ageLabel(rec.firstSeenAt, now)})`],
    ["Dernière vue", dateTimeLabel(rec.lastSeenAt)],
    ["Fréquence", seenLabel(rec.seenCount)],
  ];
  if (rec.decidedAt) rows.push(["Décidée le", dateTimeLabel(rec.decidedAt)]);
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function FusionFacts({ fusion }: { fusion: FusionDto }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
      {fusionLines(fusion).map((l) => (
        <div key={l.terme} className="contents">
          <dt className="text-muted-foreground">{l.terme}</dt>
          <dd className={l.mono ? "break-words font-mono" : "break-words"}>{l.valeur}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Body({ detail, props }: { detail: RecommendationDetailDto; props: DetailPanelProps }) {
  const { recommendation: rec, runs } = detail;
  const page = safeHttpUrl(rec.pageUrl);
  const publicationGate = extractPublicationGateReport(rec);
  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={rec.status} />
        <PriorityBadge priority={rec.priority} />
      </div>
      <ActionButtons rec={rec} busy={props.busy} onApply={props.onApply} onDismiss={props.onDismiss} onReopen={props.onReopen} onDone={props.onDone} />
      {publicationGate && <PublicationGateBanner report={publicationGate} />}
      {rec.detail.trim() && (
        <Section title="Détail">
          <p className="whitespace-pre-wrap break-words text-sm">{rec.detail}</p>
        </Section>
      )}
      {rec.rationale.trim() && (
        <Section title="Pourquoi">
          <p className="whitespace-pre-wrap break-words text-sm">{rec.rationale}</p>
        </Section>
      )}
      {rec.pageUrl && (
        <Section title="Page concernée">
          {page ? (
            <a
              href={page}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all text-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {rec.pageUrl}
              <span className="sr-only"> (s&apos;ouvre dans un nouvel onglet)</span>
            </a>
          ) : (
            <p className="break-all text-sm">{rec.pageUrl}</p>
          )}
        </Section>
      )}
      <Section title="Caractéristiques">
        <Facts rec={rec} now={props.now} />
      </Section>
      {detail.fusion && (
        <Section title="Fusion">
          <FusionFacts fusion={detail.fusion} />
        </Section>
      )}
      {rec.status === "DISMISSED" && rec.dismissReason?.trim() && (
        <Section title="Motif du rejet">
          <p className="whitespace-pre-wrap break-words text-sm">{rec.dismissReason}</p>
        </Section>
      )}
      {isNoChangeReason(rec) && (
        <Section title="Motif de Claude">
          <p className="whitespace-pre-wrap break-words text-sm">{rec.lastError}</p>
        </Section>
      )}
      {(hasTrackingLinks(rec) || rec.integrationBranch || (rec.lastError && !isNoChangeReason(rec))) && (
        <Section title="Suivi">
          {(hasTrackingLinks(rec) || rec.integrationBranch) && <TrackingLinks rec={rec} />}
          {rec.lastError && !isNoChangeReason(rec) && <p className="break-words text-sm text-destructive">Dernière erreur : {rec.lastError}</p>}
        </Section>
      )}
      <Section title="Journal des exécutions">
        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucune exécution pour l&apos;instant.</p>
        ) : (
          <ul className="space-y-2">
            {runs.map((run) => (
              <RunItem key={run.id} run={run} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

/** Panneau de détail d'une recommandation (dialogue large, défilement interne) avec ses actions et le journal de ses exécutions. */
export function DetailPanel(props: DetailPanelProps) {
  const { open, detail, loading, error } = props;
  const rec = detail?.recommendation ?? null;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && props.onClose()}>
      <DialogContent className="max-h-[90dvh] w-full max-w-[calc(100%-1rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-words pr-8 leading-snug">{rec?.title ?? "Détail de la recommandation"}</DialogTitle>
          <DialogDescription>{rec ? (rec.site?.name ?? rec.siteId) : "Chargement du détail…"}</DialogDescription>
        </DialogHeader>
        {loading && !detail ? (
          <div aria-busy="true" aria-label="Chargement du détail" className="space-y-3">
            <Skeleton className="h-6 w-2/3" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : error && !detail ? (
          <div role="alert" className="flex flex-col items-start gap-3 rounded-xl border border-urgent/40 bg-urgent/5 p-4">
            <p className="flex min-w-0 items-start gap-2 break-words text-sm">
              <AlertTriangle className="size-5 shrink-0 text-urgent" aria-hidden />
              <span>{error}</span>
            </p>
            <Button type="button" variant="outline" onClick={props.onRetry}>
              Réessayer
            </Button>
          </div>
        ) : detail ? (
          <Body detail={detail} props={props} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
