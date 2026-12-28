"use client";

import { ExternalLink } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useId, useMemo, useState, useTransition, type ReactNode } from "react";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { isBrandQuery } from "@/lib/seo/gsc-brand";
import type { GscDimension, GscDimensionResult, GscDimensionRow } from "@/lib/seo/gsc-queries-types";
import { cn } from "@/lib/utils";
import {
  ONGLETS,
  TEXT_FILTER_MODES,
  applyTextFilter,
  countryName,
  deviceLabel,
  ongletDimension,
  pageBrandShare,
  pagePath,
  safeExternalUrl,
  withOngletParam,
  type Onglet,
  type TextFilterMode,
} from "./logic";
import { SegmentedTabs, tabPanelProps, useTabIds, type TabItem } from "./segmented-tabs";
import { TableSortRow } from "./table-sort-row";

type TabValue = GscDimension;

const META: Record<TabValue, { label: string; header: string; file: string; placeholder: string; caption: string }> = {
  query: { label: "Requêtes", header: "Requête", file: "search-console-requetes", placeholder: "Rechercher une requête…", caption: "Requêtes Google" },
  page: { label: "Pages", header: "Page", file: "search-console-pages", placeholder: "Rechercher une page…", caption: "Pages du site" },
  country: { label: "Pays", header: "Pays", file: "search-console-pays", placeholder: "Rechercher un pays…", caption: "Pays des visiteurs" },
  device: { label: "Appareils", header: "Appareil", file: "search-console-appareils", placeholder: "Rechercher un appareil…", caption: "Appareils des visiteurs" },
};

function keyText(dimension: TabValue, key: string): string {
  if (dimension === "page") return pagePath(key);
  if (dimension === "country") return countryName(key);
  if (dimension === "device") return deviceLabel(key);
  return key;
}

interface BrandColumnsInput {
  /** Termes de marque enregistrés (vide : colonnes de marque masquées). */
  terms: readonly string[];
  /** Clics de marque par page (URL → clics) ; lu côté serveur. */
  pageBrandClicks?: Record<string, number>;
}

