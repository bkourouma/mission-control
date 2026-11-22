"use client";

import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { InfoTip } from "@/components/seo/ui/info-tip";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { PageDuplicate, PageOriginalityItem } from "@/lib/seo/page-originality/types";
import { cn } from "@/lib/utils";
import {
  applyView,
  DEFAULT_VIEW,
  duplicateHref,
  duplicatesLabel,
  formatCount,
  formatRatio,
  itemLevel,
  LEVEL_FILTER_OPTIONS,
  LEVEL_LABELS,
  levelBadgeClasses,
  SORT_OPTIONS,
  type LevelFilter,
  type SortKey,
  type SortOrder,
  type ViewOptions,
} from "./logic";

const LINK_CLASS = "inline-flex min-h-11 max-w-full items-center gap-1 break-all rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function ScoreBadge({ item }: { item: PageOriginalityItem }) {
  const level = itemLevel(item);
  if (item.readError || item.score === null || !level) {
    return <span className="inline-flex items-center rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">Illisible</span>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="text-base font-semibold tabular-nums">{Math.round(item.score)}/100</span>
      <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", levelBadgeClasses(level))}>{LEVEL_LABELS[level]}</span>
    </span>
  );
}

function DuplicateRow({ siteId, d }: { siteId: string; d: PageDuplicate }) {
  const link = duplicateHref(siteId, d);
  const kindLabel = d.kind === "PAGE" ? "Page du site" : "Texte de l'éditeur";
  return (
    <li className="space-y-0.5 py-2 text-sm">
      {link ? (
        link.external ? (
          <a href={link.href} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            <span className="break-words">{d.label}</span>
            <ExternalLink className="size-3.5 shrink-0" aria-hidden />
            <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
          </a>
        ) : (
          <Link href={link.href} className={LINK_CLASS}>
            <span className="break-words">{d.label}</span>
          </Link>
        )
      ) : (
        <span className="break-words font-medium">{d.label}</span>
      )}
      <p className="text-xs text-muted-foreground">
        {kindLabel} · {formatCount(d.sharedWordCount)} mots partagés · {formatRatio(d.ratio)} de la page
      </p>
    </li>
  );
}

function Duplicates({ siteId, item }: { siteId: string; item: PageOriginalityItem }) {
  const n = item.duplicates.length;
  if (item.readError) return <span className="text-sm text-muted-foreground">—</span>;
  if (n === 0) return <span className="text-sm text-muted-foreground">{duplicatesLabel(0)}</span>;
  return (
    <details className="group min-w-0">
      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-sm text-sm font-medium text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        {duplicatesLabel(n)}
        <span className="sr-only"> : afficher le détail</span>
      </summary>
      <ul aria-label={`Doublons de ${item.title ?? item.url}`} className="mt-1 divide-y divide-border">
        {item.duplicates.map((d, i) => (
          <DuplicateRow key={`${d.kind}-${d.url ?? d.documentId ?? i}-${i}`} siteId={siteId} d={d} />
        ))}
      </ul>
    </details>
  );
}

function PageCell({ item }: { item: PageOriginalityItem }) {
  return (
    <div className="min-w-0 space-y-0.5">
      {item.title && <p className="break-words text-sm font-medium">{item.title}</p>}
      <a href={item.url} target="_blank" rel="noopener noreferrer" className={cn(LINK_CLASS, "text-xs")}>
        <span className="break-all">{item.url}</span>
        <ExternalLink className="size-3 shrink-0" aria-hidden />
        <span className="sr-only">(s&apos;ouvre dans un nouvel onglet)</span>
      </a>
      {item.readError && <p className="break-words text-xs text-destructive">Page illisible : {item.readError}</p>}
    </div>
  );
}

/** Tableau des notes par page, avec filtres, recherche et tri côté client (défaut : note croissante). */
export function ResultsTable({ siteId, items, initialView = DEFAULT_VIEW }: { siteId: string; items: readonly PageOriginalityItem[]; initialView?: ViewOptions }) {
  const uid = useId();
  const [view, setView] = useState<ViewOptions>(initialView);
  const rows = useMemo(() => applyView(items, view), [items, view]);
  const filtered = view.level !== "all" || view.query.trim() !== "";

  return (
    <section aria-labelledby={`${uid}-title`} className="relative min-w-0 space-y-3">
      <h2 id={`${uid}-title`} className="flex items-center gap-1 text-base font-semibold">
        Notes d&apos;originalité par page
        <InfoTip
          label="notes par page"
          text="La note (0 à 100) baisse quand une page reprend des passages d'une autre page de votre site ou d'un texte de l'éditeur : plus elle est basse, plus la page est dupliquée. Les doublons listent les pages concernées et le nombre de mots partagés. Une page « illisible » n'a pas pu être lue, elle n'est pas notée."
        />
      </h2>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <label htmlFor={`${uid}-q`} className="text-xs font-medium text-muted-foreground">
            Rechercher une page
          </label>
          <Input id={`${uid}-q`} type="search" value={view.query} placeholder="Adresse ou titre" onChange={(e) => setView((v) => ({ ...v, query: e.target.value }))} className="h-9 pointer-coarse:h-11" />
        </div>
        <div className="space-y-1">
          <label htmlFor={`${uid}-level`} className="text-xs font-medium text-muted-foreground">
            Niveau
          </label>
          <NativeSelect id={`${uid}-level`} value={view.level} onChange={(e) => setView((v) => ({ ...v, level: e.target.value as LevelFilter }))} className="h-9 pointer-coarse:h-11">
            {LEVEL_FILTER_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${uid}-sort`} className="text-xs font-medium text-muted-foreground">
            Trier par
          </label>
          <NativeSelect id={`${uid}-sort`} value={view.sort} onChange={(e) => setView((v) => ({ ...v, sort: e.target.value as SortKey }))} className="h-9 pointer-coarse:h-11">
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1">
          <label htmlFor={`${uid}-order`} className="text-xs font-medium text-muted-foreground">
            Ordre
          </label>
          <NativeSelect id={`${uid}-order`} value={view.order} onChange={(e) => setView((v) => ({ ...v, order: e.target.value as SortOrder }))} className="h-9 pointer-coarse:h-11">
            <option value="asc">Croissant</option>
            <option value="desc">Décroissant</option>
          </NativeSelect>
        </div>
      </div>

      <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
        {rows.length} {rows.length > 1 ? "pages affichées" : "page affichée"} sur {items.length}
        {filtered ? " (filtres actifs)" : ""}
      </p>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Aucune page ne correspond à ces filtres. Effacez la recherche ou choisissez « Tous les niveaux » pour tout revoir.</p>
      ) : (
        <div tabIndex={0} role="region" aria-label="Tableau des notes par page (défilable)" className="max-w-full overflow-x-auto rounded-xl border border-border bg-card focus-visible:outline-2 focus-visible:outline-ring">
          <table className="w-full min-w-[40rem] border-collapse text-left">
            <caption className="sr-only">Notes d&apos;originalité des pages publiées, avec leurs doublons</caption>
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Page
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Mots
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Note
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Doublons
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((item) => (
                <tr key={item.id} className="align-top">
                  <th scope="row" className="max-w-[22rem] px-3 py-2 font-normal">
                    <PageCell item={item} />
                  </th>
                  <td className="px-3 py-2 text-right text-sm tabular-nums">{item.readError ? "—" : formatCount(item.wordCount)}</td>
                  <td className="px-3 py-2">
                    <ScoreBadge item={item} />
                  </td>
                  <td className="min-w-[14rem] px-3 py-2">
                    <Duplicates siteId={siteId} item={item} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
