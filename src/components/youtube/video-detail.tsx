"use client";

import { ArrowLeft, ExternalLink, FileText, Languages, Upload } from "lucide-react";
import Link from "next/link";
import { useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { BarList, StatTile } from "@/components/seo/ui/stat-parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { LineChart, type ChartPoint } from "@/components/youtube/line-chart";
import { FindingList, FormatBadge, LaunchBadge, Notice, OutlierBadge, Section, Thumb } from "@/components/youtube/parts";
import { api, ApiError } from "@/lib/api-client";
import { fullDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DUB_LABEL, DUB_LANGUAGES, formatBig, formatClock, formatHours, formatPct, formatRatio, LAUNCH_LABEL, type DubLanguage } from "@/lib/youtube/core";
import type { VideoDetailDto } from "@/lib/youtube/dto";
import { useInvalidateYoutube, useVideoDetail } from "@/lib/youtube-hooks";

const hoursLabel = (h: number) => (h <= 48 ? `${h} h` : `${Math.round(h / 24)} j`);

export function VideoDetail({ videoId }: { videoId: string }) {
  const { data, error, isPending } = useVideoDetail(videoId);
  const notFound = error instanceof ApiError && error.status === 404;
  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-8">
      <Link href={data ? `/youtube/${data.channel.id}` : "/youtube"} className="inline-flex items-center gap-1.5 rounded-sm pointer-coarse:min-h-10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> {data?.channel.title ?? "YouTube"}
      </Link>
      {isPending ? (
        <div className="space-y-3" role="status" aria-label="Chargement de la vidéo">
          <Skeleton className="h-28" />
          <Skeleton className="h-64" />
        </div>
      ) : notFound ? (
        <>
          <h1 className="text-lg font-semibold leading-snug tracking-tight">Vidéo introuvable</h1>
          <Notice tone="error">Cette vidéo n&apos;est pas (ou plus) suivie par le dashboard.</Notice>
        </>
      ) : error ? (
        <Notice tone="error">{error.message}</Notice>
      ) : (
        data && <Body d={data} />
      )}
    </div>
  );
}

function Body({ d }: { d: VideoDetailDto }) {
  const v = d.video;
  const owned = d.channel.kind === "OWNED";
  return (
    <>
      <header className="flex flex-col gap-4 sm:flex-row">
        <a href={`https://www.youtube.com/watch?v=${v.videoId}`} target="_blank" rel="noopener noreferrer" aria-label={`Regarder « ${v.title} » sur YouTube (nouvel onglet)`} className="shrink-0 rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <Thumb src={v.thumbnailUrl} className="w-full sm:w-64" />
        </a>
        <div className="min-w-0 space-y-2">
          <h1 className="text-lg font-semibold leading-snug tracking-tight">{v.title}</h1>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <FormatBadge format={v.format} />
            <span>{fullDate(v.publishedAt)}</span>
            <span>durée {formatClock(v.durationSec)}</span>
            <LaunchBadge launch={v.launch} />
          </p>
          <a href={`https://www.youtube.com/watch?v=${v.videoId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
            Ouvrir sur YouTube <ExternalLink className="size-3.5" aria-hidden />
          </a>
          {owned && !d.channel.isDemo && (
            <a href={`https://studio.youtube.com/video/${v.videoId}/edit`} target="_blank" rel="noopener noreferrer" className="ml-4 inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
              Modifier dans YouTube Studio <ExternalLink className="size-3.5" aria-hidden />
            </a>
          )}
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Vues" value={formatBig(v.views)}>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Score <OutlierBadge score={v.outlier} tier={v.tier} />
          </span>
        </StatTile>
        {owned ? (
          <>
            <StatTile label="Taux de clic" value={formatPct(v.ctr)} hint={v.impressions === null ? "impressions pas encore reçues" : `${formatBig(v.impressions)} impressions`} />
            <StatTile label="Regardée en moyenne" value={v.avgViewPercent === null ? "—" : `${Math.round(v.avgViewPercent)} %`} hint={v.avgViewDurationSec ? `${formatClock(v.avgViewDurationSec)} par vue` : undefined} />
            <StatTile label="Abonnés gagnés" value={v.subscribersGained === null ? "—" : `+${formatBig(v.subscribersGained)}`} hint={v.minutesWatched ? `${formatHours(v.minutesWatched)} de visionnage` : undefined} />
          </>
        ) : (
          <>
            <StatTile label="J'aime" value={formatBig(v.likes)} hint={v.views ? `${formatPct(v.likes / v.views)} des vues` : undefined} />
            <StatTile label="Commentaires" value={formatBig(v.comments)} />
            <StatTile label="Durée" value={formatClock(v.durationSec)} />
          </>
        )}
      </div>

      {owned && (
        <Section title="Diagnostic" hint="Où ça coince, de la miniature jusqu'à l'abonnement, comparé à tes vidéos habituelles du même format.">
          <FindingList findings={d.diagnosis} empty="Rien d'anormal : cette vidéo est dans la moyenne de ta chaîne sur tous les points mesurés." />
        </Section>
      )}

      {d.launch && <Launch d={d} />}
      {owned && <Retention d={d} />}
      {owned && d.reachSeries.length > 1 && <Reach d={d} />}

      {d.breakdowns && (
        <div className="grid gap-4 md:grid-cols-2">
          {d.breakdowns.errors.length > 0 && (
            <div className="md:col-span-2">
              <Notice tone="info">Certaines parties n&apos;ont pas pu être lues : {d.breakdowns.errors.join(" · ")}</Notice>
            </div>
          )}
          <BarList title="Sources de trafic" valueLabel="Vues" rows={d.breakdowns.traffic.map((r) => ({ label: r.label, value: r.views }))} empty="Aucune donnée." />
          <BarList title="Recherches YouTube" valueLabel="Vues" rows={d.breakdowns.searchTerms.map((r) => ({ label: r.label, value: r.views }))} empty="Aucune recherche." />
        </div>
      )}

      {owned && <Dubbing d={d} />}
      {owned && <Localizations d={d} />}
    </>
  );
}