function buildColumns(dimension: TabValue, compare: boolean, brand: BrandColumnsInput): Array<DataColumn<GscDimensionRow>> {
  const meta = META[dimension];
  const cols: Array<DataColumn<GscDimensionRow>> = [
    {
      key: "key",
      header: meta.header,
      accessor: (r) => keyText(dimension, r.key),
      csv: (r) => (dimension === "page" ? r.key : keyText(dimension, r.key)),
      className: "max-w-[10rem] sm:max-w-xs md:max-w-md",
      render: (r) => {
        const text = keyText(dimension, r.key);
        if (dimension === "page") {
          const href = safeExternalUrl(r.key);
          return (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="block min-w-0 truncate" title={r.key}>
                {text}
              </span>
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Ouvrir ${r.key} dans un nouvel onglet`}
                  className="shrink-0 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
              ) : null}
            </span>
          );
        }
        return (
          <span className="block truncate" title={text}>
            {text}
          </span>
        );
      },
    },
    { key: "clicks", header: "Clics", title: "Nombre de clics depuis Google", numeric: true, accessor: (r) => r.clicks, render: (r) => formatCount(r.clicks) },
  ];
  if (compare) {
    cols.push({
      key: "clicksChange",
      header: "Δ clics",
      title: "Variation des clics par rapport à la période précédente",
      numeric: true,
      accessor: (r) => r.clicksChange,
      csv: (r) => (r.clicksChange === null ? null : Number(r.clicksChange.toFixed(4))),
      render: (r) => <DeltaBadge change={r.clicksChange} showArrow={false} />,
    });
  }
  if (brand.terms.length > 0 && dimension === "query") {
    cols.push({
      key: "brand",
      header: "Marque",
      title: "Oui si la requête contient l'un de vos termes de marque",
      accessor: (r) => (isBrandQuery(r.key, brand.terms) ? "Oui" : "Non"),
    });
  }
  if (brand.terms.length > 0 && dimension === "page") {
    const share = (r: GscDimensionRow) => pageBrandShare(brand.pageBrandClicks?.[r.key], r.clicks);
    cols.push({
      key: "brandShare",
      header: "Part marque",
      title: "Part des clics de la page venant de requêtes de marque",
      numeric: true,
      accessor: share,
      csv: (r) => {
        const v = share(r);
        return v === null ? null : Number((v * 100).toFixed(1));
      },
      render: (r) => formatPercent(share(r), 0),
    });
  }
  cols.push({ key: "impressions", header: "Impressions", title: "Nombre d'affichages dans les résultats de Google", numeric: true, hideOnMobile: true, accessor: (r) => r.impressions, render: (r) => formatCount(r.impressions) });
  if (compare) {
    cols.push({
      key: "impressionsChange",
      header: "Δ impr.",
      title: "Variation des impressions par rapport à la période précédente",
      numeric: true,
      hideOnMobile: true,
      accessor: (r) => r.impressionsChange,
      csv: (r) => (r.impressionsChange === null ? null : Number(r.impressionsChange.toFixed(4))),
      render: (r) => <DeltaBadge change={r.impressionsChange} showArrow={false} />,
    });
  }
  cols.push(
    { key: "ctr", header: "CTR", title: "Taux de clic : clics divisés par impressions", numeric: true, hideOnMobile: true, accessor: (r) => r.ctr, render: (r) => formatPercent(r.ctr, 1), csv: (r) => Number((r.ctr * 100).toFixed(2)) },
    { key: "position", header: "Position", title: "Position moyenne dans Google (1 = première place)", numeric: true, hideOnMobile: true, accessor: (r) => r.position, render: (r) => formatPosition(r.position, 1) },
  );
  if (compare) {
    cols.push({
      key: "positionDiff",
      header: "Δ pos.",
      title: "Écart de position moyenne (négatif = mieux classé)",
      numeric: true,
      hideOnMobile: true,
      accessor: (r) => r.positionDiff,
      csv: (r) => (r.positionDiff === null ? null : Number(r.positionDiff.toFixed(2))),
      render: (r) => <DeltaBadge change={r.positionDiff} mode="absolute" absolute={r.positionDiff} invert showArrow={false} />,
    });
  }
  return cols;
}

/** Un DataTable pour la dimension demandée (recherche, tri, pagination, export CSV). */
export function DimensionTable({
  dimension,
  result,
  compare,
  brandTerms = [],
  pageBrandClicks,
}: {
  dimension: TabValue;
  result: GscDimensionResult;
  compare: boolean;
  brandTerms?: readonly string[];
  pageBrandClicks?: Record<string, number>;
}) {
  const columns = useMemo(() => buildColumns(dimension, compare, { terms: brandTerms, pageBrandClicks }), [dimension, compare, brandTerms, pageBrandClicks]);
  const meta = META[dimension];
  const filterable = dimension === "query" || dimension === "page";
  const [filterMode, setFilterMode] = useState<TextFilterMode>("contains");
  const [filterText, setFilterText] = useState("");
  const filterId = useId();
  const rows = useMemo(() => (filterable ? applyTextFilter(result.rows, (r) => keyText(dimension, r.key), filterMode, filterText) : result.rows), [filterable, result.rows, dimension, filterMode, filterText]);
  const toolbar = filterable ? (
    <div role="group" aria-label="Filtre sur le texte" className="flex min-w-0 flex-wrap items-center gap-2">
      <label htmlFor={`${filterId}-mode`} className="sr-only">
        Type de filtre
      </label>
      <NativeSelect id={`${filterId}-mode`} value={filterMode} onChange={(e) => setFilterMode(e.target.value as TextFilterMode)} className="w-auto">
        {TEXT_FILTER_MODES.map((m) => (
          <option key={m.value} value={m.value}>
            {m.label}
          </option>
        ))}
      </NativeSelect>
      <label htmlFor={`${filterId}-text`} className="sr-only">
        Texte à {filterMode === "contains" ? "contenir" : "exclure"}
      </label>
      <Input id={`${filterId}-text`} value={filterText} onChange={(e) => setFilterText(e.target.value)} placeholder="Texte…" className="w-40" />
    </div>
  ) : undefined;
  return (
    <>
      {result.truncated ? (
        <p className="text-xs text-muted-foreground">
          {formatCount(result.rows.length)} premières lignes sur {formatCount(result.total)} (triées par clics) : les suivantes ne sont pas affichées.
        </p>
      ) : null}
      <TableSortRow>
        <DataTable
          key={dimension}
          stickyFirstColumn
          columns={columns}
          rows={rows}
          toolbar={toolbar}
          getRowId={(r) => r.key}
          defaultSort={{ key: "clicks", direction: "desc" }}
          searchable={{ placeholder: meta.placeholder, keys: ["key"] }}
          exportFileName={meta.file}
          caption={meta.caption}
          emptyLabel="Aucune donnée pour cette période."
        />
      </TableSortRow>
    </>
  );
}

/**
 * Onglets Requêtes / Pages / Pays / Appareils. L'onglet actif vient de l'URL (`onglet`, lu côté serveur) : seul son
 * tableau est chargé, fourni en `children` (un composant serveur dans sa frontière Suspense). Un changement d'onglet
 * remplace l'URL sans défilement et conserve `periode` et `comparer`.
 */
export function DimensionTabs({ active, children }: { active: Onglet; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const base = useTabIds();
  const items: Array<TabItem<Onglet>> = ONGLETS.map((o) => ({ value: o, label: META[ongletDimension(o)].label }));

  function select(next: Onglet) {
    if (next === active) return;
    const query = withOngletParam(searchParams, next).toString();
    startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
  }

  return (
    <div className="min-w-0 space-y-3">
      <SegmentedTabs base={base} label="Dimension du tableau" items={items} value={active} onChange={select} className="w-fit" />
      <div
        {...tabPanelProps(base, active)}
        aria-busy={pending}
        className={cn(
          "min-w-0 space-y-2 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          pending && "opacity-70 transition-opacity",
        )}
      >
        {children}
      </div>
    </div>
  );
}
