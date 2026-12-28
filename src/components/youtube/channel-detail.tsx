"use client";

import { KeyRound, MessageCircleQuestion, RefreshCw, SearchX, Video } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BarList, Delta } from "@/components/seo/ui/stat-parts";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard } from "@/components/ui/stat-card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChannelStatus } from "@/components/youtube/youtube-overview";
import { IdeaRow } from "@/components/youtube/ideas-view";
import { LineChart, type ChartPoint } from "@/components/youtube/line-chart";
import { ChannelAvatar, FormatBadge, LaunchBadge, OutlierBadge, plural, Progress, Section, Thumb, YtRangeTabs } from "@/components/youtube/parts";
import { api, ApiError } from "@/lib/api-client";
import { ago, shortDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CONTENT_TYPE_LABEL,
  DUB_LABEL,
  DUB_LANGUAGES,
  FORMAT_LABEL,
  formatBig,
  formatHours,
  formatPct,
  netSubscribers,
  YT_RANGE_LABEL,
  type VideoFormat,
  type YtRange,
} from "@/lib/youtube/core";
import type { BreakdownsDto, ChannelDetailDto, LabeledValue, VideoRowDto } from "@/lib/youtube/dto";
import { useBreakdowns, useChannelDetail, useComments, useIdeas, useInvalidateYoutube } from "@/lib/youtube-hooks";

