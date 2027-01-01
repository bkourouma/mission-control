import Link from "next/link";
import { formatCount } from "@/components/seo/ui/format";
import { ScrollRow } from "@/components/ui/scroll-row";
import type { InventoryQuery } from "@/lib/seo/content-inventory/list";
import { INVENTORY_STATUSES, INVENTORY_STATUS_LABELS, type InventoryStatus } from "@/lib/seo/content-inventory/types";
import { cn } from "@/lib/utils";
import { inventoryHref } from "./logic";

const CHIP = "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11";

/** Puces de filtre par statut, avec le nombre de pages (recherche appliquée). `aria-current` annonce la puce active. */
export function StatusFilters({ siteId, query, counts }: { siteId: string; query: InventoryQuery; counts: Record<InventoryStatus, number> }) {
  const all = INVENTORY_STATUSES.reduce((sum, s) => sum + counts[s], 0);
  const chip = (label: string, count: number, active: boolean, href: string) => (
    <Link key={label} href={href} aria-current={active ? "true" : undefined} className={cn(CHIP, active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted")}>
      {label}
      <span className={cn("text-xs tabular-nums", active ? "text-primary-foreground" : "text-muted-foreground")}>{formatCount(count)}</span>
    </Link>
  );
  return (
    <nav aria-label="Filtrer par statut">
      <ScrollRow contentClassName="gap-2 items-center lg:w-full lg:flex-wrap">
        {chip("Tous", all, query.status === null, inventoryHref(siteId, query, { status: null }))}
        {INVENTORY_STATUSES.map((s) => chip(INVENTORY_STATUS_LABELS[s], counts[s], query.status === s, inventoryHref(siteId, query, { status: s })))}
      </ScrollRow>
    </nav>
  );
}
