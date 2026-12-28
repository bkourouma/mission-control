import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Badge } from "@/components/ui/badge";
import { CAMPAIGN_STATUS_LABEL, EVENT_STATUS_LABEL, type CampaignStatusKey, type EventStatusKey } from "@/lib/crm/core";

/** Classes partagées par les formulaires en dialogue : corps défilant, en-tête et pied toujours visibles (téléphone compris). */
export const DIALOG_SHELL = "flex flex-col overflow-hidden";
export const DIALOG_FORM = "flex min-h-0 flex-col gap-4";
export const DIALOG_BODY = "-mx-4 min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-1";

const EVENT_VARIANT = { DRAFT: "secondary", OPEN: "info", DONE: "success", CANCELLED: "urgent" } as const;
const CAMPAIGN_VARIANT = { DRAFT: "secondary", ACTIVE: "info", DONE: "success", ARCHIVED: "outline" } as const;

export function EventStatusBadge({ status }: { status: EventStatusKey }) {
  return <Badge variant={EVENT_VARIANT[status]}>{EVENT_STATUS_LABEL[status]}</Badge>;
}

export function CampaignStatusBadge({ status }: { status: CampaignStatusKey }) {
  return <Badge variant={CAMPAIGN_VARIANT[status]}>{CAMPAIGN_STATUS_LABEL[status]}</Badge>;
}

/** Vignette « jour / mois » d'un événement, à l'heure du navigateur (comme la date écrite à côté). */
export function DateTile({ iso }: { iso: string }) {
  const d = new Date(iso);
  return (
    <span aria-hidden className="flex w-14 shrink-0 flex-col items-center self-start rounded-lg bg-surface-sunken py-2 leading-none">
      <span className="text-2xl font-semibold tabular-nums">{format(d, "d")}</span>
      <span className="type-caption mt-1 text-muted-foreground">{format(d, "MMM", { locale: fr })}</span>
    </span>
  );
}
