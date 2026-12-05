import { Info } from "lucide-react";
import Link from "next/link";
import type { InventorySources } from "@/lib/seo/content-inventory/types";
import { sourceNotices } from "./logic";

/** Un message par source absente. Non bloquant : le tableau reste affiché avec ce qui est disponible. */
export function SourceNotices({ siteId, sources }: { siteId: string; sources: InventorySources & { gscProperty: boolean; ga4Property: boolean } }) {
  const notices = sourceNotices(siteId, sources);
  if (notices.length === 0) return null;
  return (
    <ul aria-label="Sources de données manquantes" className="space-y-2">
      {notices.map((n) => (
        <li key={n.key} className="flex items-start gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p className="min-w-0">
            {n.text}
            {n.link ? (
              <>
                {" "}
                <Link href={n.link.href} className="rounded-sm font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/60">
                  {n.link.label}
                </Link>
              </>
            ) : null}
          </p>
        </li>
      ))}
    </ul>
  );
}
