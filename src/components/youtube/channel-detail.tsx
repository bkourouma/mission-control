"use client";

import { ArrowLeft, KeyRound, MessageCircleQuestion, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BarList, Delta, StatTile } from "@/components/seo/ui/stat-parts";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ChannelStatus } from "@/components/youtube/youtube-overview";
import { IdeaRow } from "@/components/youtube/ideas-view";
import { LineChart, type ChartPoint } from "@/components/youtube/line-chart";
import { ChannelAvatar, FormatBadge, LaunchBadge, Notice, OutlierBadge, Progress, Section, Thumb, YtRangeTabs } from "@/components/youtube/parts";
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
  const { data, error, isPending, isFetching, isPlaceholderData } = useChannelDetail(id, range);
  const notFound = error instanceof ApiError && error.status === 404;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
      <Link href="/youtube" className="inline-flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground pointer-coarse:min-h-10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <ArrowLeft className="size-4" aria-hidden /> YouTube
      </Link>
      {isPending ? (
        <div className="space-y-3">
          <Skeleton className="h-14 w-72" />
          <div className="grid gap-3 sm:grid-cols-4" role="status" aria-label="Chargement de la chaîne">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-64" />
        </div>
      ) : notFound ? (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Chaîne introuvable</h1>
          <Notice tone="error">Cette chaîne n&apos;est plus suivie.</Notice>
        </>
      ) : error ? (
        <Notice tone="error">{error.message}</Notice>
      ) : (
        data && <Body d={data} range={range} dimmed={isFetching && isPlaceholderData} />
      )}
    </div>
  );
}

function Body({ d, range, dimmed }: { d: ChannelDetailDto; range: YtRange; dimmed: boolean }) {
  const c = d.channel;
  const owned = c.kind === "OWNED";
  return (
    <>
      <Header d={d} range={range} />
      {c.status !== "ACTIVE" && c.lastError && (
        <Notice tone="error">
          {c.lastError}
          {c.status === "NEEDS_REAUTH" && (
            <>
              {" "}
              <a href="/api/oauth/youtube/start" className="font-medium underline">
                Reconnecter la chaîne
              </a>
            </>
          )}
        </Notice>
      )}
      {c.status === "ACTIVE" && c.lastError && <Notice tone="info">{c.lastError}</Notice>}

      <div className={cn("space-y-6 transition-opacity", dimmed && "opacity-60")}>
        {owned ? d.window ? <OwnedStats d={d} range={range} /> : <Notice tone="info">Les statistiques détaillées arrivent : YouTube Analytics est lu juste après la connexion (quelques minutes pour 2 ans d&apos;historique).</Notice> : <CompetitorStats d={d} />}
        <Videos d={d} />
        {owned && d.window && <Breakdowns id={c.id} range={range} />}
        {owned && d.compare.length > 1 && <Compare d={d} />}
        {owned && <ChannelIdeas id={c.id} />}
        {owned && !c.isDemo && <Questions id={c.id} />}
        <p className="text-xs text-muted-foreground">
          Chiffres publics relus {ago(c.lastSyncAt)}
          {owned && ` · statistiques détaillées ${ago(c.lastAnalyticsAt)} (YouTube les livre avec 2 à 3 jours de retard)`}
          {owned && c.lastReachAt && ` · impressions ${ago(c.lastReachAt)}`}.
        </p>
      </div>
    </>
  );
}

function Header({ d, range }: { d: ChannelDetailDto; range: YtRange }) {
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

  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex items-center gap-3">
        <ChannelAvatar src={c.thumbnailUrl} title={c.title} size="lg" />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{c.title}</h1>
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            <a href={`https://www.youtube.com/${c.handle ?? `channel/${c.channelId}`}`} target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">
              {c.handle ?? c.channelId}
            </a>
            <span>{formatBig(c.subscriberCount)} abonnés</span>
            <span>{formatBig(c.videoCount)} vidéos</span>
            <ChannelStatus c={c} />
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {c.kind === "OWNED" && !c.isDemo && !c.canPublish && (
          <Button variant="outline" size="sm" render={<a href="/api/oauth/youtube/start?write=1" />} nativeButton={false} title="Nécessaire pour publier des titres et descriptions traduits depuis le dashboard">
            <KeyRound aria-hidden /> Autoriser la publication
          </Button>
        )}
        {!c.isDemo && (
          <Button variant="outline" size="sm" onClick={sync} disabled={syncing} aria-busy={syncing}>
            <RefreshCw className={cn(syncing && "animate-spin")} aria-hidden /> {syncing ? "Actualisation…" : "Actualiser"}
          </Button>
        )}
        {c.kind === "OWNED" && d.window && <YtRangeTabs basePath={`/youtube/${c.id}`} range={range} />}
      </div>
    </header>
  );
}

