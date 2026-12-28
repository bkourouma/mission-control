import { pagePath } from "@/components/seo/search-console/logic";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, formatPosition } from "@/components/seo/ui/format";
import type { GscDimensionResult } from "@/lib/seo/gsc-queries-types";

/**
 * Les premières lignes d'une dimension (pages ou requêtes) : clics, impressions, position et, avec comparaison,
 * variation des clics. Compact : sur téléphone, impressions et position sont masquées (le détail est dans Search Console).
 */
export function OverviewTopList({ result, compare, emptyLabel }: { result: GscDimensionResult; compare: boolean; emptyLabel: string }) {
  const isPage = result.dimension === "page";
  if (result.rows.length === 0) {
    return <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <div className="min-w-0 space-y-2">
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">{isPage ? "Meilleures pages" : "Meilleures requêtes"} de la période, par clics</caption>
      <thead>
        <tr className="border-b border-border text-xs text-muted-foreground">
          <th scope="col" className="py-1.5 pr-2 text-left font-medium">
            {isPage ? "Page" : "Requête"}
          </th>
          <th scope="col" className="w-14 py-1.5 text-right font-medium">
            Clics
          </th>
          <th scope="col" className="hidden w-20 py-1.5 text-right font-medium sm:table-cell">
            Impr.
          </th>
          <th scope="col" className="hidden w-12 py-1.5 text-right font-medium sm:table-cell" title="Position moyenne">
            Pos.
          </th>
          {compare && (
            <th scope="col" className="w-[4.75rem] py-1.5 pl-2 text-right font-medium" title="Variation des clics par rapport à la période précédente">
              Évolution
            </th>
          )}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {result.rows.map((row) => (
          <tr key={row.key}>
            <td className="py-2 pr-2">
              <span className="line-clamp-2 wrap-anywhere" title={row.key}>
                {isPage ? pagePath(row.key) : row.key}
              </span>
            </td>
            <td className="py-2 text-right tabular-nums">{formatCount(row.clicks)}</td>
            <td className="hidden py-2 text-right tabular-nums text-muted-foreground sm:table-cell">{formatCount(row.impressions, { compact: true })}</td>
            <td className="hidden py-2 text-right tabular-nums text-muted-foreground sm:table-cell">{formatPosition(row.position, 1)}</td>
            {compare && (
              <td className="py-2 pl-2 text-right">
                <DeltaBadge change={row.clicksChange} showArrow={false} />
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
    <p className="type-caption hidden text-muted-foreground sm:block">Impr. : affichages dans Google. Pos. : place moyenne (plus petit = mieux).</p>
    </div>
  );
}
