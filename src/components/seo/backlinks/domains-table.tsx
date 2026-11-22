"use client";

/** Domaines référents d'un relevé : pagination, tri et recherche côté serveur. */
import { Search } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { formatCount } from "@/components/seo/ui/format";
import type { PagedResult, ReferringDomainRow, SortOrder } from "@/lib/seo/backlinks/types";
import { PAGE_SIZE_DEFAULT } from "@/lib/seo/backlinks/types";
import { ExportButton } from "./export-button";
import { EMPTY_CELL, ErrorBlock, Pager, SafeLink, SkeletonRows, TableFrame, Th, usePageForKey } from "./parts";
import { countryName, domainsUrl, formatAuthority, formatIsoDay, nextSort, type DomainSort } from "./table-logic";
import { useDebounced, useFetched } from "./use-fetched";

const TEXTUAL: readonly DomainSort[] = ["domaine", "premiere-vue"];

export function DomainsTable({ siteId, snapshotId }: { siteId: string; snapshotId: string }) {
  const searchId = useId();
  const [input, setInput] = useState("");
  const q = useDebounced(input.trim(), 300);
  const [sorting, setSorting] = useState<{ sort: DomainSort; order: SortOrder }>({ sort: "rang", order: "desc" });
  const [page, setPage] = usePageForKey(`${snapshotId}|${q}|${sorting.sort}|${sorting.order}`);

  const url = domainsUrl({ siteId, snapshotId, q, sort: sorting.sort, order: sorting.order, page, pageSize: PAGE_SIZE_DEFAULT });
  const { data, loading, error, retry } = useFetched<PagedResult<ReferringDomainRow>>(url);

  const sortProps = (key: DomainSort) => ({
    active: sorting.sort === key,
    order: sorting.order,
    onSort: () => setSorting((s) => nextSort(s, key, TEXTUAL)),
  });

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full min-w-0 sm:w-64">
          <label htmlFor={searchId} className="sr-only">
            Rechercher un domaine référent
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id={searchId} type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Rechercher un domaine…" className="pl-8 pointer-coarse:h-10" />
        </div>
        <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {data ? `${formatCount(data.total)} domaine${data.total > 1 ? "s" : ""} référent${data.total > 1 ? "s" : ""}` : ""}
        </p>
        <ExportButton siteId={siteId} type="domaines" className="ml-auto" />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={retry} />
      ) : (
        <TableFrame caption="Domaines référents du relevé" minWidth="min-w-[34rem]" busy={loading}>
          <thead className="bg-card shadow-[0_1px_0_var(--border)]">
            <tr>
              <Th title="Site qui fait au moins un lien vers le vôtre" {...sortProps("domaine")}>Domaine</Th>
              <Th numeric title="Estimation de la force du domaine référent, de 0 à 100" {...sortProps("rang")}>
                Autorité
              </Th>
              <Th numeric title="Nombre de liens que ce domaine fait vers votre site" {...sortProps("liens")}>
                Liens
              </Th>
              <Th title="Date à laquelle le lien a été repéré pour la première fois" {...sortProps("premiere-vue")}>Première vue</Th>
              <Th title="Pays du domaine référent">Pays</Th>
            </tr>
          </thead>
          <tbody>
            {loading || !data ? (
              <SkeletonRows cols={5} />
            ) : data.items.length === 0 ? (
              <tr className="border-t border-border">
                <td colSpan={5} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  {q ? `Aucun domaine référent ne correspond à « ${q} ».` : "Aucun domaine référent dans ce relevé."}
                </td>
              </tr>
            ) : (
              data.items.map((row) => (
                <tr key={row.domain} className="border-t border-border">
                  <td className="max-w-[14rem] px-3 py-2 font-medium break-all">
                    <SafeLink href={`https://${row.domain}`}>{row.domain}</SafeLink>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatAuthority(row.rank)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCount(row.backlinks)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatIsoDay(row.firstSeen)}</td>
                  <td className="px-3 py-2">{row.country ? countryName(row.country) : EMPTY_CELL}</td>
                </tr>
              ))
            )}
          </tbody>
        </TableFrame>
      )}

      {!error && data ? <Pager total={data.total} page={data.page} pageSize={data.pageSize} shown={data.items.length} onPage={setPage} disabled={loading} /> : null}
    </div>
  );
}
