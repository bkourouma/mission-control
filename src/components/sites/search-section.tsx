"use client";

import { ChevronRight, Search } from "lucide-react";
import { Fragment, useState } from "react";
import { EmptyPanel } from "@/components/dashboard/panel";
import { Delta, StatTile } from "@/components/sites/parts";
import { PositionChart } from "@/components/sites/position-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { formatCount, type Range } from "@/lib/analytics";
import { useKeyword, useSearch } from "@/lib/analytics-hooks";
import { ago } from "@/lib/format";
import { formatCtr, formatPosition, pagePath, positionGain, type SearchDto, type SearchRow, type SearchUnavailableDto } from "@/lib/search";
import { cn } from "@/lib/utils";

const DAY = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" });
const day = (iso: string) => DAY.format(new Date(`${iso}T00:00:00Z`));

/**
 * Mots-clés et positions Google (Search Console) d'un site. Se charge séparément du trafic : si Google ne répond pas
 * (accès non accordé, API désactivée…), les chiffres d'Umami restent affichés et l'on explique ici quoi faire.
 */
export function SearchSection({ id, range }: { id: string; range: Range }) {
  const { data, error, isPending } = useSearch(id, range);

  return (
    <section aria-labelledby="search-title" className="space-y-4">
      <header>
        <h2 id="search-title" className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Search className="size-4 text-muted-foreground" aria-hidden /> Recherche Google
        </h2>
        <p className="text-sm text-muted-foreground">Les mots tapés par les internautes avant d&apos;arriver sur ton site, et ta place dans les résultats. Source : Google Search Console.</p>
      </header>

      {isPending ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : error ? (
        <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {error.message}
        </p>
      ) : !data.configured ? (
        <div className="rounded-xl border border-border bg-card">
          <EmptyPanel title="Google Search Console n'est pas encore relié." code={"# .env du dashboard\nGSC_CREDENTIALS=<clé JSON du compte de service, ou son encodage base64>"}>
            Il faut un compte de service Google, ajouté comme utilisateur de la propriété de ton site dans Search Console. Pas à pas : <code className="font-mono">docs/ANALYTICS.md</code>.
          </EmptyPanel>
        </div>
      ) : data.status !== "ok" ? (
        <Unavailable info={data} />
      ) : (
        <Results id={id} data={data} range={range} />
      )}
    </section>
  );
}

