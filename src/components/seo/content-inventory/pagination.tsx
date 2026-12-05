import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { formatCount } from "@/components/seo/ui/format";
import { buttonVariants } from "@/components/ui/button";
import type { InventoryQuery } from "@/lib/seo/content-inventory/list";
import { cn } from "@/lib/utils";
import { inventoryHref, pageLabel } from "./logic";

const DISABLED = "pointer-events-none opacity-50";

/** Pagination côté serveur : « Précédent », « Page x sur y », « Suivant ». */
export function Pagination({ siteId, query, page, pageCount, total }: { siteId: string; query: InventoryQuery; page: number; pageCount: number; total: number }) {
  const prev = page > 1;
  const next = page < pageCount;
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {formatCount(total)} {total > 1 ? "pages" : "page"} · {pageLabel(page, pageCount)}
      </p>
      <div className="flex items-center gap-2">
        <Link
          href={inventoryHref(siteId, query, { page: page - 1 })}
          aria-disabled={!prev}
          tabIndex={prev ? undefined : -1}
          className={cn(buttonVariants({ variant: "outline" }), !prev && DISABLED)}
        >
          <ChevronLeft className="size-4" aria-hidden /> Précédent
        </Link>
        <Link
          href={inventoryHref(siteId, query, { page: page + 1 })}
          aria-disabled={!next}
          tabIndex={next ? undefined : -1}
          className={cn(buttonVariants({ variant: "outline" }), !next && DISABLED)}
        >
          Suivant <ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
    </nav>
  );
}