const DAY_FMT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" });
const DAY_LONG = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
const dayAxis = (d: string) => DAY_FMT.format(new Date(`${d}T00:00:00Z`));
const dayLong = (d: string) => DAY_LONG.format(new Date(`${d}T00:00:00Z`));
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatBig(Math.abs(n))}`;

export function ChannelDetail({ id, range }: { id: string; range: YtRange }) {
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = useChannelDetail(id, range);
  const notFound = error instanceof ApiError && error.status === 404;

  return (
    <PageShell>
      {data && !notFound && !error ? (
        <Body d={data} range={range} dimmed={isFetching && isPlaceholderData} />
      ) : (
        <>
          <PageHeader title="Chaîne YouTube" breadcrumbs={[{ label: "YouTube", href: "/youtube" }, { label: "Chaîne" }]} />
          {isPending ? (
            <div className="flex flex-col gap-4" role="status" aria-label="Chargement de la chaîne">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {[0, 1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-28 rounded-xl last:max-lg:col-span-2" />
                ))}
              </div>
              <Skeleton className="h-72 rounded-xl" />
              <Skeleton className="h-48 rounded-xl" />
            </div>
          ) : notFound ? (
            <EmptyState
              bordered
              icon={<SearchX />}
              title="Cette chaîne n'est plus suivie."
              action={
                <Link href="/youtube" className={buttonVariants({ variant: "outline" })}>
                  Retour à YouTube
                </Link>
              }
            />
          ) : (
            <ErrorState description={error?.message} onRetry={() => refetch()} retrying={isFetching} />
          )}
        </>
      )}
    </PageShell>
  );
}

type ChannelTab = "overview" | "videos" | "audience" | "ideas";

function Body({ d, range, dimmed }: { d: ChannelDetailDto; range: YtRange; dimmed: boolean }) {
  const c = d.channel;
  const owned = c.kind === "OWNED";
  const [tab, setTab] = useState<ChannelTab>("overview");
  const hasAudience = owned && !!d.window;
  const toFix = d.videos.filter((v) => v.issues > 0).length;

  return (
    <>
      <Header d={d} />
      {c.status !== "ACTIVE" && c.lastError && (
        <Alert
          variant="error"
          action={
            c.status === "NEEDS_REAUTH" && (
              <a href="/api/oauth/youtube/start" className={buttonVariants({ variant: "outline" })}>
                Reconnecter la chaîne
              </a>
            )
          }
        >
          {c.lastError}
        </Alert>
      )}
      {c.status === "ACTIVE" && c.lastError && <Alert variant="info">{c.lastError}</Alert>}

      <div className={cn("flex min-w-0 flex-col gap-6 transition-opacity", dimmed && "opacity-60")}>
        {owned && d.window && <YtRangeTabs basePath={`/youtube/${c.id}`} range={range} />}
        {owned ? d.window ? <OwnedKpis d={d} /> : <Alert variant="info">Les statistiques détaillées arrivent : YouTube Analytics est lu juste après la connexion (quelques minutes pour 2 ans d&apos;historique).</Alert> : <CompetitorKpis d={d} />}

        <Tabs value={tab} onValueChange={(v) => setTab(v as ChannelTab)} className="gap-6">
          <TabsList variant="line" containerClassName="border-b border-border">
            <TabsTrigger value="overview" className="px-3">
              Vue d&apos;ensemble
            </TabsTrigger>
            <TabsTrigger value="videos" className="px-3">
              Vidéos
              <span className="rounded-full bg-primary/12 px-1.5 text-xs font-semibold tabular-nums text-primary">{d.videos.length}</span>
              {toFix > 0 && <span className="text-xs text-warning max-sm:sr-only">· {toFix} à corriger</span>}
            </TabsTrigger>
            {hasAudience && (
              <TabsTrigger value="audience" className="px-3">
                <span>
                  Provenance<span className="max-sm:sr-only"> des vues</span>
                </span>
              </TabsTrigger>
            )}
            {owned && (
              <TabsTrigger value="ideas" className="px-3">
                <span>
                  Idées<span className="max-sm:sr-only"> et questions</span>
                </span>
              </TabsTrigger>
            )}
          </TabsList>

          <TabsContent value="overview" className="flex min-w-0 flex-col gap-6">
            {owned ? d.window && <OwnedStats d={d} range={range} /> : <CompetitorStats d={d} />}
            {owned && d.compare.length > 1 && <Compare d={d} />}
          </TabsContent>
          <TabsContent value="videos" keepMounted className="min-w-0">
            <Videos d={d} />
          </TabsContent>
          {hasAudience && (
            <TabsContent value="audience" className="min-w-0">
              <Breakdowns id={c.id} range={range} />
            </TabsContent>
          )}
          {owned && (
            <TabsContent value="ideas" keepMounted className="flex min-w-0 flex-col gap-6">
              <ChannelIdeas id={c.id} />
              {!c.isDemo && <Questions id={c.id} />}
            </TabsContent>
          )}
        </Tabs>

        <p className="type-caption text-muted-foreground">
          Chiffres publics relus {ago(c.lastSyncAt)}
          {owned && ` · statistiques détaillées ${ago(c.lastAnalyticsAt)} (YouTube les livre avec 2 à 3 jours de retard)`}
          {owned && c.lastReachAt && ` · impressions ${ago(c.lastReachAt)}`}.
        </p>
      </div>
    </>
  );
}

function Header({ d }: { d: ChannelDetailDto }) {
  const c = d.channel;
  const invalidate = useInvalidateYoutube();
  const [syncing, setSyncing] = useState(false);
  const sync = async () => {
    setSyncing(true);
    try {
      const r = await api<{ ok: boolean; skipped?: boolean; error?: string }>(`/api/youtube/channels/${c.id}/sync`, { method: "POST" });
      if (r.skipped) toast.info("Une actualisation est déjà en cours.");
      else if (!r.ok) toast.error(r.error ?? "Échec de l'actualisation.");
      else toast.success("Chaîne actualisée.");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSyncing(false);
    }
  };
  const canAuthorize = c.kind === "OWNED" && !c.isDemo && !c.canPublish;

  return (
    <PageHeader
      title={c.title}
      icon={<ChannelAvatar src={c.thumbnailUrl} title={c.title} size="sm" />}
      breadcrumbs={[{ label: "YouTube", href: "/youtube" }, { label: c.title }]}
      description={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <a href={`https://www.youtube.com/${c.handle ?? `channel/${c.channelId}`}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center rounded-sm break-all underline underline-offset-2 hover:text-foreground pointer-coarse:min-h-11">
            {c.handle ?? c.channelId}
          </a>
          <span>{formatBig(c.subscriberCount)} {plural(c.subscriberCount, "abonné")}</span>
          <span>{formatBig(c.videoCount)} {plural(c.videoCount, "vidéo")}</span>
          <ChannelStatus c={c} />
        </span>
      }
      actions={
        (canAuthorize || !c.isDemo) && (
          <>
            {canAuthorize && (
              <Button variant="outline" render={<a href="/api/oauth/youtube/start?write=1" />} nativeButton={false} title="Nécessaire pour publier des titres et descriptions traduits depuis le tableau de bord">
                <KeyRound aria-hidden /> Autoriser la publication
              </Button>
            )}
            {!c.isDemo && (
              <Button onClick={sync} loading={syncing}>
                {!syncing && <RefreshCw aria-hidden />} {syncing ? "Actualisation…" : "Actualiser"}
              </Button>
            )}
          </>
        )
      }
    />
  );
}

