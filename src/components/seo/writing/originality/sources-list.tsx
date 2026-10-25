import Link from "next/link";
import type { OriginalityReport } from "@/lib/seo/originality/types";
import { safeExternalUrl, siteDocumentHref, sourceLabel, summarizeSources } from "./logic";

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Sources dont des passages sont repris, triées par ampleur ; liens externes uniquement si l'URL est sûre. */
export function SourcesList({ report, siteId }: { report: OriginalityReport; siteId: string }) {
  const summaries = summarizeSources(report);
  if (summaries.length === 0) {
    return (
      <p className="break-words text-sm text-muted-foreground">
        Aucune correspondance trouvée dans les {report.sourcesCompared} sources comparées.
      </p>
    );
  }
  return (
    <section aria-labelledby="originality-sources-title" className="min-w-0 space-y-2">
      <h3 id="originality-sources-title" className="text-sm font-medium">
        Sources avec correspondances ({summaries.length} sur {report.sourcesCompared} comparées)
      </h3>
      <ul className="space-y-2">
        {summaries.map(({ source, passageCount, copiedWords, paraphraseCount }) => {
          const label = sourceLabel(source);
          const external = source.kind === "COMPETITOR" ? safeExternalUrl(source.url) : null;
          const internal = source.kind === "SITE_DOCUMENT" && source.documentId ? siteDocumentHref(siteId, source.documentId) : null;
          const linkClass = "break-words underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";
          return (
            <li key={source.id} className="min-w-0 rounded-lg border border-border bg-card px-3 py-2 text-sm">
              <p className="min-w-0 font-medium">
                {external ? (
                  <a href={external} target="_blank" rel="noopener noreferrer" className={linkClass}>
                    {label}
                  </a>
                ) : internal ? (
                  <Link href={internal} className={linkClass}>
                    {label}
                  </Link>
                ) : (
                  <span className="break-words">{label}</span>
                )}
              </p>
              <p className="break-words text-xs text-muted-foreground">
                {[
                  ...(passageCount > 0 || paraphraseCount === 0
                    ? [plural(passageCount, "passage", "passages"), plural(copiedWords, "mot repris", "mots repris")]
                    : []),
                  ...(paraphraseCount > 0 ? [plural(paraphraseCount, "reformulation probable", "reformulations probables")] : []),
                ].join(" · ")}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
