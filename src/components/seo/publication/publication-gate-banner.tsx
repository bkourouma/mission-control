import { AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import type { BlockerItem, PublicationBlockersReport } from "@/lib/seo/publication/types";
import { cn } from "@/lib/utils";
import {
  blockerSourceLabel,
  buildPublicationGateView,
  type PublicationGateTone,
} from "./publication-gate-logic";

export interface PublicationGateBannerProps {
  report: PublicationBlockersReport | null | undefined;
  /** Mode compact pour une ligne de liste (ex. section « Prêt à fusionner »). */
  compact?: boolean;
  className?: string;
}

const CONTAINER_TONE: Record<Exclude<PublicationGateTone, "none">, string> = {
  blocked: "border-urgent/50 bg-urgent/10 text-foreground",
  recheck: "border-high/50 bg-high/10 text-foreground",
  warning: "border-high/50 bg-high/10 text-foreground",
  resolved: "border-ok/50 bg-ok/10 text-foreground",
};

const TITLE_TONE: Record<Exclude<PublicationGateTone, "none">, string> = {
  blocked: "text-urgent",
  recheck: "text-high",
  warning: "text-high",
  resolved: "text-ok",
};

function itemKey(item: BlockerItem, index: number): string {
  return `${item.source}|${item.code}|${item.pageUrl ?? ""}|${index}`;
}

function ItemList({
  items,
  maxItems,
  compact,
}: {
  items: BlockerItem[];
  maxItems?: number;
  compact?: boolean;
}) {
  const shown = maxItems ? items.slice(0, maxItems) : items;
  const hiddenCount = items.length - shown.length;
  return (
    <ul className={cn("list-disc space-y-1 pl-5 break-words", compact ? "text-xs" : "text-sm")}>
      {shown.map((item, idx) => (
        <li key={itemKey(item, idx)}>
          <span className="font-medium">{blockerSourceLabel(item.source)} : </span>
          <span>{item.message}</span>
        </li>
      ))}
      {hiddenCount > 0 && (
        <li className="list-none -ml-5 text-xs text-muted-foreground">
          et {hiddenCount} autre{hiddenCount > 1 ? "s" : ""} constat{hiddenCount > 1 ? "s" : ""} (ouvrez le détail).
        </li>
      )}
    </ul>
  );
}

/**
 * Bandeau réutilisable de garde-fou technique avant fusion d'une PR GitHub :
 * - rouge bloquant (`role="alert"`) si `blocked === true` ;
 * - ambre si la fusion attend un contrôle qui n'a pas pu aboutir (page à recontrôler) ;
 * - ambre informatif si `warnings.length > 0` sans blocage ;
 * - vert rassurant si `resolvedByPr.length > 0` (correction prévue par la PR).
 */
export function PublicationGateBanner({ report, compact = false, className }: PublicationGateBannerProps) {
  const view = buildPublicationGateView(report);
  if (view.tone === "none") return null;

  const maxItems = compact ? 3 : undefined;
  const Icon =
    view.tone === "blocked" ? ShieldAlert : view.tone === "resolved" ? CheckCircle2 : AlertTriangle;

  return (
    <div
      // Une liste affiche plusieurs bandeaux et se recharge toute seule : seul celui du détail est annoncé aux lecteurs d'écran.
      role={compact ? undefined : (view.role ?? undefined)}
      data-publication-gate={view.tone}
      className={cn(
        "min-w-0 space-y-2 rounded-lg border",
        compact ? "px-3 py-2" : "px-4 py-3",
        CONTAINER_TONE[view.tone],
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <Icon className={cn("mt-0.5 size-4 shrink-0", TITLE_TONE[view.tone])} aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <p className={cn("font-semibold break-words", compact ? "text-xs" : "text-sm", TITLE_TONE[view.tone])}>
            {view.title}
          </p>
          {!compact && view.summary && <p className="text-xs text-muted-foreground break-words">{view.summary}</p>}
        </div>
      </div>

      {view.blockers.length > 0 && <ItemList items={view.blockers} maxItems={maxItems} compact={compact} />}

      {(view.tone === "blocked" || view.tone === "recheck") && view.warnings.length > 0 && (
        <div className="space-y-1 border-t border-border/60 pt-2">
          <p className="text-xs font-medium text-high">
            {view.warnings.length} avertissement{view.warnings.length > 1 ? "s" : ""} complémentaire
            {view.warnings.length > 1 ? "s" : ""}
          </p>
          {!compact && <ItemList items={view.warnings} compact={compact} />}
        </div>
      )}

      {view.tone === "warning" && view.warnings.length > 0 && (
        <ItemList items={view.warnings} maxItems={maxItems} compact={compact} />
      )}

      {view.tone === "resolved" && view.resolvedByPr.length > 0 && (
        <ItemList items={view.resolvedByPr} maxItems={maxItems} compact={compact} />
      )}

      {view.advice && (
        <p className={cn("break-words", compact ? "text-xs" : "text-sm")}>
          <span className="font-medium">Pour débloquer : </span>
          {view.advice}
        </p>
      )}

      {view.auditNote && <p className="text-xs break-words text-muted-foreground">{view.auditNote}</p>}

      {view.tone !== "resolved" && view.resolvedNote && (
        <div className="flex min-w-0 items-start gap-1.5 border-t border-border/60 pt-2 text-xs text-ok">
          <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <p className="min-w-0 break-words font-medium">{view.resolvedNote}</p>
        </div>
      )}
    </div>
  );
}
