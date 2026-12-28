"use client";

/** Nouveaux et perdus entre les deux derniers relevés : compteurs cliquables, puis liste paginée. */
import { AlertTriangle } from "lucide-react";
import { useState } from "react";
import { formatCount } from "@/components/seo/ui/format";
import type { BacklinkRow, BacklinksDiffCounts, PagedResult, ReferringDomainRow } from "@/lib/seo/backlinks/types";
import { PAGE_SIZE_DEFAULT } from "@/lib/seo/backlinks/types";
import { cn } from "@/lib/utils";
import { ExportButton } from "./export-button";
import { EMPTY_CELL, ErrorBlock, HIDE_ON_MOBILE, Pager, SafeLink, SkeletonRows, TableFrame, Th, usePageForKey } from "./parts";
import {
  DIFF_APPROXIMATE_WARNING,
  DIFF_NEEDS_TWO_MESSAGE,
  DIFF_TABS,
  anchorText,
  countryName,
  diffCount,
  diffUrl,
  formatAuthority,
  formatIsoDay,
  truncateUrl,
} from "./table-logic";
import { useFetched } from "./use-fetched";

export function DiffPanel({ siteId, diff }: { siteId: string; diff: BacklinksDiffCounts | null }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const tab = DIFF_TABS[activeIndex];
  const activeCount = diff ? diffCount(diff, tab) : 0;
  const [page, setPage] = usePageForKey(`${tab.genre}|${tab.direction}|${diff?.previousDate ?? ""}`);

  const url = diff && activeCount > 0 ? diffUrl({ siteId, genre: tab.genre, direction: tab.direction, page, pageSize: PAGE_SIZE_DEFAULT }) : null;
  const { data, loading, error, retry } = useFetched<PagedResult<BacklinkRow | ReferringDomainRow>>(url);

  if (!diff) {
    return <p className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{DIFF_NEEDS_TWO_MESSAGE}</p>;
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Comparaison avec le relevé du {formatIsoDay(diff.previousDate)}.</p>
        <ExportButton siteId={siteId} type="nouveaux-perdus" />
      </div>

      {diff.approximate ? (
        <p role="note" className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <span>{DIFF_APPROXIMATE_WARNING}</span>
        </p>
      ) : null}

      <div role="group" aria-label="Type de changement à afficher" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {DIFF_TABS.map((t, i) => {
          const pressed = i === activeIndex;
          return (
            <button
              key={t.label}
              type="button"
              aria-pressed={pressed}
              onClick={() => setActiveIndex(i)}
              className={cn(
                "rounded-xl border bg-card px-4 py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-14",
                pressed ? "border-ring ring-1 ring-ring/50" : "border-border",
              )}
            >
              <span className="block text-xs text-muted-foreground">{t.label}</span>
              <span className={cn("block text-2xl font-semibold tabular-nums", t.direction === "perdus" ? "text-destructive" : "text-success")}>
                {t.direction === "perdus" ? "−" : "+"}
                {formatCount(diffCount(diff, t))}
              </span>
            </button>
          );
        })}
      </div>

      <section aria-label={tab.label} className="flex flex-col gap-3">
        <h3 className="text-sm font-medium">{tab.label}</h3>
        {activeCount === 0 ? (
          <p className="rounded-xl border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">Rien à signaler pour cette catégorie.</p>
        ) : error ? (
          <ErrorBlock message={error} onRetry={retry} />
        ) : tab.genre === "liens" ? (
          <TableFrame caption={tab.label} minWidth="md:min-w-[44rem]" busy={loading}>
            <thead className="bg-card shadow-[0_1px_0_var(--border)]">
              <tr>
                <Th title="Page qui contient le lien vers votre site">Page source</Th>
                <Th className={HIDE_ON_MOBILE} title="Page de votre site vers laquelle pointe le lien">Page cible</Th>
                <Th className={HIDE_ON_MOBILE} title="Texte cliquable du lien">Ancre</Th>
                <Th className={HIDE_ON_MOBILE} title="Oui : le lien transmet de l'autorité. Non (nofollow) : il demande aux moteurs de ne pas la transmettre">Dofollow</Th>
                <Th numeric title="Estimation de la force du site qui fait le lien, de 0 à 100">Autorité source</Th>
              </tr>
            </thead>
            <tbody>
              {loading || !data ? (
                <SkeletonRows cols={5} />
              ) : (
                (data.items as BacklinkRow[]).map((row, i) => (
                  <tr key={`${row.urlFrom}|${row.urlTo}|${i}`} className="border-t border-border align-top">
                    <td className="max-w-[16rem] px-3 py-2">
                      <p className="font-medium break-all">{row.domainFrom || "—"}</p>
                      <SafeLink href={row.urlFrom} className="block text-xs break-all text-muted-foreground" title={row.urlFrom}>
                        {truncateUrl(row.urlFrom, 60)}
                      </SafeLink>
                    </td>
                    <td className={`max-w-[14rem] px-3 py-2 text-xs ${HIDE_ON_MOBILE}`}>
                      <SafeLink href={row.urlTo} className="break-all" title={row.urlTo}>
                        {truncateUrl(row.urlTo, 50)}
                      </SafeLink>
                    </td>
                    <td className={cn("max-w-[14rem] px-3 py-2 break-words", HIDE_ON_MOBILE, !row.anchor && "text-muted-foreground italic")}>{anchorText(row.anchor)}</td>
                    <td className={cn("px-3 py-2", HIDE_ON_MOBILE)}>{row.dofollow ? "Oui" : "Non"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatAuthority(row.domainRank)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </TableFrame>
        ) : (
          <TableFrame caption={tab.label} minWidth="md:min-w-[32rem]" busy={loading}>
            <thead className="bg-card shadow-[0_1px_0_var(--border)]">
              <tr>
                <Th>Domaine</Th>
                <Th numeric title="Estimation de la force du domaine référent, de 0 à 100">Autorité</Th>
                <Th numeric title="Nombre de liens que ce domaine fait vers votre site">Liens</Th>
                <Th className={HIDE_ON_MOBILE} title="Date à laquelle le lien a été repéré pour la première fois">Première vue</Th>
                <Th className={HIDE_ON_MOBILE}>Pays</Th>
              </tr>
            </thead>
            <tbody>
              {loading || !data ? (
                <SkeletonRows cols={5} />
              ) : (
                (data.items as ReferringDomainRow[]).map((row) => (
                  <tr key={row.domain} className="border-t border-border">
                    <td className="max-w-[14rem] px-3 py-2 font-medium break-all">
                      <SafeLink href={`https://${row.domain}`}>{row.domain}</SafeLink>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatAuthority(row.rank)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatCount(row.backlinks)}</td>
                    <td className={cn("px-3 py-2 whitespace-nowrap", HIDE_ON_MOBILE)}>{formatIsoDay(row.firstSeen)}</td>
                    <td className={cn("px-3 py-2", HIDE_ON_MOBILE)}>{row.country ? countryName(row.country) : EMPTY_CELL}</td>
                  </tr>
                ))
              )}
            </tbody>
          </TableFrame>
        )}
        {activeCount > 0 && !error && data ? (
          <Pager total={data.total} page={data.page} pageSize={data.pageSize} shown={data.items.length} onPage={setPage} disabled={loading} />
        ) : null}
      </section>
    </div>
  );
}