// ─────────────────────────────────────────────────────────────
// Chaîne à toi : statistiques détaillées
// ─────────────────────────────────────────────────────────────

type Metric = "views" | "minutesWatched" | "netSubscribers";
const METRIC_LABEL: Record<Metric, string> = { views: "Vues", minutesWatched: "Heures de visionnage", netSubscribers: "Abonnés nets" };

function OwnedStats({ d, range }: { d: ChannelDetailDto; range: YtRange }) {
  const [metric, setMetric] = useState<Metric>("views");
  const t = d.totals!;
  const p = d.previous!;
  const w = d.window!;

  const points: ChartPoint[] = d.series.map((s) => ({ label: dayLong(s.day), axis: dayAxis(s.day), value: metric === "minutesWatched" ? s.minutesWatched / 60 : s[metric] }));
  const fmt = (v: number) => (metric === "minutesWatched" ? `${formatBig(Math.round(v))} h` : formatBig(Math.round(v)));

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatTile label="Abonnés nets" value={signed(netSubscribers(t))} hint={`+${formatBig(t.subscribersGained)} / −${formatBig(t.subscribersLost)}`}>
          <span className="flex flex-wrap items-center gap-x-2">
            <Delta current={netSubscribers(t)} previous={netSubscribers(p)} />
            <span className="text-xs text-muted-foreground">
              +{formatBig(t.subscribersGained)} / −{formatBig(t.subscribersLost)}
            </span>
          </span>
        </StatTile>
        <StatTile label="Vues" value={formatBig(t.views)}>
          <Delta current={t.views} previous={p.views} />
        </StatTile>
        <StatTile label="Heures de visionnage" value={formatHours(t.minutesWatched)}>
          <Delta current={t.minutesWatched} previous={p.minutesWatched} />
        </StatTile>
        <StatTile label="Impressions" value={d.reach ? formatBig(d.reach.impressions) : "—"} hint={d.reach ? undefined : "arrivent sous 48 h"}>
          {d.reach && <Delta current={d.reach.impressions} previous={d.reach.previousImpressions} />}
        </StatTile>
        <StatTile label="Taux de clic des miniatures" value={formatPct(d.reach?.ctr ?? null)} hint={d.reach?.previousCtr != null ? `avant : ${formatPct(d.reach.previousCtr)}` : "moyenne YouTube : 2 à 10 %"} className="col-span-2 lg:col-span-1" />
      </div>

      <section className="rounded-xl border border-border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {METRIC_LABEL[metric]} par jour — {YT_RANGE_LABEL[range]} <span className="font-normal text-muted-foreground">(jusqu&apos;au {dayAxis(w.end)})</span>
          </h2>
          <nav aria-label="Indicateur du graphique" className="flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted/60 p-1">
            {(Object.keys(METRIC_LABEL) as Metric[]).map((m) => (
              <button key={m} type="button" aria-pressed={m === metric} onClick={() => setMetric(m)} className={cn("rounded-md px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground pointer-coarse:min-h-10 pointer-coarse:py-2.5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50", m === metric && "bg-card font-medium text-foreground shadow-sm")}>
                {METRIC_LABEL[m]}
              </button>
            ))}
          </nav>
        </div>
        <LineChart points={points} format={fmt} valueLabel={METRIC_LABEL[metric].toLowerCase()} caption={`${METRIC_LABEL[metric]} par jour sur ${YT_RANGE_LABEL[range]}`} />
      </section>

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Par format" hint="Les Shorts recrutent, les vidéos longues font les heures (et la monétisation).">
          {d.split.length === 0 ? (
            <p className="text-sm text-muted-foreground">Répartition non fournie par YouTube pour cette chaîne.</p>
          ) : (
            <ul className="space-y-3">
              {d.split.map((s) => (
                <li key={s.type} className="flex items-baseline justify-between gap-2 text-sm">
                  <span>{CONTENT_TYPE_LABEL[s.type]}</span>
                  <span className="text-right">
                    <span className="font-medium tabular-nums">{formatBig(s.views)} vues</span>
                    <span className="ml-2 text-xs text-muted-foreground tabular-nums">{formatHours(s.minutesWatched)}</span>
                    <span className="ml-2">
                      <Delta current={s.views} previous={s.previousViews} />
                    </span>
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
        <p className="text-sm text-ok">Les conditions du Programme Partenaire sont remplies : tu peux faire ta demande dans YouTube Studio → Gagner de l&apos;argent.</p>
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
            <span className="font-medium tabular-nums">{formatBig(p.target)} abonnés</span>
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

function CompetitorStats({ d }: { d: ChannelDetailDto }) {
  const s = d.subscriberSeries;
  const points: ChartPoint[] = s.map((x) => ({ label: dayLong(x.day), axis: dayAxis(x.day), value: x.subscribers }));
  const c = d.channel;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Abonnés" value={formatBig(c.subscriberCount)} hint="arrondis par YouTube" />
        <StatTile label="30 derniers jours" value={c.subs30 === null ? "—" : signed(c.subs30)} hint={c.subs30 === null ? "il faut une semaine de relevés" : "abonnés gagnés"} />
        <StatTile label="Vidéos publiées (30 j)" value={String(c.uploads30)} />
        <StatTile label="Vues médianes" value={c.medianViews === null ? "—" : formatBig(Math.round(c.medianViews))} hint="par vidéo, hors lancement" />
      </div>
      {s.length >= 2 && (
        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="mb-3 text-sm font-semibold">Abonnés, relevés chaque jour</h2>
          <LineChart points={points} format={(v) => formatBig(Math.round(v))} valueLabel="abonnés" caption="Abonnés relevés chaque jour" />
        </section>
      )}
    </>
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
    <Section
      title="Vidéos"
      hint="Le score compare chaque vidéo à la médiane de ses voisines du même format : ×2 = deux fois les vues habituelles. Les vidéos de moins de 7 jours sont « en lancement »."
      action={
        <div className="flex flex-wrap items-center gap-2">
          {formats.length > 1 && (
            <NativeSelect aria-label="Filtrer par format" value={format} onChange={(e) => setFormat(e.target.value as VideoFormat | "")} className="w-36">
              <option value="">Tous les formats</option>
              {formats.map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABEL[f]}
                </option>
              ))}
            </NativeSelect>
          )}
          <NativeSelect aria-label="Trier par" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="w-44">
            <option value="date">Les plus récentes</option>
            <option value="views">Les plus vues</option>
            <option value="outlier">Les plus gros succès</option>
          </NativeSelect>
        </div>
      }
    >
      {videos.length === 0 ? (
        <p className="text-sm text-muted-foreground">{d.videos.length > 0 ? "Aucune vidéo dans ce format. Choisis « Tous les formats » pour tout voir." : "Aucune vidéo pour l'instant (elles arrivent à la première synchronisation)."}</p>
      ) : (
        <div className="relative -mx-4 -my-4 overflow-x-auto" role="region" aria-label="Vidéos de la chaîne (défilement horizontal)" tabIndex={0}>
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="px-4 py-2 font-normal">Vidéo</th>
                <th scope="col" className="px-2 py-2 text-right font-normal">Vues</th>
                <th scope="col" className="px-2 py-2 text-right font-normal">Score</th>
                {owned && <th scope="col" className="px-2 py-2 text-right font-normal">Taux de clic</th>}
                {owned && <th scope="col" className="px-2 py-2 text-right font-normal">Regardée</th>}
                {owned && <th scope="col" className="px-2 py-2 text-right font-normal">Abonnés</th>}
                {!owned && <th scope="col" className="px-2 py-2 text-right font-normal">J&apos;aime</th>}
                <th scope="col" className="px-4 py-2 text-right font-normal">Diagnostic</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {videos.slice(0, limit).map((v) => (
                <VideoRow key={v.id} v={v} owned={owned} />
              ))}
            </tbody>
          </table>
          {videos.length > limit && (
            <div className="border-t border-border p-3 text-center">
              <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + 50)}>
                Afficher plus de vidéos ({videos.length - limit} restantes)
              </Button>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function VideoRow({ v, owned }: { v: VideoRowDto; owned: boolean }) {
  return (
    <tr className="align-top">
      <td className="px-4 py-2">
        <Link href={`/youtube/videos/${v.videoId}`} className="group flex gap-3 rounded-sm focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <Thumb src={v.thumbnailUrl} className="w-24" />
          <span className="min-w-0">
            <span className="line-clamp-2 font-medium group-hover:underline">{v.title}</span>
            <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <FormatBadge format={v.format} />
              {shortDate(v.publishedAt)}
              <LaunchBadge launch={v.launch} />
            </span>
          </span>
        </Link>
      </td>
      <td className="px-2 py-2 text-right tabular-nums">{formatBig(v.views)}</td>
      <td className="px-2 py-2 text-right">
        <OutlierBadge score={v.outlier} tier={v.tier} />
      </td>
      {owned && <td className="px-2 py-2 text-right tabular-nums">{formatPct(v.ctr)}</td>}
      {owned && <td className="px-2 py-2 text-right tabular-nums">{v.avgViewPercent === null ? "—" : `${Math.round(v.avgViewPercent)} %`}</td>}
      {owned && <td className="px-2 py-2 text-right tabular-nums">{v.subscribersGained === null ? "—" : `+${formatBig(v.subscribersGained)}`}</td>}
      {!owned && <td className="px-2 py-2 text-right tabular-nums">{formatBig(v.likes)}</td>}
      <td className="px-4 py-2 text-right text-xs">{v.issues > 0 ? <span className="rounded-md bg-high/15 px-1.5 py-0.5 font-medium text-high">{v.issues} à corriger</span> : <span className="text-muted-foreground">—</span>}</td>
    </tr>
  );
}

// ─────────────────────────────────────────────────────────────
// Provenance des vues
// ─────────────────────────────────────────────────────────────

const rowsOf = (list: LabeledValue[]) => list.map((r) => ({ label: r.label, value: r.views }));

function Breakdowns({ id, range }: { id: string; range: YtRange }) {
  const { data, isPending, error } = useBreakdowns(id, range, true);
  const b = data?.breakdowns;
  if (isPending) return <Skeleton className="h-64" />;
  if (error) return <Notice tone="error">Provenance des vues : {error.message}</Notice>;
  if (!b) return null;
  return (
    <div className="space-y-4">
      <h2 className="text-base font-semibold">D&apos;où viennent les vues — {YT_RANGE_LABEL[range]}</h2>
      {b.errors.length > 0 && <Notice tone="info">Certaines parties n&apos;ont pas pu être lues : {b.errors.join(" · ")}</Notice>}
      <div className="grid gap-4 md:grid-cols-2">
        <BarList title="Sources de trafic" valueLabel="Vues" rows={rowsOf(b.traffic)} empty="Aucune donnée." />
        <BarList title="Recherches YouTube qui te trouvent" valueLabel="Vues" rows={rowsOf(b.searchTerms)} empty="Aucune recherche sur cette période." />
        <BarList title="Vidéos qui te recommandent" valueLabel="Vues" rows={rowsOf(b.suggestedBy)} empty="Aucune suggestion mesurée." />
        <BarList title="Sites externes" valueLabel="Vues" rows={rowsOf(b.external)} empty="Aucun site externe." />
        <div className="space-y-4">
          <BarList title="Pays" valueLabel="Vues" rows={rowsOf(b.countries)} empty="Aucun pays." />
          <LanguageShares b={b} />
        </div>
        <div className="space-y-4">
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
        <table className="w-full text-sm">
          <caption className="sr-only">Répartition du public par âge et genre (en % des spectateurs connectés)</caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 font-normal">Âge</th>
              <th scope="col" className="py-1 text-right font-normal">Hommes</th>
              <th scope="col" className="py-1 text-right font-normal">Femmes</th>
            </tr>
          </thead>
          <tbody>
            {b.demographics.map((r) => (
              <tr key={r.age}>
                <th scope="row" className="py-1 font-normal">{r.age}</th>
                <td className="py-1 text-right tabular-nums">{Math.round(r.male * 10) / 10} %</td>
                <td className="py-1 text-right tabular-nums">{Math.round(r.female * 10) / 10} %</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

// ─────────────────────────────────────────────────────────────
// Comparaison, idées, questions
// ─────────────────────────────────────────────────────────────

function Compare({ d }: { d: ChannelDetailDto }) {
  return (
    <Section title="Toi face à ta veille" hint="Abonnés, croissance sur 30 jours, rythme de publication et vues médianes par vidéo.">
      <div className="relative -mx-4 -my-4 overflow-x-auto" role="region" aria-label="Comparaison des chaînes (défilement horizontal)" tabIndex={0}>
        <table className="w-full min-w-[560px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b border-border">
              <th scope="col" className="px-4 py-2 font-normal">Chaîne</th>
              <th scope="col" className="px-2 py-2 text-right font-normal">Abonnés</th>
              <th scope="col" className="px-2 py-2 text-right font-normal">30 j</th>
              <th scope="col" className="px-2 py-2 text-right font-normal">Vidéos / 30 j</th>
              <th scope="col" className="px-4 py-2 text-right font-normal">Vues médianes</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {d.compare.map((r) => (
              <tr key={r.id} className={cn(r.isYou && "bg-primary/5")}>
                <td className="px-4 py-2">
                  <Link href={`/youtube/${r.id}`} className="flex items-center gap-2 hover:underline">
                    <ChannelAvatar src={r.thumbnailUrl} title={r.title} size="sm" />
                    <span className="truncate font-medium">{r.title}</span>
                    {r.isYou && <span className="text-xs text-muted-foreground">(toi)</span>}
                  </Link>
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{formatBig(r.subscriberCount)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{r.subs30 === null ? "—" : signed(r.subs30)}</td>
                <td className="px-2 py-2 text-right tabular-nums">{r.uploads30}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.medianViews === null ? "—" : formatBig(Math.round(r.medianViews))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function ChannelIdeas({ id }: { id: string }) {
  const { data } = useIdeas("NEW", id);
  const ideas = (data?.ideas ?? []).slice(0, 6);
  if (!ideas.length) return null;
  return (
    <Section
      title="Idées pour cette chaîne"
      action={
        <Link href="/youtube/ideas" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          Toutes les idées
        </Link>
      }
    >
      <ul className="-my-3 divide-y divide-border/60">
        {ideas.map((i) => (
          <IdeaRow key={i.id} idea={i} compact />
        ))}
      </ul>
    </Section>
  );
}

function Questions({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const { data, isFetching, error } = useComments(id, open);
  const questions = (data?.comments ?? []).filter((c) => c.isQuestion && c.replies === 0);
  return (
    <Section
      title="Questions sans réponse"
      hint="Répondre vite aux commentaires (surtout dans les premières heures) augmente l'engagement ; les questions qui reviennent sont tes prochaines vidéos."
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
        <Notice tone="error">{error.message}</Notice>
      ) : questions.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune question en attente de réponse.</p>
      ) : (
        <ul className="-my-2 divide-y divide-border/60">
          {questions.slice(0, 20).map((q) => (
            <li key={q.id} className="py-2">
              <p className="text-sm">{q.text}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {q.author} · {shortDate(q.publishedAt)} · {q.likes} j&apos;aime ·{" "}
                <a href={`https://www.youtube.com/watch?v=${q.videoId}&lc=${q.id}`} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-foreground hover:underline">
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
