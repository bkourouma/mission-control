import { BellRing } from "lucide-react";
import { formatShortDate } from "@/components/seo/ui/format";
import { ALERT_KIND_LABELS, ALERT_SEVERITY_LABELS, type AlertSeverity } from "@/lib/seo/alerts/types";
import type { OpenAlertsBlock } from "@/lib/seo/dashboard-types";
import { cn } from "@/lib/utils";
import { OverviewNotice, OverviewPanel } from "./overview-panel";

/** Pastille de gravité : le texte porte l'information, la teinte ne fait que la renforcer. */
const SEVERITY_BADGE: Record<AlertSeverity, string> = {
  critical: "bg-urgent/10 text-urgent",
  warning: "bg-high/10 text-high",
  info: "bg-info/10 text-info",
};

/** « il y a 3 h », « hier », « il y a 4 j », puis « 12 oct. » au-delà d'un mois. Pure : `nowIso` est injecté. */
export function relativeAlertDate(iso: string, nowIso: string): string {
  const then = Date.parse(iso);
  const now = Date.parse(nowIso);
  if (Number.isNaN(then) || Number.isNaN(now)) return "";
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "hier";
  if (days < 30) return `il y a ${days} j`;
  return formatShortDate(new Date(then).toISOString().slice(0, 10));
}

/** « 3 alertes ouvertes » / « 1 alerte ouverte » / « Aucune alerte ouverte ». */
export function openAlertsSummary(count: number): string {
  if (count <= 0) return "Aucune alerte ouverte";
  return `${count} ${count > 1 ? "alertes ouvertes" : "alerte ouverte"}`;
}

/**
 * Panneau « Alertes ouvertes » de la vue d'ensemble : compteur et cinq alertes les plus importantes. Composant de présentation
 * (le contenu est lu par `OpenAlertsSection`) ; `block` nul = lecture impossible.
 */
export function OpenAlertsView({ block, siteId, nowIso }: { block: OpenAlertsBlock | null; siteId: string; nowIso: string }) {
  const href = `/seo/${encodeURIComponent(siteId)}/alertes`;
  return (
    <OverviewPanel title="Alertes ouvertes" description="Ce qui demande votre attention sur ce site." href={href} linkLabel="Voir toutes les alertes">
      {block === null ? (
        <OverviewNotice title="Les alertes n'ont pas pu être chargées">Le reste de la page n&apos;est pas concerné. Rechargez la page dans un instant.</OverviewNotice>
      ) : (
        <div className="min-w-0 space-y-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <BellRing className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            {openAlertsSummary(block.count)}
          </p>
          {block.items.length > 0 && (
            <ul className="min-w-0 divide-y divide-border rounded-lg border border-border">
              {block.items.map((item) => (
                <li key={item.id} className="flex min-w-0 flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
                  <span className={cn("w-fit shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium", SEVERITY_BADGE[item.severity])}>
                    {ALERT_SEVERITY_LABELS[item.severity]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium">{item.title}</p>
                    <p className="break-words text-xs text-muted-foreground">
                      {ALERT_KIND_LABELS[item.kind]}
                      {relativeAlertDate(item.lastSeenAt, nowIso) ? ` · ${relativeAlertDate(item.lastSeenAt, nowIso)}` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </OverviewPanel>
  );
}