// ─────────────────────────────────────────────────────────────
// Chaîne à vous : statistiques détaillées
// ─────────────────────────────────────────────────────────────

type Metric = "views" | "minutesWatched" | "netSubscribers";
const METRIC_LABEL: Record<Metric, string> = { views: "Vues", minutesWatched: "Heures de visionnage", netSubscribers: "Abonnés nets" };

function OwnedKpis({ d }: { d: ChannelDetailDto }) {
  const t = d.totals!;
  const p = d.previous!;
  return (
    <section aria-label="Chiffres clés" className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      <StatCard
        label="Abonnés nets"
        value={signed(netSubscribers(t))}
        hint={
          <span className="flex flex-wrap items-center gap-x-2">
            <Delta current={netSubscribers(t)} previous={netSubscribers(p)} />
            <span>
              +{formatBig(t.subscribersGained)} / −{formatBig(t.subscribersLost)}
            </span>
          </span>
        }
      />
      <StatCard label="Vues" value={formatBig(t.views)} hint={<Delta current={t.views} previous={p.views} />} />
      <StatCard label="Heures de visionnage" value={formatHours(t.minutesWatched)} hint={<Delta current={t.minutesWatched} previous={p.minutesWatched} />} />
      <StatCard label="Impressions" help="Nombre de fois où vos miniatures ont été montrées sur YouTube." value={d.reach ? formatBig(d.reach.impressions) : "—"} hint={d.reach ? <Delta current={d.reach.impressions} previous={d.reach.previousImpressions} /> : "arrivent sous 48 h"} />
      <StatCard
        label="Taux de clic des miniatures"
        help="Part des miniatures montrées qui ont été cliquées."
        value={formatPct(d.reach?.ctr ?? null)}
        hint={d.reach?.previousCtr != null ? `avant : ${formatPct(d.reach.previousCtr)}` : "moyenne YouTube : 2 à 10 %"}
        className="col-span-2 lg:col-span-1"
      />
    </section>
  );
}

