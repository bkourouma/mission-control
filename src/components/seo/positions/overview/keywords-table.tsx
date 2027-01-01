"use client";

import { ListFilter } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { FeatureChips, PlacesChange, PositionValue, positionNoteTitle } from "@/components/seo/rank/cells";
import { ImpressionsMention } from "@/components/seo/rank/estimation-note";
import { pageLabel } from "@/components/seo/rank/url-text";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { formatCount } from "@/components/seo/ui/format";
import { Button } from "@/components/ui/button";
import type { OverviewRow } from "@/lib/seo/rank-metrics-types";
import type { RankDevice } from "@/lib/seo/rank-types";
import { EMPTY_FILTERS, VARIATION_LABELS, activeRules, applyRankFilters, type RankFilterSet } from "@/lib/seo/rank-filters";
import { FilterPills, FiltersPanel } from "./filters-panel";
import { KeywordDialog } from "./keyword-dialog";
import {
  competitorNote,
  competitorPosition,
  devicesText,
  featuresText,
  filteredCountLabel,
  intentLabel,
  keywordDetailLabel,
  otherDeviceName,
  otherDeviceSortValue,
  otherDeviceText,
  placeText,
  positionCsv,
  rowCarriedText,
  rowCheckedCsv,
  rowCheckedLabel,
  rowStaleText,
  rowSuspectText,
  tagsText,
} from "./logic";

const CPC = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dash = <span className="text-muted-foreground">—</span>;

/** Mention « ancien » en texte (jamais la couleur seule). */
function StaleMark({ row }: { row: OverviewRow }) {
  const text = rowStaleText(row);
  return text ? <span className="ml-1 rounded border border-border px-1 text-[11px] font-medium text-foreground">{text}</span> : null;
}

/** Mention « À confirmer » en texte pour un relevé `SUSPECT` (jamais la couleur seule). */
function SuspectMark({ row }: { row: OverviewRow }) {
  const text = rowSuspectText(row);
  if (!text) return null;
  const title = positionNoteTitle(text);
  return (
    <span
      className="ml-1 inline-flex items-center rounded border border-amber-500/40 bg-amber-500/10 px-1 text-[11px] font-medium text-amber-700 dark:text-amber-300"
      title={title}
    >
      {text}
    </span>
  );
}

