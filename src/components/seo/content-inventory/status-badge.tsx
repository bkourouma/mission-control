import { Badge } from "@/components/ui/badge";
import { INVENTORY_STATUS_LABELS, type InventoryStatus } from "@/lib/seo/content-inventory/types";

const TONE: Record<InventoryStatus, "urgent" | "info" | "success" | "secondary"> = {
  "a-rafraichir": "urgent",
  "a-fusionner": "urgent",
  "a-renforcer": "info",
  "sans-trafic": "secondary",
  performant: "success",
  "a-surveiller": "secondary",
  "non-evalue": "secondary",
};

/** Pastille de statut : le libellé est toujours écrit, la couleur n'est qu'un renfort. */
export function StatusBadge({ status, className }: { status: InventoryStatus; className?: string }) {
  return (
    <Badge variant={TONE[status]} className={className}>
      {INVENTORY_STATUS_LABELS[status]}
    </Badge>
  );
}
