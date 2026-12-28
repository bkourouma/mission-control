"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, Loader2 } from "lucide-react";
import { plainServerMessage } from "@/components/seo/rank/plain-message";
import { Badge } from "@/components/ui/badge";
import type { RelevesState, WeeklyStatus } from "@/lib/seo/rank-releve-types";
import { RANK_DEVICE_LABELS } from "@/lib/seo/rank-types";
import { formatDateTimeFr, formatUsd, runStatusLabel, runStatusShort, weeklyStatusLabel } from "./releve-logic";

function WeeklyBadge({ status }: { status: WeeklyStatus }) {
  const bad = status === "failed" || status === "partial";
  const icon =
    status === "running" ? (
      <Loader2 className="animate-spin" aria-hidden="true" />
    ) : bad ? (
      <AlertTriangle aria-hidden="true" />
    ) : status === "success" ? (
      <CheckCircle2 aria-hidden="true" />
    ) : (
      <CircleDashed aria-hidden="true" />
    );
  return (
    <Badge variant={bad ? "destructive" : "secondary"}>
      {icon}
      {weeklyStatusLabel(status)}
    </Badge>
  );
}

/** État des relevés : synthèse hebdomadaire, échecs récents (toujours visibles), dernières demandes à la demande (repliées). */
export function ReleveStatus({ state, error }: { state: RelevesState | null; error: string | null }) {
  if (!state) {
    return error ? (
      <p role="alert" className="text-xs text-urgent">
        État des relevés indisponible : {plainServerMessage(error)}
      </p>
    ) : (
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Chargement de l&apos;état des relevés…
      </p>
    );
  }
  const { weekly, runs } = state;
  return (
    <div className="space-y-2 text-sm" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Relevé hebdomadaire</span>
        <WeeklyBadge status={weekly.status} />
        <span className="text-muted-foreground">{plainServerMessage(weekly.message)}</span>
      </div>
      <p className="text-xs text-muted-foreground">{weekly.lastCheckedAt ? `Dernier relevé le ${formatDateTimeFr(weekly.lastCheckedAt)}.` : "Aucun relevé pour le moment."}</p>
      {error ? (
        <p role="alert" className="text-xs text-urgent">
          Actualisation impossible : {plainServerMessage(error)}
        </p>
      ) : null}
      {weekly.failures.length > 0 ? (
        <div>
          <p className="text-xs font-medium text-urgent">Échecs récents ({weekly.failures.length})</p>
          <ul className="mt-0.5 space-y-0.5 text-xs text-urgent">
            {weekly.failures.map((f, i) => (
              <li key={`${f.at}-${i}`} className="break-words">
                <span className="sr-only">Échec : </span>
                {formatDateTimeFr(f.at)}
                {f.query ? ` · ${f.query}` : ""} · {plainServerMessage(f.message)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {runs.length > 0 ? (
        <details className="text-xs">
          <summary className="cursor-pointer py-1 text-muted-foreground pointer-coarse:py-2.5">Dernières demandes de relevé ({runs.length})</summary>
          <ul className="mt-1 space-y-1">
            {runs.map((r) => (
              <li key={r.id} className={`break-words ${r.status === "failed" || r.status === "partial" ? "text-urgent" : ""}`}>
                {formatDateTimeFr(r.requestedAt)} · {RANK_DEVICE_LABELS[r.device]} · {r.items.length} mot{r.items.length > 1 ? "s" : ""}-clé{r.items.length > 1 ? "s" : ""} ·{" "}
                {formatUsd(r.estimatedUsd)} · <span className="font-medium">{runStatusShort(r.status)}</span> ({plainServerMessage(runStatusLabel(r))})
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