function Launch({ d }: { d: VideoDetailDto }) {
  const l = d.launch!;
  const points: ChartPoint[] = l.points.map((p) => ({ label: `${hoursLabel(p.hours)} après la sortie`, axis: hoursLabel(p.hours), value: p.views, compare: p.baseline }));
  return (
    <Section title="Lancement" hint={l.peers >= 3 ? `Comparé à la médiane de tes ${l.peers} vidéos précédentes du même format, au même âge.` : "Il faut au moins 3 vidéos précédentes relevées pendant leur lancement pour afficher la normale."}>
      <ul className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {l.checkpoints.map((c) => (
          <li key={c.hours} className="rounded-lg border border-border p-2">
            <p className="text-xs text-muted-foreground">À {c.hours} h</p>
            <p className="font-semibold tabular-nums">{c.views === null ? "—" : formatBig(c.views)}</p>
            <p className={cn("text-xs", c.verdict === "rocket" || c.verdict === "above" ? "text-ok" : c.verdict === "below" || c.verdict === "stalled" ? "text-high" : "text-muted-foreground")}>
              {c.verdict && c.ratio !== null ? `${LAUNCH_LABEL[c.verdict]} (${formatRatio(c.ratio)})` : c.baseline !== null ? `normale : ${formatBig(Math.round(c.baseline))}` : "pas de repère"}
            </p>
          </li>
        ))}
      </ul>
      <LineChart points={points} format={(v) => formatBig(Math.round(v))} valueLabel="cette vidéo" compareLabel="ta normale" caption="Vues cumulées depuis la sortie, comparées à la normale de la chaîne" />
    </Section>
  );
}

