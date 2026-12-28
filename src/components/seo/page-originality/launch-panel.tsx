import { Loader2, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PAGE_SCAN_MAX_PAGES, PAGE_SCAN_MAX_SCANS } from "@/lib/seo/page-originality/types";

/** Bloc de lancement : explique ce que fait l'analyse (gratuite, sans concurrents) avant le bouton. */
export function LaunchPanel({
  canStart,
  starting,
  hasPreviousScan,
  onStart,
}: {
  canStart: boolean;
  starting: boolean;
  hasPreviousScan: boolean;
  onStart: () => void;
}) {
  const explanation = (
    <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
      <li>Lit jusqu&apos;à {PAGE_SCAN_MAX_PAGES} pages de votre site, celles du dernier audit ou, à défaut, du sitemap.</li>
      <li>Compare ces pages entre elles et aux textes de votre éditeur pour repérer les contenus dupliqués.</li>
      <li>Sans concurrents, sans intelligence artificielle : l&apos;analyse est gratuite et prend quelques minutes.</li>
      <li>Une seule analyse à la fois ; les résultats des {PAGE_SCAN_MAX_SCANS} dernières analyses sont conservés.</li>
    </ul>
  );
  const button = (
    <Button type="button" variant={hasPreviousScan ? "outline" : "default"} onClick={onStart} disabled={!canStart || starting} className="w-full sm:w-auto">
      {starting ? <Loader2 className="size-4 animate-spin" aria-hidden /> : hasPreviousScan ? <RotateCcw className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
      {starting ? "Lancement…" : hasPreviousScan ? "Relancer l'analyse" : "Analyser les pages publiées"}
    </Button>
  );

  // Une fois des résultats affichés, le lancement devient discret : l'explication se déplie.
  if (hasPreviousScan) {
    return (
      <section aria-labelledby="launch-title" className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <h2 id="launch-title" className="sr-only">
          Analyser les pages publiées
        </h2>
        <details className="min-w-0 flex-1">
          <summary className="flex min-h-11 cursor-pointer items-center rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">Comment fonctionne l&apos;analyse ?</summary>
          {explanation}
        </details>
        {button}
      </section>
    );
  }

  return (
    <section aria-labelledby="launch-title" className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4">
      <h2 id="launch-title" className="text-base font-semibold">
        Analyser les pages publiées
      </h2>
      {explanation}
      {button}
    </section>
  );
}
