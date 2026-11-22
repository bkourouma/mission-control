"use client";

/** Liens entrants d'un relevé : pagination, tri, recherche et filtre dofollow côté serveur. */
import { Search } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatCount } from "@/components/seo/ui/format";
import type { BacklinkRow, PagedResult, SortOrder } from "@/lib/seo/backlinks/types";
import { PAGE_SIZE_DEFAULT } from "@/lib/seo/backlinks/types";
import { ExportButton } from "./export-button";
import { ErrorBlock, Pager, SafeLink, SkeletonRows, TableFrame, Th, usePageForKey } from "./parts";
import { anchorText, formatAuthority, formatIsoDay, linksUrl, nextSort, truncateUrl, type DofollowFilter, type LinkSort } from "./table-logic";
import { useDebounced, useFetched } from "./use-fetched";

const TEXTUAL: readonly LinkSort[] = ["source", "premiere-vue"];

export function LinksTable({ siteId, snapshotId }: { siteId: string; snapshotId: string }) {
  const searchId = useId();
  const filterId = useId();
  const [input, setInput] = useState("");
  const q = useDebounced(input.trim(), 300);
  const [dofollow, setDofollow] = useState<DofollowFilter>("tous");
  const [sorting, setSorting] = useState<{ sort: LinkSort; order: SortOrder }>({ sort: "rang", order: "desc" });
  const [page, setPage] = usePageForKey(`${snapshotId}|${q}|${dofollow}|${sorting.sort}|${sorting.order}`);

  const url = linksUrl({ siteId, snapshotId, q, dofollow, sort: sorting.sort, order: sorting.order, page, pageSize: PAGE_SIZE_DEFAULT });
  const { data, loading, error, retry } = useFetched<PagedResult<BacklinkRow>>(url);

  const sortProps = (key: LinkSort) => ({
    active: sorting.sort === key,
    order: sorting.order,
    onSort: () => setSorting((s) => nextSort(s, key, TEXTUAL)),
  });

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full min-w-0 sm:w-64">
          <label htmlFor={searchId} className="sr-only">
            Rechercher dans les liens (source, cible ou ancre)
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input id={searchId} type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Rechercher un lien…" className="pl-8 pointer-coarse:h-10" />
        </div>
        <label htmlFor={filterId} className="sr-only">
          Filtrer par type de lien
        </label>
        <NativeSelect id={filterId} value={dofollow} onChange={(e) => setDofollow(e.target.value as DofollowFilter)} className="w-auto">
          <option value="tous">Tous les liens</option>
          <option value="oui">Dofollow</option>
          <option value="non">Nofollow</option>
        </NativeSelect>
        <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {data ? `${formatCount(data.total)} lien${data.total > 1 ? "s" : ""}` : ""}
        </p>
        <ExportButton siteId={siteId} type="liens" className="ml-auto" />
      </div>

      {error ? (
        <ErrorBlock message={error} onRetry={retry} />
      ) : (
        <TableFrame caption="Liens entrants du relevé" minWidth="min-w-[52rem]" busy={loading}>
          <thead className="bg-card shadow-[0_1px_0_var(--border)]">
            <tr>
              <Th title="Page qui contient le lien vers votre site" {...sortProps("source")}>Page source</Th>
              <Th title="Page de votre site vers laquelle pointe le lien">Page cible</Th>
              <Th title="Texte cliquable du lien, tel qu'il apparaît sur la page source">Ancre</Th>
              <Th title="Oui : le lien transmet de l'autorité. Non (nofollow) : il demande aux moteurs de ne pas la transmettre">Dofollow</Th>
              <Th numeric title="Estimation de la force du site qui fait le lien, de 0 à 100" {...sortProps("rang")}>
                Autorité source
              </Th>
              <Th title="Date à laquelle le lien a été repéré pour la première fois" {...sortProps("premiere-vue")}>Première vue</Th>
            </tr>
          </thead>
          <tbody>
            {loading || !data ? (
              <SkeletonRows cols={6} />
            ) : data.items.length === 0 ? (
              <tr className="border-t border-border">
                <td colSpan={6} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  {q || dofollow !== "tous" ? "Aucun lien ne correspond à ces critères." : "Aucun lien dans ce relevé."}
                </td>
              </tr>
            ) : (
              data.items.map((row, i) => (
                <tr key={`${row.urlFrom}|${row.urlTo}|${i}`} className="border-t border-border align-top">
                  <td className="max-w-[16rem] px-3 py-2">
                    <p className="font-medium break-all">{row.domainFrom || "—"}</p>
                    <SafeLink href={row.urlFrom} className="block text-xs break-all text-muted-foreground" title={row.urlFrom}>
                      {truncateUrl(row.urlFrom, 60)}
                    </SafeLink>
                  </td>
                  <td className="max-w-[14rem] px-3 py-2 text-xs">
                    <SafeLink href={row.urlTo} className="break-all" title={row.urlTo}>
                      {truncateUrl(row.urlTo, 50)}
                    </SafeLink>
                  </td>
                  <td className={`max-w-[14rem] px-3 py-2 break-words ${row.anchor ? "" : "text-muted-foreground italic"}`}>{anchorText(row.anchor)}</td>
                  <td className="px-3 py-2">{row.dofollow ? "Oui" : "Non"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatAuthority(row.domainRank)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatIsoDay(row.firstSeen)}</td>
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
