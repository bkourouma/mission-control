"use client";

import { Check, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ALERT_KIND_LABELS, ALERT_SEVERITY_LABELS, ALERT_STATUS_LABELS, type AlertSeverity, type AlertStatus, type SeoAlertDto, type SeoAlertKind } from "@/lib/seo/alerts/types";
import { cn } from "@/lib/utils";
import {
  DEVICE_LABELS,
  absoluteDateLabel,
  alertActions,
  alertObjectLink,
  batchKeywordsPreview,
  beforeAfterText,
  currentDetailText,
  formatDetailValue,
  hasDetail,
  relativeDateLabel,
  tasksLink,
  weekDateLabel,
} from "./alerts-logic";

/** Teintes lisibles en thème sombre ; le libellé texte accompagne toujours la couleur. */
const SEVERITY_TONE: Record<AlertSeverity, string> = {
  info: "border-sky-500/30 bg-sky-500/15 text-sky-300",
  warning: "border-amber-500/30 bg-amber-500/15 text-amber-300",
  critical: "border-red-500/30 bg-red-500/15 text-red-300",
};

const STATUS_TONE: Record<AlertStatus, string> = {
  OPEN: "text-foreground",
  SEEN: "text-muted-foreground",
  RESOLVED: "text-ok",
};

/** Détail déplié : valeur avant → après, position actuelle, appareil, page, mot-clé, lignes détaillées et note. */
export function AlertDetailView({ alert, id }: { alert: Pick<SeoAlertDto, "detail"> & { kind?: SeoAlertKind }; id: string }) {
  const d = alert.detail;
  const ba = beforeAfterText(d);
  const currentText = currentDetailText(d);
  const items = d.items ?? [];
  const isBatch = alert.kind === "position_drop_batch";
  const showItemValues = items.some((i) => i.before !== undefined || i.after !== undefined);
  return (
    <div id={id} className="mt-3 min-w-0 space-y-3 rounded-lg border border-border bg-muted/30 p-3 text-sm">
      {(ba || currentText) && (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1" aria-label="Avant et après">
          {ba && (
            <>
              <span className="text-xs text-muted-foreground">Avant</span>
              <span className="font-medium tabular-nums">{ba.before}</span>
              <span aria-hidden="true" className="text-muted-foreground">→</span>
              <span className="text-xs text-muted-foreground">Après</span>
              <span className="font-medium tabular-nums">{ba.after}</span>
            </>
          )}
          {currentText && (
            <>
              {ba && <span aria-hidden="true" className="text-muted-foreground">·</span>}
              <span className="text-xs text-muted-foreground">Actuelle</span>
              <span className="font-medium tabular-nums">{currentText}</span>
            </>
          )}
        </p>
      )}
      {(d.beforeWeek || d.weekStart || d.device || d.keyword || d.page || d.targetPage || d.previousUrl) && (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
          {(d.beforeWeek || d.weekStart) && (
            <>
              <dt className="text-xs text-muted-foreground">Semaines comparées</dt>
              <dd>
                {d.beforeWeek && d.weekStart ? (
                  <>
                    <time dateTime={d.beforeWeek}>{weekDateLabel(d.beforeWeek)}</time>
                    <span aria-hidden="true"> → </span>
                    <time dateTime={d.weekStart}>{weekDateLabel(d.weekStart)}</time>
                  </>
                ) : d.beforeWeek ? (
                  <time dateTime={d.beforeWeek}>{weekDateLabel(d.beforeWeek)}</time>
                ) : (
                  d.weekStart && <time dateTime={d.weekStart}>{weekDateLabel(d.weekStart)}</time>
                )}
              </dd>
            </>
          )}
          {d.device && (
            <>
              <dt className="text-xs text-muted-foreground">Appareil</dt>
              <dd>{DEVICE_LABELS[d.device]}</dd>
            </>
          )}
          {d.keyword && (
            <>
              <dt className="text-xs text-muted-foreground">Mot-clé</dt>
              <dd className="break-words">{d.keyword}</dd>
            </>
          )}
          {d.targetPage && (
            <>
              <dt className="text-xs text-muted-foreground">Page cible</dt>
              <dd className="break-all">{d.targetPage}</dd>
            </>
          )}
          {d.page && (
            <>
              <dt className="text-xs text-muted-foreground">Page</dt>
              <dd className="break-all">{d.page}</dd>
            </>
          )}
          {d.previousUrl && d.previousUrl !== d.page && (
            <>
              <dt className="text-xs text-muted-foreground">Page précédente</dt>
              <dd className="break-all">{d.previousUrl}</dd>
            </>
          )}
        </dl>
      )}
      {items.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[20rem] text-left text-sm">
            <caption className="sr-only">Détail ligne par ligne</caption>
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-1.5 font-medium">{isBatch ? "Mot-clé" : "Élément"}</th>
                {showItemValues && <th scope="col" className="px-3 py-1.5 text-right font-medium">Avant</th>}
                {showItemValues && <th scope="col" className="px-3 py-1.5 text-right font-medium">Après</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => (
                <tr key={`${item.keywordId ?? item.label}-${i}`} className="border-t border-border">
                  <td className="break-words px-3 py-1.5">{item.query ?? item.label}</td>
                  {showItemValues && <td className="px-3 py-1.5 text-right tabular-nums">{formatDetailValue(item.before)}</td>}
                  {showItemValues && (
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {isBatch && item.after === null ? "Hors top 100" : formatDetailValue(item.after)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {d.note && <p className="break-words text-muted-foreground">{d.note}</p>}
    </div>
  );
}

export interface AlertCardProps {
  alert: SeoAlertDto;
  siteId: string;
  /** Instant de référence des dates relatives. */
  now: Date;
  /** Un changement de statut est en cours pour cette alerte. */
  pending?: boolean;
  /** Le type de cette alerte est désactivé dans les réglages du site. */
  disabledKind?: boolean;
  /** Message d'échec du dernier changement de statut. */
  error?: string | null;
  onChangeStatus: (alert: SeoAlertDto, target: AlertStatus) => void;
  /** Crée la tâche ; rejette avec une erreur en cas d'échec. */
  onCreateTask: (alert: SeoAlertDto) => Promise<unknown>;
}

/** Une alerte : gravité, type, titre, dates, statut, détail dépliable, lien vers l'objet et actions. */
export function AlertCard({ alert, siteId, now, pending = false, disabledKind = false, error = null, onChangeStatus, onCreateTask }: AlertCardProps) {
  const titleId = useId();
  const detailId = useId();
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState<"idle" | "creating" | "done">("idle");
  const [taskError, setTaskError] = useState<string | null>(null);
  const busy = useRef(false);
  const link = alertObjectLink(alert, siteId);
  const currentText = currentDetailText(alert.detail);
  const batchPreview = alert.kind === "position_drop_batch" ? batchKeywordsPreview(alert.detail.items) : null;

  async function createTask() {
    if (busy.current) return; // empêche le double clic avant que le bouton soit désactivé
    busy.current = true;
    setTask("creating");
    setTaskError(null);
    try {
      await onCreateTask(alert);
      setTask("done");
    } catch (e) {
      setTask("idle");
      setTaskError(e instanceof Error && e.message ? e.message : "La tâche n'a pas pu être créée. Réessayez dans un instant.");
    } finally {
      busy.current = false;
    }
  }

  return (
    <article aria-labelledby={titleId} className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
        <span className={cn("rounded-md border px-2 py-0.5 font-medium", SEVERITY_TONE[alert.severity])}>{ALERT_SEVERITY_LABELS[alert.severity]}</span>
        <span className="text-muted-foreground">
          {ALERT_KIND_LABELS[alert.kind]}
          {disabledKind ? " (désactivée)" : ""}
        </span>
        <span className="text-muted-foreground" aria-hidden="true">·</span>
        <span className={cn("font-medium", STATUS_TONE[alert.status])}>{ALERT_STATUS_LABELS[alert.status]}</span>
        {alert.autoResolved && alert.status === "RESOLVED" && <span className="text-muted-foreground">Résolue automatiquement</span>}
      </div>
      <h3 id={titleId} className="mt-2 break-words text-base font-semibold leading-snug">{alert.title}</h3>
      <p className="mt-1 break-words text-sm text-muted-foreground">{alert.subject}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Apparue <time dateTime={alert.firstSeenAt}>{relativeDateLabel(alert.firstSeenAt, now)}</time> · {absoluteDateLabel(alert.firstSeenAt)}
        {alert.lastSeenAt !== alert.firstSeenAt && (
          <>
            {" · "}Dernier constat : <time dateTime={alert.lastSeenAt}>{relativeDateLabel(alert.lastSeenAt, now)}</time> ({absoluteDateLabel(alert.lastSeenAt)})
          </>
        )}
      </p>
      {(alert.detail.beforeWeek || alert.detail.weekStart) && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {alert.detail.beforeWeek && alert.detail.weekStart ? (
            <>
              Référence : semaine du <time dateTime={alert.detail.beforeWeek}>{weekDateLabel(alert.detail.beforeWeek)}</time> →{" "}
              <time dateTime={alert.detail.weekStart}>{weekDateLabel(alert.detail.weekStart)}</time>
            </>
          ) : alert.detail.beforeWeek ? (
            <>
              Référence : semaine du <time dateTime={alert.detail.beforeWeek}>{weekDateLabel(alert.detail.beforeWeek)}</time>
            </>
          ) : (
            alert.detail.weekStart && (
              <>
                Semaine du <time dateTime={alert.detail.weekStart}>{weekDateLabel(alert.detail.weekStart)}</time>
              </>
            )
          )}
        </p>
      )}
      {currentText && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          Position actuelle : <span className="font-medium tabular-nums text-foreground">{currentText}</span>
        </p>
      )}
      {batchPreview && (
        <p className="mt-0.5 break-words text-xs text-muted-foreground">
          Mots-clés impactés : <span className="text-foreground">{batchPreview}</span>
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {hasDetail(alert) && (
          <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((v) => !v)}>
            {open ? <ChevronUp aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
            {open ? "Masquer le détail" : "Voir le détail"}
          </Button>
        )}
        {link.external ? (
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-8 items-center gap-1 rounded-md text-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10"
          >
            {link.label}
            <ExternalLink className="size-3.5" aria-hidden="true" />
            <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
          </a>
        ) : (
          <Link
            href={link.href}
            className="inline-flex min-h-8 items-center rounded-md text-sm text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-10"
          >
            {link.label}
          </Link>
        )}
      </div>
      {open && hasDetail(alert) && <AlertDetailView alert={alert} id={detailId} />}

      <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:flex-wrap sm:items-center">
        {alertActions(alert.status).map((a) => (
          <Button key={a.target} type="button" size="sm" variant={a.primary ? "default" : "secondary"} disabled={pending} aria-label={`${a.label} : ${alert.title}`} onClick={() => onChangeStatus(alert, a.target)}>
            {a.label}
          </Button>
        ))}
        {task === "done" ? (
          <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-ok">
            <span className="inline-flex items-center gap-1">
              <Check className="size-4" aria-hidden="true" />
              Tâche créée.
            </span>
            <Link href={tasksLink(siteId)} className="text-primary underline-offset-4 hover:underline">
              Ouvrir le plan d&apos;actions
            </Link>
          </p>
        ) : (
          <Button type="button" size="sm" variant="outline" disabled={task === "creating"} aria-label={`Créer une tâche : ${alert.title}`} onClick={createTask}>
            {task === "creating" ? "Création…" : "Créer une tâche"}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {taskError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {taskError}
        </p>
      )}
    </article>
  );
}
