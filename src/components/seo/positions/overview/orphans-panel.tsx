"use client";

import { Link2, Loader2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { AdoptReport } from "@/lib/seo/site-keywords";
import { adoptOrphans } from "./keywords-api";
import { adoptHeadline, attachableHeadline, orphansTotalLine } from "./keywords-report";
import { useKeywordRunner } from "./use-keyword-runner";

/**
 * Bandeau des mots-clés hérités (sans site) : d'abord le nombre que CE site peut reprendre, puis le total global, bouton « Rattacher à ce site »
 * et rapport du serveur (rattachés, ignorés, au-delà du plafond). Masqué quand il n'y a plus d'orphelin et qu'aucun rapport n'est à lire.
 */
export function OrphansPanel({ siteId, orphans, maxKeywords }: { siteId: string; orphans: { count: number; attachable: number }; maxKeywords?: number }) {
  const { busy, exec } = useKeywordRunner();
  const [report, setReport] = useState<AdoptReport | null>(null);
  if (orphans.count === 0 && !report) return null;

  async function attach() {
    const result = await exec("adopt", () => adoptOrphans(siteId), (r) => adoptHeadline(r, maxKeywords));
    if (result.ok) setReport(result.value);
  }

  return (
    <section aria-label="Mots-clés hérités" className="min-w-0 space-y-2 rounded-xl border border-border bg-card p-3 sm:p-4">
      {orphans.count > 0 ? (
        <>
          <p className="text-sm font-medium">{attachableHeadline(orphans.attachable)}</p>
          <p className="text-xs text-muted-foreground">{orphansTotalLine(orphans.count, orphans.attachable)}</p>
          <Button type="button" variant="outline" disabled={busy !== null || orphans.attachable === 0} onClick={() => void attach()}>
            {busy === "adopt" ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Link2 data-icon="inline-start" />} Rattacher à ce site
          </Button>
        </>
      ) : null}
      {report ? (
        <p className="text-sm" role="status">
          Rattachement : {adoptHeadline(report, maxKeywords)}
        </p>
      ) : null}
    </section>
  );
}
