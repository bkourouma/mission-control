"use client";

/** Liens entrants d'un relevé : pagination, tri, recherche et filtre dofollow côté serveur. */
import { Search } from "lucide-react";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { formatCount } from "@/components/seo/ui/format";
import type { BacklinkView, PagedResult, SortOrder } from "@/lib/seo/backlinks/types";
import { PAGE_SIZE_DEFAULT } from "@/lib/seo/backlinks/types";
import { DisavowAddDialog } from "./disavow-add-dialog";
import { isInDisavow, type DisavowTarget } from "./disavow-logic";
import { ExportButton } from "./export-button";
import { ErrorBlock, HIDE_ON_MOBILE, Pager, SafeLink, SkeletonRows, TableFrame, Th, usePageForKey } from "./parts";
import { anchorText, formatAuthority, formatIsoDay, linksUrl, nextSort, nextSpamAvailable, truncateUrl, type DofollowFilter, type LinkSort } from "./table-logic";
import { DisavowPageLink, DisavowRowAction, SpamCell, SpamFilterToggle, SpamNote } from "./spam-parts";
import { useDisavow } from "./use-disavow";
import { useDebounced, useFetched } from "./use-fetched";

const TEXTUAL: readonly LinkSort[] = ["source", "premiere-vue"];

export function LinksTable({ siteId, snapshotId }: { siteId: string; snapshotId: string }) {
  const searchId = useId();
  const filterId = useId();
  const [input, setInput] = useState("");
  const q = useDebounced(input.trim(), 300);
  const [dofollow, setDofollow] = useState<DofollowFilter>("tous");
  const [sorting, setSorting] = useState<{ sort: LinkSort; order: SortOrder }>({ sort: "rang", order: "desc" });
  const [watchChoice, setWatch] = useState(false);
  // Sans aucun score dans le relevé, le filtre et le tri par score ne restent pas appliqués en silence.
  const [spamShown, setSpamShown] = useState(false);
  const watch = watchChoice && spamShown;
  const sortState = sorting.sort === "spam" && !spamShown ? { sort: "rang" as const, order: "desc" as const } : sorting;
  const [page, setPage] = usePageForKey(`${snapshotId}|${q}|${dofollow}|${watch}|${sortState.sort}|${sortState.order}`);
  const [addTarget, setAddTarget] = useState<DisavowTarget | null>(null);
  const disavow = useDisavow(siteId);

  const url = linksUrl({ siteId, snapshotId, q, dofollow, sort: sortState.sort, order: sortState.order, page, pageSize: PAGE_SIZE_DEFAULT, watch });
  const { data, loading, error, retry } = useFetched<PagedResult<BacklinkView>>(url);

  // Dernière valeur connue (faux tant qu'aucune réponse) : pas de réapparition de la colonne pendant un rechargement.
  const spamOn = nextSpamAvailable(spamShown, data);
  if (spamOn !== spamShown) setSpamShown(spamOn);
  if (!spamOn && data && watchChoice) setWatch(false);
  const cols = spamOn ? 8 : 7;

  const sortProps = (key: LinkSort) => ({
    active: sortState.sort === key,
    order: sortState.order,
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
          <Input id={searchId} type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Rechercher un lien…" className="pl-8" />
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
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <DisavowPageLink siteId={siteId} />
          <ExportButton siteId={siteId} type="liens" />
        </div>
      </div>
      {spamOn ? <SpamFilterToggle checked={watch} onChange={setWatch} /> : null}

      {error ? (
        <ErrorBlock message={error} onRetry={retry} />
      ) : (
        <TableFrame caption="Liens entrants du relevé" minWidth="md:min-w-[64rem]" busy={loading} stickyAction>
          <thead className="bg-card shadow-[0_1px_0_var(--border)]">
            <tr>
              <Th title="Page qui contient le lien vers votre site" {...sortProps("source")}>Page source</Th>
              <Th className={HIDE_ON_MOBILE} title="Page de votre site vers laquelle pointe le lien">Page cible</Th>
              <Th className={HIDE_ON_MOBILE} title="Texte cliquable du lien, tel qu'il apparaît sur la page source">Ancre</Th>
              <Th className={HIDE_ON_MOBILE} title="Oui : le lien transmet de l'autorité. Non (nofollow) : il demande aux moteurs de ne pas la transmettre">Dofollow</Th>
              <Th numeric title="Estimation de la force du site qui fait le lien, de 0 à 100" {...sortProps("rang")}>
                Autorité source
              </Th>
              <Th className={HIDE_ON_MOBILE} title="Date à laquelle le lien a été repéré pour la première fois" {...sortProps("premiere-vue")}>Première vue</Th>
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
                  {q || watch || dofollow !== "tous" ? "Aucun lien ne correspond à ces critères." : "Aucun lien dans ce relevé."}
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
                  <td className={`max-w-[14rem] px-3 py-2 text-xs ${HIDE_ON_MOBILE}`}>
                    <SafeLink href={row.urlTo} className="break-all" title={row.urlTo}>
                      {truncateUrl(row.urlTo, 50)}
                    </SafeLink>
                  </td>
                  <td className={`max-w-[14rem] px-3 py-2 break-words ${HIDE_ON_MOBILE} ${row.anchor ? "" : "text-muted-foreground italic"}`}>{anchorText(row.anchor)}</td>
                  <td className={`px-3 py-2 ${HIDE_ON_MOBILE}`}>{row.dofollow ? "Oui" : "Non"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatAuthority(row.domainRank)}</td>
                  <td className={`px-3 py-2 whitespace-nowrap ${HIDE_ON_MOBILE}`}>{formatIsoDay(row.firstSeen)}</td>
                  {spamOn ? (
                    <td className="px-3 py-2 text-right">
                      <SpamCell score={row.spamScore} />
                    </td>
                  ) : null}
                  <td className="px-3 py-2 text-right">
                    <DisavowRowAction
                      inList={isInDisavow(disavow.index, { kind: "link", url: row.urlFrom, domain: row.domainFrom })}
                      target={{ kind: "link", url: row.urlFrom, domain: row.domainFrom }}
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