export function buildColumns(
  competitors: { domain: string; name: string | null }[],
  onOpen: (row: OverviewRow) => void,
  device?: RankDevice,
  asOf?: string,
  /** Nom du lieu du site (« Côte d'Ivoire ») : colonne « Lieu » des mots-clés sans lieu propre. */
  sitePlaceName?: string,
): DataColumn<OverviewRow>[] {
  return [
    {
      key: "query",
      header: "Mot-clé",
      accessor: (r) => r.query,
      className: "max-w-[14rem] sm:max-w-xs",
      render: (r) => (
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => onOpen(r)}
            aria-label={keywordDetailLabel(r)}
            className="-my-1 inline-flex min-h-8 max-w-full items-center rounded-sm py-1 text-left font-medium break-words underline decoration-border-strong underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            {r.query}
          </button>
          {/* Téléphone : la colonne « Lieu » est masquée, le lieu propre passe sous la requête (deux lieux d'une requête restent distincts). */}
          {r.place ? <p className="text-[11px] leading-tight text-muted-foreground md:hidden">{r.place}</p> : null}
          {r.tags.length > 0 ? <p className="text-[11px] leading-tight text-muted-foreground md:hidden">{tagsText(r)}</p> : null}
        </div>
      ),
    },
    {
      key: "place",
      header: "Lieu",
      title: "Lieu où la position est relevée : une ville, ou le pays du site",
      hideOnMobile: true,
      accessor: (r) => placeText(r, sitePlaceName),
      render: (r) => (r.place ? <span className="text-xs">{r.place}</span> : <span className="text-xs text-muted-foreground">{placeText(r, sitePlaceName)}</span>),
    },
    {
      // Pas `numeric` : le premier clic trie alors du plus petit au plus grand, donc du MEILLEUR au pire (non classés et non relevés en bas).
      key: "position",
      header: "Position",
      title: "Position dans Google (1 = en tête). « Hors top 100 » : absent des 100 premiers résultats.",
      className: "tabular-nums",
      accessor: (r) => (r.checked ? r.position : null),
      render: (r) => {
        const both = devicesText(r, device);
        return (
          <div className="min-w-0">
            <PositionValue position={r.position} checked={r.checked} note={r.positionNote} />
            <SuspectMark row={r} />
            {both ? <span className="block text-[11px] leading-tight whitespace-normal text-muted-foreground">{both}</span> : null}
            {/* Téléphone : la colonne « Dernier relevé » est masquée, sa date passe sous la position. */}
            {r.checked ? (
              <span className="block text-[11px] leading-tight text-muted-foreground md:hidden">
                {rowCheckedLabel(r, asOf)}
                <StaleMark row={r} />
              </span>
            ) : null}
          </div>
        );
      },
      csv: positionCsv,
    },
    {
      key: "checkedAt",
      header: "Dernier relevé",
      title: "Date réelle du dernier relevé de ce mot-clé et son âge",
      hideOnMobile: true,
      accessor: (r) => rowCheckedCsv(r),
      render: (r) => {
        const carried = rowCarriedText(r, asOf);
        return (
          <div className="min-w-0 text-xs">
            <span className="whitespace-nowrap">
              {rowCheckedLabel(r, asOf)}
              <StaleMark row={r} />
            </span>
            {carried ? <span className="block text-[11px] leading-tight text-muted-foreground">{carried}</span> : null}
          </div>
        );
      },
      csv: (r) => rowCheckedCsv(r),
    },
    {
      key: "otherDevice",
      header: "Autre appareil",
      title: "Position du même mot-clé sur l'autre appareil (ordinateur ou mobile)",
      hideOnMobile: true,
      accessor: (r) => otherDeviceSortValue(r),
      render: (r) => {
        const text = otherDeviceText(r);
        return text === null ? dash : <span className="text-xs whitespace-normal">{`${otherDeviceName(r)} ${text}`}</span>;
      },
      csv: (r) => otherDeviceText(r),
    },
    {
      key: "places",
      header: "Variation",
      numeric: true,
      title: "Places gagnées depuis le relevé précédent (positif = vous montez)",
      accessor: (r) => r.places,
      render: (r) =>
        r.places === null && r.kind !== null && r.kind !== "same" ? <span className="text-xs text-muted-foreground">{VARIATION_LABELS[r.kind]}</span> : <PlacesChange places={r.places} />,
      csv: (r) => r.places ?? (r.kind ? VARIATION_LABELS[r.kind] : null),
    },
    ...competitors.map<DataColumn<OverviewRow>>((c) => ({
      key: `competitor:${c.domain}`,
      header: c.domain,
      title: c.name ? `${c.name} : position dans le top 100` : "Position dans le top 100",
      numeric: true,
      hideOnMobile: true,
      accessor: (r) => competitorPosition(r, c.domain),
      render: (r) => competitorPosition(r, c.domain) ?? (competitorNote(r, c.domain) ? <span className="text-xs text-muted-foreground">{competitorNote(r, c.domain)}</span> : dash),
      csv: (r) => competitorPosition(r, c.domain) ?? competitorNote(r, c.domain),
    })),
    {
      key: "volume",
      header: "Volume",
      numeric: true,
      title: "Recherches par mois",
      accessor: (r) => r.volume,
      render: (r) => (r.volume === null ? dash : formatCount(r.volume)),
    },
    {
      key: "traffic",
      header: "Trafic estimé",
      numeric: true,
      hideOnMobile: true,
      title: "Visites mensuelles estimées : volume de recherche (ou, à défaut, vos impressions Google) × taux de clic de la position",
      accessor: (r) => r.estimatedTraffic,
      render: (r) =>
        r.estimatedTraffic === null ? (
          dash
        ) : (
          <div className="min-w-0">
            {formatCount(r.estimatedTraffic)}
            <ImpressionsMention impressionDemand={r.impressionDemand} />
          </div>
        ),
      csv: (r) => r.estimatedTraffic,
    },
    {
      key: "difficulty",
      header: "Difficulté",
      numeric: true,
      hideOnMobile: true,
      title: "De 0 (facile) à 100 (très difficile)",
      accessor: (r) => r.difficulty,
      render: (r) => (r.difficulty === null ? dash : formatCount(r.difficulty)),
    },
    {
      key: "intent",
      header: "Intention",
      hideOnMobile: true,
      accessor: (r) => intentLabel(r),
      render: (r) => intentLabel(r) ?? dash,
    },
    {
      key: "cpc",
      header: "CPC",
      numeric: true,
      hideOnMobile: true,
      title: "Coût par clic moyen, en dollars",
      accessor: (r) => r.cpc,
      render: (r) => (r.cpc === null ? dash : `${CPC.format(r.cpc)} $`),
    },
    {
      key: "features",
      header: "Éléments SERP",
      title: "Blocs spéciaux que Google ajoute à sa page de résultats : extrait en vedette, cartes, vidéos…",
      hideOnMobile: true,
      sortable: false,
      accessor: (r) => featuresText(r),
      render: (r) => <FeatureChips features={r.features} own={r.ownFeatures} />,
      csv: (r) => featuresText(r),
    },
    {
      key: "tags",
      header: "Étiquettes",
      hideOnMobile: true,
      accessor: (r) => tagsText(r),
      render: (r) => (r.tags.length === 0 ? dash : tagsText(r)),
    },
    {
      key: "url",
      header: "Page classée",
      hideOnMobile: true,
      className: "max-w-[16rem]",
      accessor: (r) => (r.url ? pageLabel(r.url) : null),
      render: (r) => (r.url ? <span className="font-mono text-xs break-all">{pageLabel(r.url)}</span> : dash),
    },
  ];
}

