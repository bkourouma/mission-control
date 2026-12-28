"use client";

/** Domaines référents d'un relevé : pagination, tri et recherche côté serveur. */
import { Search } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { formatCount } from "@/components/seo/ui/format";
import type { PagedResult, ReferringDomainView, SortOrder } from "@/lib/seo/backlinks/types";
import { PAGE_SIZE_DEFAULT } from "@/lib/seo/backlinks/types";
import { DisavowAddDialog } from "./disavow-add-dialog";
import { isInDisavow, type DisavowTarget } from "./disavow-logic";
import { ExportButton } from "./export-button";
import { EMPTY_CELL, ErrorBlock, HIDE_ON_MOBILE, Pager, SafeLink, SkeletonRows, TableFrame, Th, usePageForKey } from "./parts";
import { countryName, domainsUrl, formatAuthority, formatIsoDay, nextSort, nextSpamAvailable, type DomainSort } from "./table-logic";
import { DisavowPageLink, DisavowRowAction, SpamCell, SpamFilterToggle, SpamNote } from "./spam-parts";
import { useDisavow } from "./use-disavow";
import { useDebounced, useFetched } from "./use-fetched";

const TEXTUAL: readonly DomainSort[] = ["domaine", "premiere-vue"];

export function DomainsTable({ siteId, snapshotId }: { siteId: string; snapshotId: string }) {
  const searchId = useId();
  const [input, setInput] = useState("");
  const q = useDebounced(input.trim(), 300);
  const [sorting, setSorting] = useState<{ sort: DomainSort; order: SortOrder }>({ sort: "rang", order: "desc" });
  const [watchChoice, setWatch] = useState(false);
  // Sans aucun score dans le relevé, le filtre et le tri par score ne restent pas appliqués en silence.
  const [spamShown, setSpamShown] = useState(false);
  const watch = watchChoice && spamShown;
  const sortState = sorting.sort === "spam" && !spamShown ? { sort: "rang" as const, order: "desc" as const } : sorting;
  const [page, setPage] = usePageForKey(`${snapshotId}|${q}|${watch}|${sortState.sort}|${sortState.order}`);
  const [addTarget, setAddTarget] = useState<DisavowTarget | null>(null);
  const disavow = useDisavow(siteId);

  const url = domainsUrl({ siteId, snapshotId, q, sort: sortState.sort, order: sortState.order, page, pageSize: PAGE_SIZE_DEFAULT, watch });
  const { data, loading, error, retry } = useFetched<PagedResult<ReferringDomainView>>(url);

  // Dernière valeur connue (faux tant qu'aucune réponse) : pas de réapparition de la colonne pendant un rechargement.
  const spamOn = nextSpamAvailable(spamShown, data);
  if (spamOn !== spamShown) setSpamShown(spamOn);
  if (!spamOn && data && watchChoice) setWatch(false);
  const cols = spamOn ? 7 : 6;

  const sortProps = (key: DomainSort) => ({
    active: sortState.sort === key,
    order: sortState.order,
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
          <Input id={searchId} type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Rechercher un domaine…" className="pl-8" />
        </div>
        <p className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {data ? `${formatCount(data.total)} domaine${data.total > 1 ? "s" : ""} référent${data.total > 1 ? "s" : ""}` : ""}
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <DisavowPageLink siteId={siteId} />
          <ExportButton siteId={siteId} type="domaines" />
        </div>
      </div>
      {spamOn ? <SpamFilterToggle checked={watch} onChange={setWatch} /> : null}

      {error ? (
        <ErrorBlock message={error} onRetry={retry} />
      ) : (
        <TableFrame caption="Domaines référents du relevé" minWidth="md:min-w-[44rem]" busy={loading} stickyAction>
          <thead className="bg-card shadow-[0_1px_0_var(--border)]">
            <tr>
              <Th title="Site qui fait au moins un lien vers le vôtre" {...sortProps("domaine")}>Domaine</Th>
              <Th numeric title="Estimation de la force du domaine référent, de 0 à 100" {...sortProps("rang")}>
                Autorité
              </Th>
              <Th numeric title="Nombre de liens que ce domaine fait vers votre site" {...sortProps("liens")}>
                Liens
              </Th>
              <Th className={HIDE_ON_MOBILE} title="Date à laquelle le lien a été repéré pour la première fois" {...sortProps("premiere-vue")}>Première vue</Th>
              <Th className={HIDE_ON_MOBILE} title="Pays du domaine référent">Pays</Th>
              {spamOn ? (
                <Th numeric title="Score de spam de 0 à 100 : estimation du fournisseur DataForSEO, pas une mesure de Google" {...sortProps("spam")}>
                  Score de spam
                </Th>
              ) : null}
              <Th className="relative">
                <span className="sr-only">Désaveu</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {loading || !data ? (
              <SkeletonRows cols={cols} />
            ) : data.items.length === 0 ? (
              <tr className="border-t border-border">
                <td colSpan={cols} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  {q || watch ? "Aucun domaine référent ne correspond à ces critères." : "Aucun domaine référent dans ce relevé."}
                </td>
              </tr>
            ) : (
              data.items.map((row) => (
                <tr key={row.domain} className="border-t border-border">
                  <td className="max-w-[14rem] px-3 py-2 font-medium wrap-anywhere">
                    <SafeLink href={`https://${row.domain}`}>{row.domain}</SafeLink>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatAuthority(row.rank)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatCount(row.backlinks)}</td>
                  <td className={`px-3 py-2 whitespace-nowrap ${HIDE_ON_MOBILE}`}>{formatIsoDay(row.firstSeen)}</td>
                  <td className={`px-3 py-2 ${HIDE_ON_MOBILE}`}>{row.country ? countryName(row.country) : EMPTY_CELL}</td>
                  {spamOn ? (
                    <td className="px-3 py-2 text-right">
                      <SpamCell score={row.spamScore} />
                    </td>
                  ) : null}
                  <td className="px-3 py-2 text-right">
                    <DisavowRowAction
                      inList={isInDisavow(disavow.index, { kind: "domain", domain: row.domain })}
                      target={{ kind: "domain", domain: row.domain }}
                      onAdd={setAddTarget}
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </TableFrame>
      )}

      {spamOn ? <SpamNote /> : null}
      <DisavowAddDialog siteId={siteId} target={addTarget} onClose={() => setAddTarget(null)} onAdded={disavow.added} />

      {!error && data ? <Pager total={data.total} page={data.page} pageSize={data.pageSize} shown={data.items.length} onPage={setPage} disabled={loading} /> : null}
    </div>
  );
}
