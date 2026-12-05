import Link from "next/link";
import { formatCount } from "@/components/seo/ui/format";
import type { InventoryQuery } from "@/lib/seo/content-inventory/list";
import { INVENTORY_STATUSES, INVENTORY_STATUS_LABELS, type InventoryStatus } from "@/lib/seo/content-inventory/types";
import { cn } from "@/lib/utils";
import { inventoryHref } from "./logic";

const CHIP = "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-10";

/** Puces de filtre par statut, avec le nombre de pages (recherche appliquée). `aria-pressed` annonce la puce active. */
export function StatusFilters({ siteId, query, counts }: { siteId: string; query: InventoryQuery; counts: Record<InventoryStatus, number> }) {
  const all = INVENTORY_STATUSES.reduce((sum, s) => sum + counts[s], 0);
  const chip = (label: string, count: number, active: boolean, href: string) => (
    <li key={label}>
      <Link
        href={href}
        aria-pressed={active}
        className={cn(CHIP, active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}
      >
        {label}
        <span className={cn("tabular-nums text-xs", active ? "text-primary-foreground/80" : "text-muted-foreground")}>{formatCount(count)}</span>
      </Link>
    </li>
  );
  return (
    <nav aria-label="Filtrer par statut">
      <ul className="flex flex-wrap gap-2">
        {chip("Tous", all, query.status === null, inventoryHref(siteId, query, { status: null }))}
        {INVENTORY_STATUSES.map((s) => chip(INVENTORY_STATUS_LABELS[s], counts[s], query.status === s, inventoryHref(siteId, query, { status: s })))}
      </ul>
    </nav>
  );
}
