"use client";

import { Check, ChevronDown, ChevronUp, CircleAlert, ExternalLink, Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { messageEchec } from "@/components/seo/superviseur/messages-lisibles";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ALERT_KIND_LABELS, ALERT_SEVERITY_LABELS, ALERT_STATUS_LABELS, type AlertSeverity, type AlertStatus, type SeoAlertDto } from "@/lib/seo/alerts/types";
import { cn } from "@/lib/utils";
import {
  DEVICE_LABELS,
  absoluteDateLabel,
  alertActions,
  alertObjectLink,
  beforeAfterText,
  formatDetailValue,
  hasDetail,
  relativeDateLabel,
  tasksLink,
} from "./alerts-logic";

/** Gravité : mot, icône et couleur (jamais la couleur seule). */
const SEVERITY_STYLE: Record<AlertSeverity, { variant: "info" | "warning" | "urgent"; icon: typeof Info; edge: string }> = {
  info: { variant: "info", icon: Info, edge: "border-info/40" },
  warning: { variant: "warning", icon: TriangleAlert, edge: "border-warning/50" },
  critical: { variant: "urgent", icon: CircleAlert, edge: "border-urgent/60" },
};

const STATUS_TONE: Record<AlertStatus, string> = {
  OPEN: "text-foreground",
  SEEN: "text-muted-foreground",
  RESOLVED: "text-success",
};

/** Détail déplié : valeur avant → après, appareil, page, mot-clé, lignes détaillées et note. */
export function AlertDetailView({ alert, id }: { alert: Pick<SeoAlertDto, "detail">; id: string }) {
  const d = alert.detail;
  const ba = beforeAfterText(d);
  const items = d.items ?? [];
  const showItemValues = items.some((i) => i.before !== undefined || i.after !== undefined);
  return (
    <div id={id} className="mt-3 min-w-0 space-y-3 rounded-lg border border-border bg-muted/30 p-3 text-sm">
      {ba && (
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1" aria-label="Avant et après">
          <span className="text-xs text-muted-foreground">Avant</span>
          <span className="font-medium tabular-nums">{ba.before}</span>
          <span aria-hidden="true" className="text-muted-foreground">→</span>
          <span className="text-xs text-muted-foreground">Après</span>
          <span className="font-medium tabular-nums">{ba.after}</span>
        </p>
      )}
      {(d.device || d.keyword || d.page) && (
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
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
          {d.page && (
            <>
              <dt className="text-xs text-muted-foreground">Page</dt>
              <dd className="break-all">{d.page}</dd>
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
                <th scope="col" className="px-3 py-1.5 font-medium">Élément</th>
                {showItemValues && <th scope="col" className="px-3 py-1.5 text-right font-medium">Avant</th>}
                {showItemValues && <th scope="col" className="px-3 py-1.5 text-right font-medium">Après</th>}
              </tr>
            </thead>
            <tbody>
              {items.map((item, i) => (
                <tr key={`${item.label}-${i}`} className="border-t border-border">
                  <td className="break-words px-3 py-1.5">{item.label}</td>
                  {showItemValues && <td className="px-3 py-1.5 text-right tabular-nums">{formatDetailValue(item.before)}</td>}
                  {showItemValues && <td className="px-3 py-1.5 text-right tabular-nums">{formatDetailValue(item.after)}</td>}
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
  /** Message d'échec du dernier changement de statut. */
  error?: string | null;
  onChangeStatus: (alert: SeoAlertDto, target: AlertStatus) => void;
  /** Crée la tâche ; rejette avec une erreur en cas d'échec. */
  onCreateTask: (alert: SeoAlertDto) => Promise<unknown>;
}

/** Une alerte : gravité, type, titre, dates, statut, détail dépliable, lien vers l'objet et actions. */
export function AlertCard({ alert, siteId, now, pending = false, error = null, onChangeStatus, onCreateTask }: AlertCardProps) {
  const titleId = useId();
  const detailId = useId();
  const [open, setOpen] = useState(false);
  const [task, setTask] = useState<"idle" | "creating" | "done">("idle");
  const [taskError, setTaskError] = useState<string | null>(null);
  const busy = useRef(false);
  const link = alertObjectLink(alert, siteId);
  const severity = SEVERITY_STYLE[alert.severity];
  const SeverityIcon = severity.icon;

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
      setTaskError(messageEchec(e, "La tâche n'a pas pu être créée. Réessayez dans un instant."));
    } finally {
      busy.current = false;
    }
  }

  return (
    <article aria-labelledby={titleId} className={cn("min-w-0 rounded-xl border bg-card p-3 sm:p-4", severity.edge)}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs">
        <Badge variant={severity.variant}>
          <SeverityIcon data-icon="inline-start" aria-hidden="true" />
          {ALERT_SEVERITY_LABELS[alert.severity]}
        </Badge>
        <span className="text-muted-foreground">{ALERT_KIND_LABELS[alert.kind]}</span>
        <span className="text-muted-foreground" aria-hidden="true">·</span>
        <span className={cn("font-medium", STATUS_TONE[alert.status])}>{ALERT_STATUS_LABELS[alert.status]}</span>
        {alert.autoResolved && alert.status === "RESOLVED" && <span className="text-muted-foreground">Résolue automatiquement</span>}
      </div>
      <h3 id={titleId} className="type-card-title mt-2 break-words">{alert.title}</h3>
      <p className="mt-1 break-words text-sm text-muted-foreground">{alert.subject}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        <time dateTime={alert.lastSeenAt}>{relativeDateLabel(alert.lastSeenAt, now)}</time> · {absoluteDateLabel(alert.lastSeenAt)}
      </p>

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
            className={buttonVariants({ variant: "link", size: "sm" })}
          >
            {link.label}
            <ExternalLink className="size-3.5" aria-hidden="true" />
            <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
          </a>
        ) : (
          <Link
            href={link.href}
            className={buttonVariants({ variant: "link", size: "sm" })}
          >
            {link.label}
          </Link>
        )}
      </div>
      {open && hasDetail(alert) && <AlertDetailView alert={alert} id={detailId} />}

      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 sm:flex sm:flex-wrap sm:items-center">
        {alertActions(alert.status).map((a) => (
          <Button key={a.target} type="button" size="sm" variant={a.primary ? "secondary" : "ghost"} disabled={pending} aria-label={`${a.label} : ${alert.title}`} onClick={() => onChangeStatus(alert, a.target)}>
            {a.label}
          </Button>
        ))}
        {task === "done" ? (
          <p role="status" className="col-span-2 flex flex-wrap items-center gap-x-2 text-sm text-success">
            <span className="inline-flex items-center gap-1">
              <Check className="size-4" aria-hidden="true" />
              Tâche créée.
            </span>
            <Link href={tasksLink(siteId)} className="text-primary underline-offset-4 hover:underline">
              Ouvrir le plan d&apos;actions
            </Link>
          </p>
        ) : (
          <Button type="button" size="sm" variant="outline" loading={task === "creating"} aria-label={`Créer une tâche : ${alert.title}`} onClick={createTask}>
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
