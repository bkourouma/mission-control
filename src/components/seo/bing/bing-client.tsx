"use client";

import { logHidden, readableMessage } from "@/components/seo/backlinks/hidden-message";
import { Loader2, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { DataTable, type DataColumn } from "@/components/seo/ui/data-table";
import { DeltaBadge } from "@/components/seo/ui/delta-badge";
import { formatCount, formatPercent, formatPosition } from "@/components/seo/ui/format";
import { seoChartColor } from "@/components/seo/ui/palette";
import { Tabs, tabPanelProps, useTabIds, type TabItem } from "@/components/seo/ui/tabs";
import { TrendChart } from "@/components/seo/ui/trend-chart";
import { Button } from "@/components/ui/button";
import type { BingCrawlDayDto, BingIssueDto, BingRowStat, BingSiteSummary } from "@/lib/seo/bing/types";

/** Bouton « Mettre à jour depuis Bing » : collecte immédiate (quelques secondes), puis relecture de la page. */
export function BingSyncButton({ siteId, disabled, label = "Mettre à jour depuis Bing" }: { siteId: string; disabled?: boolean; label?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/seo/${encodeURIComponent(siteId)}/bing/sync`, { method: "POST" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(`La collecte a échoué. ${readableMessage("bing", res.status, body?.error ?? "")}`);
      }
      router.refresh();
    } catch (err) {
      logHidden("bing", err);
      setError("Le serveur ne répond pas : réessayez dans un instant.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button type="button" variant="outline" size="sm" onClick={run} disabled={disabled || busy}>
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
        {busy ? "Collecte en cours…" : label}
      </Button>
      {error ? (
        <p role="alert" className="max-w-xs text-xs text-urgent">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type Day = { date: string; clicks: number; impressions: number };
type TrafficMetric = "clicks" | "impressions" | "ctr";
const TRAFFIC_TABS: Array<TabItem<TrafficMetric>> = [
  { value: "clicks", label: "Clics" },
  { value: "impressions", label: "Impressions" },
  { value: "ctr", label: "CTR" },
];

function trafficPoints(days: Day[], metric: TrafficMetric) {
  return days.flatMap((d) => {
    if (metric === "ctr") return d.impressions > 0 ? [{ date: d.date, value: d.clicks / d.impressions }] : [];
    return [{ date: d.date, value: d[metric] }];
  });
}

/** Clics, impressions ou CTR Bing jour par jour, avec la période précédente en pointillé. */
export function BingTrafficTrend({ series, previous }: { series: Day[]; previous: Day[] }) {
  const [metric, setMetric] = useState<TrafficMetric>("clicks");
  const base = useTabIds();
  const chart = useMemo(
    () => [
      {
        id: metric,
        label: TRAFFIC_TABS.find((t) => t.value === metric)!.label,
        color: seoChartColor(metric === "clicks" ? 0 : metric === "impressions" ? 1 : 2),
        points: trafficPoints(series, metric),
        previous: previous.length > 0 ? trafficPoints(previous, metric) : undefined,
      },
    ],
    [series, previous, metric],
  );
  return (
    <div className="min-w-0 space-y-3">
      <Tabs base={base} label="Indicateur du graphique" items={TRAFFIC_TABS} value={metric} onChange={setMetric} className="w-fit" />
      <div {...tabPanelProps(base, metric)} className="min-w-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <TrendChart
          key={metric}
          series={chart}
          formatValue={metric === "ctr" ? (v) => formatPercent(v, 1) : (v) => formatCount(v)}
          showPrevious={previous.length > 0}
          height={260}
          emptyLabel="Aucune donnée Bing sur cette période."
        />
      </div>
      <p className="text-xs text-muted-foreground">Une valeur par jour, toutes recherches Bing confondues.{previous.length > 0 ? " La courbe pointillée montre la période précédente." : ""}</p>
    </div>
  );
}

type CrawlMetric = "inIndex" | "crawledPages" | "crawlErrors" | "inLinks";
const CRAWL_TABS: Array<TabItem<CrawlMetric>> = [
  { value: "inIndex", label: "Pages indexées" },
  { value: "crawledPages", label: "Pages explorées" },
  { value: "crawlErrors", label: "Erreurs d'exploration" },
  { value: "inLinks", label: "Liens entrants" },
];
const CRAWL_HELP: Record<CrawlMetric, string> = {
  inIndex: "Nombre de pages du site présentes dans l'index de Bing, jour par jour.",
  crawledPages: "Pages visitées par Bingbot chaque jour.",
  crawlErrors: "Pages que Bingbot n'a pas pu lire correctement (erreurs serveur, introuvables, délais…).",
  inLinks: "Liens d'autres sites vers le vôtre, tels que Bing les compte.",
};

/** Santé de l'exploration Bing sur les 6 derniers mois. */
export function BingCrawlTrend({ days }: { days: BingCrawlDayDto[] }) {
  const [metric, setMetric] = useState<CrawlMetric>("inIndex");
  const base = useTabIds();
  const chart = useMemo(
    () => [{ id: metric, label: CRAWL_TABS.find((t) => t.value === metric)!.label, color: seoChartColor(metric === "crawlErrors" ? 3 : 0), points: days.map((d) => ({ date: d.date, value: d[metric] })) }],
    [days, metric],
  );
  return (
    <div className="min-w-0 space-y-3">
      <Tabs base={base} label="Indicateur d'exploration" items={CRAWL_TABS} value={metric} onChange={setMetric} className="w-fit" />
      <div {...tabPanelProps(base, metric)} className="min-w-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <TrendChart key={metric} series={chart} formatValue={(v) => formatCount(v)} height={220} emptyLabel="Bing n'a pas encore livré de statistiques d'exploration." />
      </div>
      <p className="text-xs text-muted-foreground">{CRAWL_HELP[metric]}</p>
    </div>
  );
}

const statColumns = (keyHeader: string, isPage: boolean): DataColumn<BingRowStat>[] => [
  {
    key: "key",
    header: keyHeader,
    accessor: (r) => r.key,
    render: (r) =>
      isPage ? (
        <a href={r.key} target="_blank" rel="noreferrer noopener" className="break-all underline-offset-2 hover:underline">
          {r.key.replace(/^https?:\/\/(www\.)?/, "")}
        </a>
      ) : (
        <span className="break-words">{r.key}</span>
      ),
  },
  { key: "clicks", header: "Clics", numeric: true, accessor: (r) => r.clicks, render: (r) => formatCount(r.clicks) },
  { key: "impressions", header: "Impressions", numeric: true, accessor: (r) => r.impressions, render: (r) => formatCount(r.impressions) },
  { key: "ctr", header: "CTR", numeric: true, hideOnMobile: true, accessor: (r) => r.ctr, render: (r) => formatPercent(r.ctr, 1) },
  { key: "position", header: "Position", numeric: true, accessor: (r) => r.position, render: (r) => formatPosition(r.position, 1), title: "Position moyenne d'affichage dans Bing (1 = la première place)." },
];

export function BingStatsTable({ rows, kind, domain }: { rows: BingRowStat[]; kind: "queries" | "pages"; domain: string }) {
  const columns = useMemo(() => statColumns(kind === "queries" ? "Requête" : "Page", kind === "pages"), [kind]);
  return (
    <DataTable
      stickyFirstColumn
      columns={columns}
      rows={rows}
      getRowId={(r) => r.key}
      defaultSort={{ key: "clicks", direction: "desc" }}
      pageSize={25}
      searchable={{ placeholder: kind === "queries" ? "Chercher une requête…" : "Chercher une page…", keys: ["key"] }}
      exportFileName={`bing-${kind === "queries" ? "requetes" : "pages"}-${domain}`}
      emptyLabel={kind === "queries" ? "Aucune requête Bing sur cette période." : "Aucune page vue dans Bing sur cette période."}
    />
  );
}

const ISSUE_COLUMNS: DataColumn<BingIssueDto>[] = [
  {
    key: "url",
    header: "Adresse",
    accessor: (r) => r.url,
    render: (r) => (
      <a href={r.url} target="_blank" rel="noreferrer noopener" className="break-all underline-offset-2 hover:underline">
        {r.url.replace(/^https?:\/\/(www\.)?/, "")}
      </a>
    ),
  },
  { key: "labels", header: "Problème", accessor: (r) => r.labels.join(", "), render: (r) => <span className="text-sm">{r.labels.join(" · ") || "—"}</span> },
  { key: "httpCode", header: "Code HTTP", title: "Réponse du site à Bing : 404 = page introuvable, 500 = erreur du serveur, 301 = page déplacée.", numeric: true, accessor: (r) => r.httpCode || null },
  { key: "inLinks", header: "Liens entrants", numeric: true, hideOnMobile: true, accessor: (r) => r.inLinks, title: "Plus une adresse en erreur reçoit de liens, plus il est utile de la corriger." },
];

export function BingIssuesTable({ rows, domain }: { rows: BingIssueDto[]; domain: string }) {
  return (
    <DataTable
      stickyFirstColumn
      columns={ISSUE_COLUMNS}
      rows={rows}
      getRowId={(r) => r.url}
      defaultSort={{ key: "inLinks", direction: "desc" }}
      pageSize={10}
      searchable={{ placeholder: "Chercher une adresse…", keys: ["url", "labels"] }}
      exportFileName={`bing-adresses-en-erreur-${domain}`}
      emptyLabel="Bing ne signale aucune adresse en erreur."
    />
  );
}

const STATUS_LABEL: Record<string, string> = {
  ok: "À jour",
  running: "Collecte en cours",
  "no-site": "Site absent de Bing",
  error: "Erreur",
  idle: "Jamais collecté",
};

const SITE_COLUMNS: DataColumn<BingSiteSummary>[] = [
  {
    key: "name",
    header: "Site",
    accessor: (r) => r.name,
    render: (r) => (
      <Link href={`/seo/${encodeURIComponent(r.siteId)}/bing`} className="flex min-w-0 flex-col underline-offset-2 hover:underline">
        <span className="font-medium">{r.name}</span>
        <span className="truncate text-xs text-muted-foreground">{r.domain}</span>
      </Link>
    ),
  },
  {
    key: "clicks",
    header: "Clics",
    numeric: true,
    accessor: (r) => r.totals.clicks,
    render: (r) => (
      <span className="inline-flex items-center gap-2">
        {formatCount(r.totals.clicks)}
        <DeltaBadge change={r.clicksChange} />
      </span>
    ),
  },
  {
    key: "impressions",
    header: "Impressions",
    numeric: true,
    accessor: (r) => r.totals.impressions,
    render: (r) => (
      <span className="inline-flex items-center gap-2">
        {formatCount(r.totals.impressions)}
        <DeltaBadge change={r.impressionsChange} />
      </span>
    ),
  },
  { key: "ctr", header: "CTR", numeric: true, hideOnMobile: true, accessor: (r) => r.totals.ctr, render: (r) => formatPercent(r.totals.ctr, 1) },
  { key: "inIndex", header: "Pages indexées", numeric: true, accessor: (r) => r.inIndex, render: (r) => formatCount(r.inIndex) },
  { key: "crawlErrors7d", header: "Erreurs (7 j)", numeric: true, hideOnMobile: true, accessor: (r) => r.crawlErrors7d, render: (r) => formatCount(r.crawlErrors7d) },
  {
    key: "google",
    header: "Bing / Google",
    numeric: true,
    hideOnMobile: true,
    title: "Clics Bing rapportés aux clics Google sur la même période.",
    accessor: (r) => (r.googleClicks ? r.totals.clicks / r.googleClicks : null),
    render: (r) => (r.googleClicks ? formatPercent(r.totals.clicks / r.googleClicks, 1) : "—"),
  },
  {
    key: "advice",
    header: "À corriger",
    numeric: true,
    accessor: (r) => r.urgent * 100 + r.important,
    render: (r) =>
      r.urgent + r.important === 0 ? (
        <span className="text-muted-foreground">—</span>
      ) : (
        <span className="inline-flex gap-1.5">
          {r.urgent > 0 ? <span className="rounded-full bg-urgent/10 px-2 py-0.5 text-xs font-medium text-urgent">{r.urgent} urgent{r.urgent > 1 ? "s" : ""}</span> : null}
          {r.important > 0 ? <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">{r.important} important{r.important > 1 ? "s" : ""}</span> : null}
        </span>
      ),
  },
  {
    key: "status",
    header: "Collecte",
    hideOnMobile: true,
    accessor: (r) => STATUS_LABEL[r.state.status] ?? r.state.status,
    render: (r) => (
      <span className={r.state.status === "error" || r.state.status === "no-site" ? "text-urgent" : "text-muted-foreground"} title={r.state.error ? readableMessage("bing", null, r.state.error) : undefined}>
        {STATUS_LABEL[r.state.status] ?? r.state.status}
        {r.state.lastSuccessAt ? <span className="block text-xs">{new Date(r.state.lastSuccessAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span> : null}
      </span>
    ),
  },
];

export function BingSitesTable({ rows }: { rows: BingSiteSummary[] }) {
  return <DataTable stickyFirstColumn columns={SITE_COLUMNS} rows={rows} getRowId={(r) => r.siteId} defaultSort={{ key: "clicks", direction: "desc" }} pageSize={25} exportFileName="bing-tous-les-sites" emptyLabel="Aucun site suivi." />;
}
