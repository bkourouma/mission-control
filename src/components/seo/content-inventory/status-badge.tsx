import { INVENTORY_STATUS_LABELS, type InventoryStatus } from "@/lib/seo/content-inventory/types";
import { cn } from "@/lib/utils";

const TONE: Record<InventoryStatus, string> = {
  "a-rafraichir": "bg-urgent/10 text-urgent",
  "a-fusionner": "bg-urgent/10 text-urgent",
  "a-renforcer": "bg-info/10 text-info",
  "sans-trafic": "bg-muted text-muted-foreground",
  performant: "bg-ok/10 text-ok",
  "a-surveiller": "bg-muted text-foreground",
  "non-evalue": "bg-muted text-muted-foreground",
};

/** Pastille de statut : le libellé est toujours écrit, la couleur n'est qu'un renfort. */
export function StatusBadge({ status, className }: { status: InventoryStatus; className?: string }) {
  return <span className={cn("inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONE[status], className)}>{INVENTORY_STATUS_LABELS[status]}</span>;
}