/**
 * Tableau des mots-clés avec filtres combinés ET / OU. Les lignes filtrées alimentent le tableau, donc l'export CSV.
 * Sur téléphone, seules 4 colonnes restent affichées ; le reste est dans la fiche (clic sur le mot-clé).
 */
export function KeywordsTable({
  rows,
  competitors,
  siteId,
  tagOptions,
  readOnly,
  domain,
  device,
  asOf,
  sitePlaceName,
}: {
  rows: OverviewRow[];
  competitors: { domain: string; name: string | null }[];
  siteId: string;
  tagOptions: string[];
  readOnly: boolean;
  domain: string;
  /** Appareil de la série affichée et instant de la lecture (référence des âges). */
  device?: RankDevice;
  asOf?: string;
  /** Nom du lieu du site (« Côte d'Ivoire »), pour la colonne « Lieu ». */
  sitePlaceName?: string;
}) {
  const panelId = useId();
  const [filters, setFilters] = useState<RankFilterSet>(EMPTY_FILTERS);
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = useMemo(() => applyRankFilters(rows, filters), [rows, filters]);
  const columns = useMemo(() => buildColumns(competitors, (r) => setSelectedId(r.keywordId), device, asOf, sitePlaceName), [competitors, device, asOf, sitePlaceName]);
  const selected = rows.find((r) => r.keywordId === selectedId) ?? null;
  const count = activeRules(filters).length;

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)}>
          <ListFilter data-icon="inline-start" aria-hidden /> Filtres{count > 0 ? ` (${count})` : ""}
        </Button>
        <p aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
          {filteredCountLabel(filtered.length, rows.length)}
        </p>
      </div>
      {open ? <FiltersPanel id={panelId} filters={filters} onChange={setFilters} tagOptions={tagOptions} /> : null}
      <FilterPills filters={filters} onChange={setFilters} />
      <DataTable
        columns={columns}
        stickyFirstColumn
        rows={filtered}
        getRowId={(r) => r.keywordId}
        defaultSort={{ key: "volume", direction: "desc" }}
        searchable={{ placeholder: "Rechercher un mot-clé, un lieu ou une étiquette", keys: ["query", "place", "tags"] }}
        exportFileName={`positions-${domain.replace(/[^a-z0-9.-]+/gi, "-")}`}
        caption="Mots-clés suivis : position, variation, volume et indicateurs"
        emptyLabel={count > 0 ? "Aucun mot-clé ne correspond à ces filtres." : "Aucun mot-clé suivi pour ces réglages."}
      />
      <details className="rounded-lg border border-border bg-background/60 px-3 text-xs text-muted-foreground">
        <summary className="cursor-pointer py-1.5 font-medium text-foreground pointer-coarse:py-2.5">Comment lire ce tableau ?</summary>
        <dl className="space-y-1.5 pb-3">
          <div>
            <dt className="inline font-medium text-foreground">Position : </dt>
            <dd className="inline">place dans les résultats Google (1 = tout en haut). « Hors top 100 » : absent des 100 premiers résultats.</dd>
          </div>
          <div>
            <dt className="inline font-medium text-foreground">Variation : </dt>
            <dd className="inline">places gagnées (▲) ou perdues (▼) depuis le relevé précédent.</dd>
          </div>
          <div>
            <dt className="inline font-medium text-foreground">Volume : </dt>
            <dd className="inline">nombre de recherches par mois en moyenne ; la difficulté va de 0 (facile) à 100 (très difficile).</dd>
          </div>
          <div>
            <dt className="inline font-medium text-foreground">Trafic estimé : </dt>
            <dd className="inline">
              visites mensuelles que la position devrait apporter. Sans volume de recherche connu, l&apos;estimation part de vos impressions Google sur la requête exacte (mention « d&apos;après vos impressions Google »).
            </dd>
          </div>
          <div>
            <dt className="inline font-medium text-foreground">Éléments SERP : </dt>
            <dd className="inline">blocs spéciaux de la page de résultats (extrait en vedette, cartes, vidéos…) ; « SERP » désigne la page de résultats de Google.</dd>
          </div>
        </dl>
      </details>
      <KeywordDialog row={selected} device={device} asOf={asOf} siteId={siteId} competitors={competitors} readOnly={readOnly} onClose={() => setSelectedId(null)} />
    </div>
  );
}