function Retention({ d }: { d: VideoDetailDto }) {
  const r = d.retention;
  const v = d.video;
  if (!r) {
    return (
      <Section title="Rétention">
        <p className="text-sm text-muted-foreground">YouTube ne fournit la courbe de rétention qu&apos;après quelques centaines de vues (et 1 à 2 jours après la sortie).</p>
        <Transcript d={d} />
      </Section>
    );
  }
  // Un point par pour-cent de la vidéo ; repères sur les décrochages.
  const points: ChartPoint[] = r.curve.map(([x, y]) => ({ label: `à ${formatClock(x * v.durationSec)}`, axis: formatClock(x * v.durationSec), value: y }));
  const markers = r.drops.map((drop) => ({ index: Math.min(points.length - 1, Math.round((drop.atSec / Math.max(1, v.durationSec)) * (points.length - 1))), label: `Décrochage : −${drop.lossPts} points` }));
  return (
    <Section title="Rétention" hint={`Part du public encore là à chaque instant (1 = 100 %). ${r.hook !== null ? `À ${formatClock(r.hookAt)} : ${formatPct(r.hook, 0)} du public est encore là.` : ""}`}>
      <LineChart points={points} format={(x) => formatPct(x, 0)} valueLabel="du public" markers={markers} max={Math.max(1, ...r.curve.map((p) => p[1]))} caption="Rétention du public au fil de la vidéo" />
      <h3 className="mb-2 mt-4 text-sm font-semibold">Les passages où le public part</h3>
      {r.drops.length === 0 ? (
        <p className="text-sm text-muted-foreground">Pas de décrochage marqué : le public part régulièrement, sans moment précis.</p>
      ) : (
        <ul className="space-y-2">
          {r.drops.map((drop) => (
            <li key={drop.atSec} className="rounded-lg border border-border p-3 text-sm">
              <p>
                <a href={`https://www.youtube.com/watch?v=${v.videoId}&t=${drop.atSec}s`} target="_blank" rel="noopener noreferrer" className="font-medium tabular-nums underline-offset-2 hover:underline">
                  {formatClock(drop.atSec)}
                </a>{" "}
                — <span className="text-high">−{drop.lossPts} points de public</span>
              </p>
              {drop.said ? <p className="mt-1 text-muted-foreground">Tu disais : « {drop.said} »</p> : <p className="mt-1 text-xs text-muted-foreground">Ajoute la transcription ci-dessous pour voir ce qui était dit à ce moment.</p>}
            </li>
          ))}
        </ul>
      )}
      <Transcript d={d} />
    </Section>
  );
}