function OwnedStats({ d, range }: { d: ChannelDetailDto; range: YtRange }) {
  const [metric, setMetric] = useState<Metric>("views");
  const w = d.window!;

  const points: ChartPoint[] = d.series.map((s) => ({ label: dayLong(s.day), axis: dayAxis(s.day), value: metric === "minutesWatched" ? s.minutesWatched / 60 : s[metric] }));
  const fmt = (v: number) => (metric === "minutesWatched" ? `${formatBig(Math.round(v))} h` : formatBig(Math.round(v)));

  return (
    <>
      <Section title={`${METRIC_LABEL[metric]} par jour — ${YT_RANGE_LABEL[range]}`} hint={`Jusqu'au ${dayAxis(w.end)}`}>
        <SegmentedControl label="Indicateur du graphique" size="sm" className="mb-3" value={metric} onValueChange={setMetric} options={(Object.keys(METRIC_LABEL) as Metric[]).map((m) => ({ value: m, label: METRIC_LABEL[m] }))} />
        <LineChart points={points} format={fmt} valueLabel={METRIC_LABEL[metric].toLowerCase()} caption={`${METRIC_LABEL[metric]} par jour sur ${YT_RANGE_LABEL[range]}`} />
      </Section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Section title="Par format" hint="Les Shorts recrutent, les vidéos longues font les heures (et la monétisation).">
          {d.split.length === 0 ? (
            <p className="text-sm text-muted-foreground">Répartition non fournie par YouTube pour cette chaîne.</p>
          ) : (
            <ul className="divide-y divide-border">
              {d.split.map((s) => (
                <li key={s.type} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 text-sm first:pt-0 last:pb-0">
                  <span>{CONTENT_TYPE_LABEL[s.type]}</span>
                  <span className="flex flex-wrap items-baseline justify-end gap-x-2">
                    <span className="font-medium tabular-nums">{formatBig(s.views)} {plural(s.views, "vue")}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{formatHours(s.minutesWatched)}</span>
                    <Delta current={s.views} previous={s.previousViews} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Monetization d={d} />
        <Projections d={d} />
      </div>
    </>
  );
}

function Monetization({ d }: { d: ChannelDetailDto }) {
  if (!d.monetization) return null;
  const next = d.monetization.find((t) => !t.reached) ?? d.monetization[d.monetization.length - 1];
  return (
    <Section title="Vers la monétisation" hint={`${next.name} : ${next.perks}.`}>
      {next.reached ? (
        <p className="text-sm text-success">Les conditions du Programme Partenaire sont remplies : vous pouvez faire votre demande dans YouTube Studio → Gagner de l&apos;argent.</p>
      ) : (
        <div className="space-y-3">
          {next.requirements.map((r) => (
            <Progress key={r.label} label={r.label} current={r.current} target={r.target} />
          ))}
          <p className="text-xs text-muted-foreground">Puis l&apos;une des deux :</p>
          {next.alternatives.map((r) => (
            <Progress key={r.label} label={r.label} current={r.current} target={r.target} />
          ))}
        </div>
      )}
    </Section>
  );
}

function Projections({ d }: { d: ChannelDetailDto }) {
  return (
    <Section title="Prochains paliers" hint="Au rythme d'abonnés nets de la période choisie.">
      <ul className="space-y-2 text-sm">
        {d.projections.map((p) => (
          <li key={p.target} className="flex items-baseline justify-between gap-2">
            <span className="font-medium tabular-nums">{formatBig(p.target)} {plural(p.target, "abonné")}</span>
            <span className="text-muted-foreground">{p.date ? `vers le ${new Date(`${p.date}T00:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" })}` : "pas à ce rythme"}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// Chaîne concurrente : abonnés relevés chaque jour
// ─────────────────────────────────────────────────────────────

function CompetitorKpis({ d }: { d: ChannelDetailDto }) {
  const c = d.channel;
  return (
    <section aria-label="Chiffres clés" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatCard label="Abonnés" value={formatBig(c.subscriberCount)} hint="arrondis par YouTube" />
      <StatCard label="30 derniers jours" value={c.subs30 === null ? "—" : signed(c.subs30)} hint={c.subs30 === null ? "il faut une semaine de relevés" : plural(c.subs30, "abonné gagné", "abonnés gagnés")} />
      <StatCard label="Vidéos publiées (30 j)" value={String(c.uploads30)} />
      <StatCard label="Vues médianes" help="La moitié de ses vidéos font plus, l'autre moitié moins." value={c.medianViews === null ? "—" : formatBig(Math.round(c.medianViews))} hint="par vidéo, hors lancement" />
    </section>
  );
}

function CompetitorStats({ d }: { d: ChannelDetailDto }) {
  const s = d.subscriberSeries;
  const points: ChartPoint[] = s.map((x) => ({ label: dayLong(x.day), axis: dayAxis(x.day), value: x.subscribers }));
  if (s.length < 2) return <EmptyState bordered title="La courbe des abonnés arrive" description="Il faut au moins deux jours de relevés pour la dessiner." />;
  return (
    <Section title="Abonnés, relevés chaque jour">
      <LineChart points={points} format={(v) => formatBig(Math.round(v))} valueLabel="abonnés" caption="Abonnés relevés chaque jour" />
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// Vidéos
// ─────────────────────────────────────────────────────────────

type Sort = "date" | "views" | "outlier";

function Videos({ d }: { d: ChannelDetailDto }) {
  const owned = d.channel.kind === "OWNED";
  const [format, setFormat] = useState<VideoFormat | "">("");
  const [sort, setSort] = useState<Sort>("date");
  const [limit, setLimit] = useState(25);
  const videos = useMemo(() => {
    const list = d.videos.filter((v) => !format || v.format === format);
    if (sort === "views") list.sort((a, b) => b.views - a.views);
    if (sort === "outlier") list.sort((a, b) => (b.outlier ?? -1) - (a.outlier ?? -1));
    return list;
  }, [d.videos, format, sort]);
  const formats = [...new Set(d.videos.map((v) => v.format))];

  return (
    <Section title="Vidéos" hint="Le score compare chaque vidéo à la médiane de ses voisines du même format : ×2 = deux fois les vues habituelles. Les vidéos de moins de 7 jours sont « en lancement ».">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {formats.length > 1 && (
          <NativeSelect aria-label="Filtrer par format" value={format} onChange={(e) => setFormat(e.target.value as VideoFormat | "")} className="w-full sm:w-44">
            <option value="">Tous les formats</option>
            {formats.map((f) => (
              <option key={f} value={f}>
                {FORMAT_LABEL[f]}
              </option>
            ))}
          </NativeSelect>
        )}
        <NativeSelect aria-label="Trier par" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="w-full sm:w-52">
          <option value="date">Les plus récentes</option>
          <option value="views">Les plus vues</option>
          <option value="outlier">Les plus gros succès</option>
        </NativeSelect>
      </div>
      {videos.length === 0 ? (
        d.videos.length > 0 ? (
          <EmptyState
            bordered
            icon={<Video />}
            title="Aucune vidéo dans ce format"
            action={
              <Button variant="outline" onClick={() => setFormat("")}>
                Voir tous les formats
              </Button>
            }
          />
        ) : (
          <EmptyState bordered icon={<Video />} title="Aucune vidéo pour l'instant" description="Elles arrivent à la première synchronisation." />
        )
      ) : (
        <>
          <Table mobileCards scrollLabel="Vidéos de la chaîne">
            <TableHeader>
              <TableRow>
                <TableHead>Vidéo</TableHead>
                <TableHead numeric>Vues</TableHead>
                <TableHead numeric>Score</TableHead>
                {owned && <TableHead numeric>Taux de clic</TableHead>}
                {owned && <TableHead numeric>Regardée</TableHead>}
                {owned && <TableHead numeric>Abonnés</TableHead>}
                {!owned && <TableHead numeric>J&apos;aime</TableHead>}
                <TableHead numeric>Diagnostic</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {videos.slice(0, limit).map((v) => (
                <VideoRow key={v.id} v={v} owned={owned} />
              ))}
            </TableBody>
          </Table>
          {videos.length > limit && (
            <div className="pt-3 text-center">
              <Button variant="outline" onClick={() => setLimit((l) => l + 50)}>
                Afficher plus de vidéos ({videos.length - limit} {plural(videos.length - limit, "restante")})
              </Button>
            </div>
          )}
        </>
      )}
    </Section>
  );
}

function VideoRow({ v, owned }: { v: VideoRowDto; owned: boolean }) {
  return (
    <TableRow className="max-md:grid! max-md:grid-cols-2">
      <TableCell className="max-md:col-span-2">
        <Link href={`/youtube/videos/${v.videoId}`} className="group flex min-w-0 gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <Thumb src={v.thumbnailUrl} className="w-24 self-start" />
          <span className="min-w-0 md:min-w-40">
            <span className="line-clamp-2 font-medium group-hover:underline">{v.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <FormatBadge format={v.format} />
              {shortDate(v.publishedAt)}
              <LaunchBadge launch={v.launch} />
            </span>
          </span>
        </Link>
      </TableCell>
      <TableCell numeric label="Vues" className="whitespace-nowrap">
        {formatBig(v.views)}
      </TableCell>
      <TableCell numeric label="Score">
        <OutlierBadge score={v.outlier} tier={v.tier} />
      </TableCell>
      {owned && (
        <TableCell numeric label="Taux de clic">
          {formatPct(v.ctr)}
        </TableCell>
      )}
      {owned && (
        <TableCell numeric label="Regardée">
          {v.avgViewPercent === null ? "—" : `${Math.round(v.avgViewPercent)} %`}
        </TableCell>
      )}
      {owned && (
        <TableCell numeric label="Abonnés">
          {v.subscribersGained === null ? "—" : `+${formatBig(v.subscribersGained)}`}
        </TableCell>
      )}
      {!owned && (
        <TableCell numeric label="J'aime">
          {formatBig(v.likes)}
        </TableCell>
      )}
      <TableCell numeric label="Diagnostic">
        {v.issues > 0 ? <Badge variant="warning">{v.issues} à corriger</Badge> : <span className="text-muted-foreground">—</span>}
      </TableCell>
    </TableRow>
  );
}

// ─────────────────────────────────────────────────────────────
// Provenance des vues
// ─────────────────────────────────────────────────────────────

const rowsOf = (list: LabeledValue[]) => list.map((r) => ({ label: r.label, value: r.views }));

function Breakdowns({ id, range }: { id: string; range: YtRange }) {
  const { data, isPending, error, refetch, isFetching } = useBreakdowns(id, range, true);
  const b = data?.breakdowns;
  if (isPending) {
    return (
      <div className="grid gap-4 md:grid-cols-2" role="status" aria-label="Chargement de la provenance des vues">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-56 rounded-xl" />
        ))}
      </div>
    );
  }
  if (error) return <ErrorState title="Impossible de lire la provenance des vues" description={error.message} onRetry={() => refetch()} retrying={isFetching} />;
  if (!b) return <EmptyState bordered title="Provenance des vues indisponible" description="YouTube n'a rien fourni pour cette période." />;
  return (
    <div className="space-y-4">
      <h2 className="type-section-title">D&apos;où viennent les vues — {YT_RANGE_LABEL[range]}</h2>
      {b.errors.length > 0 && <Alert variant="info">Certaines parties n&apos;ont pas pu être lues : {b.errors.join(" · ")}</Alert>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <BarList title="Sources de trafic" valueLabel="Vues" rows={rowsOf(b.traffic)} empty="Aucune donnée." />
        <BarList title="Recherches YouTube qui vous trouvent" valueLabel="Vues" rows={rowsOf(b.searchTerms)} empty="Aucune recherche sur cette période." />
        <BarList title="Vidéos qui vous recommandent" valueLabel="Vues" rows={rowsOf(b.suggestedBy)} empty="Aucune suggestion mesurée." />
        <BarList title="Sites externes" valueLabel="Vues" rows={rowsOf(b.external)} empty="Aucun site externe." />
        <div className="min-w-0 space-y-4">
          <BarList title="Pays" valueLabel="Vues" rows={rowsOf(b.countries)} empty="Aucun pays." />
          <LanguageShares b={b} />
        </div>
        <div className="min-w-0 space-y-4">
          <BarList title="Appareils" valueLabel="Vues" rows={rowsOf(b.devices)} empty="Aucun appareil." />
          <Audience b={b} />
        </div>
      </div>
    </div>
  );
}

function LanguageShares({ b }: { b: BreakdownsDto }) {
  return (
    <Section title="Public des langues doublées" hint="Part des vues venant des pays de chaque langue : la marge que le doublage peut aller chercher.">
      <ul className="space-y-2 text-sm">
        {DUB_LANGUAGES.map((l) => (
          <li key={l} className="flex items-baseline justify-between">
            <span>{DUB_LABEL[l]}</span>
            <span className="tabular-nums text-muted-foreground">{formatPct(b.languageShares[l])}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Audience({ b }: { b: BreakdownsDto }) {
  const total = b.subscribed ? b.subscribed.subscribed + b.subscribed.notSubscribed : 0;
  return (
    <Section title="Public">
      {b.subscribed && total > 0 && (
        <p className="mb-3 text-sm">
          <span className="font-medium tabular-nums">{formatPct(b.subscribed.notSubscribed / total, 0)}</span> des vues viennent de personnes <span className="font-medium">non abonnées</span> : autant de personnes à convertir.
        </p>
      )}
      {b.demographics.length === 0 ? (
        <p className="text-sm text-muted-foreground">YouTube ne fournit l&apos;âge et le genre qu&apos;au-delà d&apos;un certain volume de vues.</p>
      ) : (
        <Table density="compact">
          <caption className="sr-only">Répartition du public par âge et genre (en % des spectateurs connectés)</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Âge</TableHead>
              <TableHead numeric>Hommes</TableHead>
              <TableHead numeric>Femmes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {b.demographics.map((r) => (
              <TableRow key={r.age}>
                <TableHead scope="row">{r.age}</TableHead>
                <TableCell numeric>{Math.round(r.male * 10) / 10} %</TableCell>
                <TableCell numeric>{Math.round(r.female * 10) / 10} %</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// Comparaison, idées, questions
// ─────────────────────────────────────────────────────────────

function Compare({ d }: { d: ChannelDetailDto }) {
  return (
    <Section title="Vous face à votre veille" hint="Abonnés, croissance sur 30 jours, rythme de publication et vues médianes par vidéo.">
      <Table mobileCards scrollLabel="Comparaison des chaînes">
        <TableHeader>
          <TableRow>
            <TableHead>Chaîne</TableHead>
            <TableHead numeric>Abonnés</TableHead>
            <TableHead numeric>30 j</TableHead>
            <TableHead numeric>Vidéos / 30 j</TableHead>
            <TableHead numeric>Vues médianes</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {d.compare.map((r) => (
            <TableRow key={r.id} data-state={r.isYou ? "selected" : undefined} className={cn("max-md:grid! max-md:grid-cols-2", r.isYou && "max-md:border-primary")}>
              <TableCell className="max-md:col-span-2">
                <Link href={`/youtube/${r.id}`} className="flex min-w-0 items-center gap-2 rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
                  <ChannelAvatar src={r.thumbnailUrl} title={r.title} size="sm" />
                  <span className="min-w-0 truncate font-medium">{r.title}</span>
                  {r.isYou && <Badge variant="outline">vous</Badge>}
                </Link>
              </TableCell>
              <TableCell numeric label="Abonnés">
                {formatBig(r.subscriberCount)}
              </TableCell>
              <TableCell numeric label="30 j">
                {r.subs30 === null ? "—" : signed(r.subs30)}
              </TableCell>
              <TableCell numeric label="Vidéos / 30 j">
                {r.uploads30}
              </TableCell>
              <TableCell numeric label="Vues médianes">
                {r.medianViews === null ? "—" : formatBig(Math.round(r.medianViews))}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
  );
}

function ChannelIdeas({ id }: { id: string }) {
  const { data, isPending, error, refetch, isFetching } = useIdeas("NEW", id);
  const ideas = (data?.ideas ?? []).slice(0, 6);
  return (
    <Section
      title="Idées pour cette chaîne"
      action={
        <Link href="/youtube/ideas" className={buttonVariants({ variant: "outline", size: "sm" })}>
          Toutes les idées
        </Link>
      }
    >
      {isPending ? (
        <Skeleton className="h-20" />
      ) : error ? (
        <ErrorState description={error.message} onRetry={() => refetch()} retrying={isFetching} />
      ) : ideas.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune idée à trier pour cette chaîne pour l&apos;instant.</p>
      ) : (
        <ul className="-my-3 divide-y divide-border">
          {ideas.map((i) => (
            <IdeaRow key={i.id} idea={i} compact />
          ))}
        </ul>
      )}
    </Section>
  );
}

function Questions({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const { data, isFetching, error, refetch } = useComments(id, open);
  const questions = (data?.comments ?? []).filter((c) => c.isQuestion && c.replies === 0);
  return (
    <Section
      title="Questions sans réponse"
      hint="Répondre vite aux commentaires (surtout dans les premières heures) augmente l'engagement ; les questions qui reviennent sont vos prochaines vidéos."
      action={
        !open && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            <MessageCircleQuestion aria-hidden /> Charger les commentaires
          </Button>
        )
      }
    >
      {!open ? (
        <p className="text-sm text-muted-foreground">Les 200 derniers commentaires de la chaîne, lus à la demande.</p>
      ) : isFetching && !data ? (
        <Skeleton className="h-24" role="status" aria-label="Chargement des commentaires" />
      ) : error ? (
        <ErrorState description={error.message} onRetry={() => refetch()} retrying={isFetching} />
      ) : questions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune question en attente de réponse.</p>
      ) : (
        <ul className="-my-2 divide-y divide-border/60">
          {questions.slice(0, 20).map((q) => (
            <li key={q.id} className="py-2">
              <p className="text-sm">{q.text}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {q.author} · {shortDate(q.publishedAt)} · {q.likes} j&apos;aime ·{" "}
                <a href={`https://www.youtube.com/watch?v=${q.videoId}&lc=${q.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center underline underline-offset-2 hover:text-foreground pointer-coarse:min-h-11">
                  répondre sur YouTube{q.videoTitle ? ` (« ${q.videoTitle.slice(0, 40)} »)` : ""}
                </a>
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