function Unavailable({ info }: { info: SearchUnavailableDto }) {
  return (
    <div className="rounded-xl border border-border bg-card">
      {info.status === "no-domain" ? (
        <EmptyPanel title="Ce site n'a pas de domaine dans Umami.">Renseigne son domaine (ex. exemple.com) dans Umami → Réglages → Sites web : c&apos;est lui qui permet de retrouver le site dans Search Console.</EmptyPanel>
      ) : (
        <div className="space-y-3 p-4 text-sm">
          <p className="font-medium">Search Console ne connaît pas encore « {info.domain} » pour ce compte.</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>
              Vérifie que le site est ajouté et <strong className="font-medium text-foreground">vérifié</strong> dans Search Console (propriété « domaine » de préférence).
            </li>
            <li>
              Paramètres → Utilisateurs et autorisations → Ajouter, avec cette adresse (accès « Restreint » suffit) :
              <code className="mt-1 block overflow-x-auto rounded-lg bg-muted/60 p-2 font-mono text-[11px]">{info.serviceAccount}</code>
            </li>
            <li>Les données apparaissent dans la journée ; Google a 2 à 3 jours de retard.</li>
          </ol>
          {info.visibleProperties.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Propriétés que ce compte voit déjà : <span className="font-mono">{info.visibleProperties.join(", ")}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** ▲ 2,5 (on a monté de 2,5 places) · ▼ 1,2 · = · nouveau. Le sens est écrit aussi pour les lecteurs d'écran. */
function Gain({ current, previous }: { current: number; previous: number | null | undefined }) {
  const gain = positionGain(current, previous);
  if (gain === null) return <span className="text-xs text-muted-foreground">nouveau</span>;
  if (Math.abs(gain) < 0.1) return <span className="text-xs text-muted-foreground">=</span>;
  const up = gain > 0;
  return (
    <span className={cn("text-xs font-medium tabular-nums", up ? "text-ok" : "text-high")}>
      <span aria-hidden>{up ? "▲" : "▼"}</span> {formatPosition(Math.abs(gain))}
      <span className="sr-only"> {up ? "places gagnées" : "places perdues"}</span>
    </span>
  );
}

type SortKey = "clicks" | "impressions" | "position";

function Results({ id, data, range }: { id: string; data: SearchDto; range: Range }) {
  const { totals, previous } = data;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Clics depuis Google" value={formatCount(totals.clicks)}>
          <Delta current={totals.clicks} previous={previous.clicks} />
        </StatTile>
        <StatTile label="Affichages dans Google" value={formatCount(totals.impressions)}>
          <Delta current={totals.impressions} previous={previous.impressions} />
        </StatTile>
        <StatTile label="Taux de clic" value={formatCtr(totals.ctr)} hint={`avant : ${formatCtr(previous.ctr)}`} />
        <StatTile label="Position moyenne" value={formatPosition(totals.position)}>
          <Gain current={totals.position} previous={previous.position} />
        </StatTile>
      </div>

      <ResultsTable
        title="Mots-clés"
        keyHeader="Mot-clé"
        rows={data.queries}
        empty="Aucune requête sur cette période : le site est trop récent pour Google, ou trop peu affiché."
        expandable={{ id, range, period: data.period }}
      />
      <ResultsTable title="Pages les plus trouvées" keyHeader="Page" rows={data.pages} format={pagePath} empty="Aucune page sur cette période." />

      <p className="text-xs text-muted-foreground">
        Données du {day(data.period.start)} au {day(data.period.end)} (Google a 2 à 3 jours de retard ; pas de données à l&apos;heure{range === "24h" ? " : 7 jours affichés" : ""}) · propriété <span className="font-mono">{data.property}</span> · mis à jour {ago(data.fetchedAt)}.
        Google masque les requêtes rares : les lignes ne totalisent pas tous les clics. La position est une moyenne, pas un classement exact.
      </p>
    </div>
  );
}

/** En-tête de colonne triable : un vrai bouton (clavier, lecteur d'écran) ; la colonne triée est annoncée par `aria-sort`. */
function SortHead({ k, sort, onSort, label, className }: { k: SortKey; sort: SortKey; onSort: (k: SortKey) => void; label: string; className?: string }) {
  return (
    <th scope="col" aria-sort={sort === k ? (k === "position" ? "ascending" : "descending") : undefined} className={cn("px-3 py-2 text-right font-medium", className)}>
      <button type="button" onClick={() => onSort(k)} className={cn("rounded px-1 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", sort === k && "text-foreground")}>
        {label}
        {sort === k && <span aria-hidden> {k === "position" ? "↑" : "↓"}</span>}
      </button>
    </th>
  );
}

function ResultsTable({
  title,
  keyHeader,
  rows,
  empty,
  format = (k) => k,
  expandable,
}: {
  title: string;
  keyHeader: string;
  rows: SearchRow[];
  empty: string;
  format?: (key: string) => string;
  expandable?: { id: string; range: Range; period: { start: string; end: string } };
}) {
  const [sort, setSort] = useState<SortKey>("clicks");
  const [open, setOpen] = useState<string | null>(null);

  const sorted = [...rows].sort((a, b) => (sort === "position" ? a.position - b.position : b[sort] - a[sort] || b.impressions - a.impressions));

  const head = (k: SortKey, label: string, className?: string) => <SortHead k={k} sort={sort} onSort={setSort} label={label} className={className} />;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <h3 className="border-b border-border px-4 py-3 text-sm font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 text-left font-medium">
                  {keyHeader}
                </th>
                {head("clicks", "Clics")}
                {head("impressions", "Affichages", "hidden lg:table-cell")}
                <th scope="col" className="hidden px-3 py-2 text-right font-medium xl:table-cell">
                  Taux
                </th>
                {head("position", "Position")}
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  <span className="sr-only">Évolution de la position</span>
                  <span aria-hidden>Évol.</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {sorted.map((row) => {
                const isOpen = expandable && open === row.key;
                return (
                  <Fragment key={row.key}>
                    <tr className={cn(isOpen && "bg-accent/30")}>
                      <td className="min-w-40 px-4 py-2">
                        {expandable ? (
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            onClick={() => setOpen(isOpen ? null : row.key)}
                            className="flex w-full items-start gap-1.5 rounded text-left hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            title={`Voir l'évolution de « ${row.key} »`}
                          >
                            <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} aria-hidden />
                            <span className="break-words">{format(row.key)}</span>
                          </button>
                        ) : (
                          <span className="block break-all" title={row.key}>
                            {format(row.key)}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCount(row.clicks)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground lg:table-cell">{formatCount(row.impressions)}</td>
                      <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground xl:table-cell">{formatCtr(row.ctr)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatPosition(row.position)}</td>
                      <td className="px-3 py-2 text-right">
                        <Gain current={row.position} previous={row.prev?.position} />
                      </td>
                    </tr>
                    {isOpen && expandable && (
                      <tr className="bg-accent/30">
                        <td colSpan={6} className="px-4 pb-4">
                          <KeywordHistory id={expandable.id} query={row.key} range={expandable.range} period={expandable.period} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function KeywordHistory({ id, query, range, period }: { id: string; query: string; range: Range; period: { start: string; end: string } }) {
  const { data, error, isPending } = useKeyword(id, query, range);
  if (isPending) return <Skeleton className="h-44" />;
  if (error) return <p className="py-2 text-sm text-muted-foreground">{error.message}</p>;
  if (!("points" in data)) return <p className="py-2 text-sm text-muted-foreground">Historique indisponible pour ce site.</p>;
  if (data.points.length === 0) return <p className="py-2 text-sm text-muted-foreground">Aucun affichage de « {query} » sur cette période.</p>;
  return (
    // `w-0 min-w-full` : le graphique ne compte pas dans le calcul de largeur du tableau (sinon son SVG, mesuré sur la cellule,
    // l'agrandirait à chaque mesure) — il prend simplement toute la largeur disponible.
    <div className="w-0 min-w-full">
      <p className="mb-1 pt-2 text-xs text-muted-foreground">Position moyenne par jour — plus c&apos;est haut, mieux c&apos;est (1 = premier résultat).</p>
      <PositionChart points={data.points} start={period.start} end={period.end} />
    </div>
  );
}