/** Sous-titres SRT exportés de Descript : relient les décrochages aux paroles. */
function Transcript({ d }: { d: VideoDetailDto }) {
  const invalidate = useInvalidateYoutube();
  const [busy, setBusy] = useState(false);
  const save = async (transcript: string | null) => {
    setBusy(true);
    try {
      await api(`/api/youtube/videos/${d.video.videoId}`, { method: "PATCH", body: { transcript } });
      toast.success(transcript ? "Transcription enregistrée." : "Transcription retirée.");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await save(await file.text());
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4 text-sm">
      <FileText className="size-4 text-muted-foreground" aria-hidden />
      {d.video.hasTranscript ? <span>Transcription : {d.video.transcriptCues} répliques.</span> : <span className="text-muted-foreground">Pas de transcription (Descript : Exporter → Sous-titres → SRT).</span>}
      <Label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-muted pointer-coarse:min-h-10 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
        <Upload className="size-3.5" aria-hidden /> {d.video.hasTranscript ? "Remplacer" : "Ajouter un fichier SRT"}
        <input type="file" accept=".srt,.vtt,text/plain" className="sr-only" onChange={onFile} disabled={busy} />
      </Label>
      {d.video.hasTranscript && (
        <Button size="sm" variant="ghost" onClick={() => window.confirm("Retirer la transcription de cette vidéo ? Tu pourras en ajouter une autre ensuite.") && save(null)} disabled={busy}>
          Retirer
        </Button>
      )}
    </div>
  );
}

function Reach({ d }: { d: VideoDetailDto }) {
  const DAY_FMT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" });
  const points: ChartPoint[] = d.reachSeries.map((r) => ({ label: `${DAY_FMT.format(new Date(`${r.day}T00:00:00Z`))} · ${formatBig(r.impressions)} impressions`, axis: DAY_FMT.format(new Date(`${r.day}T00:00:00Z`)), value: r.ctr }));
  return (
    <Section title="Taux de clic jour par jour" hint="Après « Tester et comparer » ou un changement de miniature, c'est ici que tu vois l'effet.">
      <LineChart points={points} format={(x) => formatPct(x)} valueLabel="taux de clic" caption="Taux de clic des miniatures par jour" />
    </Section>
  );
}

function Dubbing({ d }: { d: VideoDetailDto }) {
  const invalidate = useInvalidateYoutube();
  const [langs, setLangs] = useState<DubLanguage[]>(d.video.dubbedLanguages);
  const toggle = async (l: DubLanguage) => {
    const next = langs.includes(l) ? langs.filter((x) => x !== l) : [...langs, l];
    setLangs(next);
    try {
      await api(`/api/youtube/videos/${d.video.videoId}`, { method: "PATCH", body: { dubbedLanguages: next } });
      toast.success(`Doublage ${DUB_LABEL[l].toLowerCase()} ${next.includes(l) ? "ajouté" : "retiré"}.`);
      invalidate();
    } catch (err) {
      setLangs(langs);
      toast.error((err as Error).message);
    }
  };
  const shares = d.breakdowns?.languageShares;
  return (
    <Section title="Doublage" hint="Coche les pistes audio ajoutées à cette vidéo : on compare ensuite la part des vues venues des pays de chaque langue, vidéos doublées contre non doublées.">
      <ul className="grid gap-2 sm:grid-cols-3">
        {DUB_LANGUAGES.map((l) => (
          <li key={l}>
            <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary/60 has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 pointer-coarse:min-h-12">
              <span className="flex items-center gap-2">
                <input type="checkbox" checked={langs.includes(l)} onChange={() => toggle(l)} className="size-4 accent-[var(--primary)]" disabled={d.channel.isDemo} />
                {DUB_LABEL[l]}
              </span>
              {shares && <span className="text-xs tabular-nums text-muted-foreground">{formatPct(shares[l])} des vues</span>}
            </label>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Titres et descriptions traduits : les spectateurs les voient dans leur langue (gros levier de visibilité à l'international). */
function Localizations({ d }: { d: VideoDetailDto }) {
  const invalidate = useInvalidateYoutube();
  const v = d.video;
  const initial = Object.fromEntries(DUB_LANGUAGES.map((l) => [l, { title: v.localizations[l]?.title ?? "", description: v.localizations[l]?.description ?? "" }])) as Record<DubLanguage, { title: string; description: string }>;
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const filled = DUB_LANGUAGES.filter((l) => form[l].title.trim());
  const publish = async () => {
    if (!window.confirm(`Publier sur YouTube les titres et descriptions en ${filled.map((l) => DUB_LABEL[l].toLowerCase()).join(", ")} ? Le titre et la description d'origine ne changent pas.`)) return;
    setBusy(true);
    try {
      await api(`/api/youtube/videos/${v.videoId}/localizations`, { method: "POST", body: { defaultLanguage: v.defaultLanguage ?? "fr", localizations: Object.fromEntries(filled.map((l) => [l, form[l]])) } });
      toast.success("Traductions publiées sur YouTube.");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Titres et descriptions traduits" hint="Le titre d'origine reste celui de ton public francophone ; YouTube affiche la traduction aux spectateurs anglophones, hispanophones et hindiphones.">
      <div className="grid gap-4 lg:grid-cols-3">
        {DUB_LANGUAGES.map((l) => (
          <div key={l} className="space-y-2">
            <Label htmlFor={`loc-${l}-title`} className="flex items-center gap-1.5">
              <Languages className="size-3.5" aria-hidden /> {DUB_LABEL[l]}
            </Label>
            <Input id={`loc-${l}-title`} value={form[l].title} onChange={(e) => setForm({ ...form, [l]: { ...form[l], title: e.target.value } })} maxLength={100} placeholder="Titre traduit" />
            <Textarea aria-label={`Description en ${DUB_LABEL[l].toLowerCase()}`} value={form[l].description} onChange={(e) => setForm({ ...form, [l]: { ...form[l], description: e.target.value } })} maxLength={5000} rows={4} placeholder="Description traduite" />
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button onClick={publish} disabled={busy || !filled.length || !d.channel.canPublish} aria-busy={busy}>
          {busy ? "Publication…" : "Publier sur YouTube"}
        </Button>
        {d.channel.canPublish && !filled.length && <span className="text-xs text-muted-foreground">Renseigne au moins un titre traduit pour publier.</span>}
        {!d.channel.canPublish && !d.channel.isDemo && (
          <span className="text-xs text-muted-foreground">
            Il faut d&apos;abord{" "}
            <a href="/api/oauth/youtube/start?write=1" className="underline">
              autoriser la publication
            </a>{" "}
            pour cette chaîne.
          </span>
        )}
        {d.channel.isDemo && <span className="text-xs text-muted-foreground">Indisponible sur la chaîne de démonstration.</span>}
      </div>
    </Section>
  );
}
