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

  const content = (
    <>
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
    </>
  );

  return (
    <section aria-label="Mots-clés hérités" className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-4">
      {orphans.attachable === 0 && !report ? (
        <details>
          <summary className="cursor-pointer py-1 text-sm text-muted-foreground pointer-coarse:py-2.5">Anciens mots-clés sans site : aucun à rattacher ici</summary>
          <div className="mt-2 space-y-2">{content}</div>
        </details>
      ) : (
        <div className="space-y-2">{content}</div>
      )}
    </section>
  );
}
