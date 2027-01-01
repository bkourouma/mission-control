"use client";

import { failureMessage } from "@/components/ui/failure-message";
import { ExternalLink, FileText, Languages, SearchX, Upload } from "lucide-react";
import Link from "next/link";
import { useState, type ChangeEvent } from "react";
import { toast } from "sonner";
import { BarList } from "@/components/seo/ui/stat-parts";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard } from "@/components/ui/stat-card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { LineChart, type ChartPoint } from "@/components/youtube/line-chart";
import { FindingList, FormatBadge, LaunchBadge, OutlierBadge, plural, Section, Thumb } from "@/components/youtube/parts";
import { api, ApiError } from "@/lib/api-client";
import { fullDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DUB_LABEL, DUB_LANGUAGES, formatBig, formatClock, formatHours, formatPct, formatRatio, LAUNCH_LABEL, type DubLanguage } from "@/lib/youtube/core";
import type { VideoDetailDto } from "@/lib/youtube/dto";
import { useInvalidateYoutube, useVideoDetail } from "@/lib/youtube-hooks";

const hoursLabel = (h: number) => (h <= 48 ? `${h} h` : `${Math.round(h / 24)} j`);

export function VideoDetail({ videoId }: { videoId: string }) {
  const { data, error, isPending, isFetching, refetch } = useVideoDetail(videoId);
  const notFound = error instanceof ApiError && error.status === 404;
  return (
    <PageShell>
      {data && !error ? (
        <Body d={data} />
      ) : (
        <>
          <PageHeader title="Vidéo YouTube" breadcrumbs={[{ label: "YouTube", href: "/youtube" }, { label: "Vidéo" }]} />
          {isPending ? (
            <div className="flex flex-col gap-4" role="status" aria-label="Chargement de la vidéo">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-28 rounded-xl" />
                ))}
              </div>
              <Skeleton className="h-40 rounded-xl" />
              <Skeleton className="h-72 rounded-xl" />
            </div>
          ) : notFound ? (
            <EmptyState
              bordered
              icon={<SearchX />}
              title="Cette vidéo n'est pas (ou plus) suivie par le tableau de bord."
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

function Body({ d }: { d: VideoDetailDto }) {
  const v = d.video;
  const owned = d.channel.kind === "OWNED";
  const watch = `https://www.youtube.com/watch?v=${v.videoId}`;

  const analysis = (
    <>
      {owned && (
        <Section title="Diagnostic" hint="Où ça coince, de la miniature jusqu'à l'abonnement, comparé à vos vidéos habituelles du même format.">
          <FindingList findings={d.diagnosis} empty="Rien d'anormal : cette vidéo est dans la moyenne de votre chaîne sur tous les points mesurés." />
        </Section>
      )}

      {d.launch && <Launch d={d} />}
      {owned && <Retention d={d} />}
      {owned && d.reachSeries.length > 1 && <Reach d={d} />}

      {d.breakdowns && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {d.breakdowns.errors.length > 0 && (
            <div className="md:col-span-2">
              <Alert variant="info">Certaines parties n&apos;ont pas pu être lues : {d.breakdowns.errors.join(" · ")}</Alert>
            </div>
          )}
          <BarList title="Sources de trafic" valueLabel="Vues" rows={d.breakdowns.traffic.map((r) => ({ label: r.label, value: r.views }))} empty="Aucune donnée." />
          <BarList title="Recherches YouTube" valueLabel="Vues" rows={d.breakdowns.searchTerms.map((r) => ({ label: r.label, value: r.views }))} empty="Aucune recherche." />
        </div>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title={v.title}
        breadcrumbs={[{ label: "YouTube", href: "/youtube" }, { label: d.channel.title, href: `/youtube/${d.channel.id}` }, { label: "Vidéo" }]}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <FormatBadge format={v.format} />
            <span>{fullDate(v.publishedAt)}</span>
            <span>durée {formatClock(v.durationSec)}</span>
            <LaunchBadge launch={v.launch} />
          </span>
        }
        actions={
          <>
            <a href={watch} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
              Ouvrir sur YouTube <ExternalLink aria-hidden />
            </a>
            {owned && !d.channel.isDemo && (
              <a href={`https://studio.youtube.com/video/${v.videoId}/edit`} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
                Modifier dans YouTube Studio <ExternalLink aria-hidden />
              </a>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <a href={watch} target="_blank" rel="noopener noreferrer" aria-label={`Regarder « ${v.title} » sur YouTube (nouvel onglet)`} className="block w-full max-w-md rounded-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <Thumb src={v.thumbnailUrl} className="w-full" />
        </a>
        <section aria-label="Chiffres clés" className="grid grid-cols-2 gap-3">
          <StatCard
            label="Vues"
            value={formatBig(v.views)}
            help="Le score compare la vidéo aux vues habituelles de la chaîne pour le même format : ×2 = deux fois plus."
            hint={
              <span className="flex items-center gap-1.5">
                Score <OutlierBadge score={v.outlier} tier={v.tier} />
              </span>
            }
          />
          {owned ? (
            <>
              <StatCard label="Taux de clic" value={formatPct(v.ctr)} hint={v.impressions === null ? "impressions pas encore reçues" : `${formatBig(v.impressions)} ${plural(v.impressions, "impression")}`} />
              <StatCard label="Regardée en moyenne" value={v.avgViewPercent === null ? "—" : `${Math.round(v.avgViewPercent)} %`} hint={v.avgViewDurationSec ? `${formatClock(v.avgViewDurationSec)} par vue` : undefined} />
              <StatCard label="Abonnés gagnés" value={v.subscribersGained === null ? "—" : `+${formatBig(v.subscribersGained)}`} hint={v.minutesWatched ? `${formatHours(v.minutesWatched)} de visionnage` : undefined} />
            </>
          ) : (
            <>
              <StatCard label="J'aime" value={formatBig(v.likes)} hint={v.views ? `${formatPct(v.likes / v.views)} des vues` : undefined} />
              <StatCard label="Commentaires" value={formatBig(v.comments)} />
              <StatCard label="Durée" value={formatClock(v.durationSec)} />
            </>
          )}
        </section>
      </div>

      {owned ? (
        <Tabs defaultValue="analysis" className="gap-6">
          <TabsList variant="line" containerClassName="border-b border-border">
            <TabsTrigger value="analysis" className="px-3">
              Analyse
            </TabsTrigger>
            <TabsTrigger value="languages" className="px-3">
              Doublage et traductions
            </TabsTrigger>
          </TabsList>
          <TabsContent value="analysis" className="flex min-w-0 flex-col gap-6">
            {analysis}
          </TabsContent>
          {/* keepMounted : les traductions saisies ne sont pas perdues en changeant d'onglet. */}
          <TabsContent value="languages" keepMounted className="flex min-w-0 flex-col gap-6">
            <Dubbing d={d} />
            <Localizations d={d} />
          </TabsContent>
        </Tabs>
      ) : (
        analysis
      )}
    </>
  );
}

function Launch({ d }: { d: VideoDetailDto }) {
  const l = d.launch!;
  const points: ChartPoint[] = l.points.map((p) => ({ label: `${hoursLabel(p.hours)} après la sortie`, axis: hoursLabel(p.hours), value: p.views, compare: p.baseline }));
  return (
    <Section title="Lancement" hint={l.peers >= 3 ? `Comparé à la médiane de vos ${l.peers} vidéos précédentes du même format, au même âge.` : "Il faut au moins 3 vidéos précédentes relevées pendant leur lancement pour afficher la normale."}>
      <ul className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {l.checkpoints.map((c) => (
          <li key={c.hours} className="rounded-lg bg-muted/50 p-2">
            <p className="text-xs text-muted-foreground">À {c.hours} h</p>
            <p className="font-semibold tabular-nums">{c.views === null ? "—" : formatBig(c.views)}</p>
            <p className={cn("text-xs", c.verdict === "rocket" || c.verdict === "above" ? "text-success" : c.verdict === "below" || c.verdict === "stalled" ? "text-warning" : "text-muted-foreground")}>
              {c.verdict && c.ratio !== null ? `${LAUNCH_LABEL[c.verdict]} (${formatRatio(c.ratio)})` : c.baseline !== null ? `normale : ${formatBig(Math.round(c.baseline))}` : "pas de repère"}
            </p>
          </li>
        ))}
      </ul>
      <LineChart points={points} format={(v) => formatBig(Math.round(v))} valueLabel="cette vidéo" compareLabel="votre normale" caption="Vues cumulées depuis la sortie, comparées à la normale de la chaîne" />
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
  const markers = r.drops.map((drop) => ({ index: Math.min(points.length - 1, Math.round((drop.atSec / Math.max(1, v.durationSec)) * (points.length - 1))), label: `Décrochage : −${drop.lossPts} ${plural(drop.lossPts, "point")}` }));
  return (
    <Section title="Rétention" hint={`Part du public encore là à chaque instant (1 = 100 %). ${r.hook !== null ? `À ${formatClock(r.hookAt)} : ${formatPct(r.hook, 0)} du public est encore là.` : ""}`}>
      <LineChart points={points} format={(x) => formatPct(x, 0)} valueLabel="du public" markers={markers} max={Math.max(1, ...r.curve.map((p) => p[1]))} caption="Rétention du public au fil de la vidéo" />
      <h3 className="mb-2 mt-4 text-sm font-semibold">Les passages où le public part</h3>
      {r.drops.length === 0 ? (
        <p className="text-sm text-muted-foreground">Pas de décrochage marqué : le public part régulièrement, sans moment précis.</p>
      ) : (
        <ul className="space-y-2">
          {r.drops.map((drop) => (
            <li key={drop.atSec} className="rounded-lg bg-muted/50 p-3 text-sm">
              <p>
                <a href={`https://www.youtube.com/watch?v=${v.videoId}&t=${drop.atSec}s`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center font-medium tabular-nums underline underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11">
                  {formatClock(drop.atSec)}
                </a>{" "}
                — <span className="text-warning">−{drop.lossPts} {plural(drop.lossPts, "point")} de public</span>
              </p>
              {drop.said ? <p className="mt-1 text-muted-foreground">Vous disiez : « {drop.said} »</p> : <p className="mt-1 text-xs text-muted-foreground">Ajoutez la transcription ci-dessous pour voir ce qui était dit à ce moment.</p>}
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
  const save = async (transcript: string) => {
    setBusy(true);
    try {
      await api(`/api/youtube/videos/${d.video.videoId}`, { method: "PATCH", body: { transcript } });
      toast.success("Transcription enregistrée.");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  // La confirmation affiche elle-même l'échec : la promesse doit être rejetée.
  const remove = async () => {
    await api(`/api/youtube/videos/${d.video.videoId}`, { method: "PATCH", body: { transcript: null } });
    toast.success("Transcription retirée.");
    invalidate();
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) await save(await file.text());
  };
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4 text-sm">
      <FileText className="size-4 text-muted-foreground" aria-hidden />
      {d.video.hasTranscript ? <span>Transcription : {d.video.transcriptCues} {plural(d.video.transcriptCues, "réplique")}.</span> : <span className="text-muted-foreground">Pas de transcription (Descript : Exporter → Sous-titres → SRT).</span>}
      <Label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-input px-3 py-1.5 text-sm hover:bg-muted pointer-coarse:min-h-11 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60">
        <Upload className="size-3.5" aria-hidden /> {d.video.hasTranscript ? "Remplacer" : "Ajouter un fichier SRT"}
        <input type="file" accept=".srt,.vtt,text/plain" className="sr-only" onChange={onFile} disabled={busy} />
      </Label>
      {d.video.hasTranscript && (
        <ConfirmDialog
          destructive
          trigger={
            <Button size="sm" variant="ghost" disabled={busy}>
              Retirer
            </Button>
          }
          title="Retirer la transcription de cette vidéo ?"
          description="Vous pourrez en ajouter une autre ensuite."
          confirmLabel="Retirer la transcription"
          errorMessage={failureMessage("Le retrait de la transcription a échoué.")}
          onConfirm={remove}
        />
      )}
    </div>
  );
}

function Reach({ d }: { d: VideoDetailDto }) {
  const DAY_FMT = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", day: "numeric", month: "short" });
  const points: ChartPoint[] = d.reachSeries.map((r) => ({ label: `${DAY_FMT.format(new Date(`${r.day}T00:00:00Z`))} · ${formatBig(r.impressions)} ${plural(r.impressions, "impression")}`, axis: DAY_FMT.format(new Date(`${r.day}T00:00:00Z`)), value: r.ctr }));
  return (
    <Section title="Taux de clic jour par jour" hint="Après « Tester et comparer » ou un changement de miniature, c'est ici que vous voyez l'effet.">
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
    <Section title="Doublage" hint="Cochez les pistes audio ajoutées à cette vidéo : on compare ensuite la part des vues venues des pays de chaque langue, vidéos doublées contre non doublées.">
      <ul className="grid gap-2 sm:grid-cols-3">
        {DUB_LANGUAGES.map((l) => (
          <li key={l}>
            <Label className={cn("flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm font-normal pointer-coarse:min-h-12", langs.includes(l) && "border-primary bg-primary/5")}>
              <span className="flex items-center gap-2">
                <Checkbox checked={langs.includes(l)} onCheckedChange={() => toggle(l)} disabled={d.channel.isDemo} />
                {DUB_LABEL[l]}
              </span>
              {shares && <span className="text-xs tabular-nums text-muted-foreground">{formatPct(shares[l])} des vues</span>}
            </Label>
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
    setBusy(true);
    try {
      await api(`/api/youtube/videos/${v.videoId}/localizations`, { method: "POST", body: { defaultLanguage: v.defaultLanguage ?? "fr", localizations: Object.fromEntries(filled.map((l) => [l, form[l]])) } });
      toast.success("Traductions publiées sur YouTube.");
      invalidate();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Titres et descriptions traduits" hint="Le titre d'origine reste celui de votre public francophone ; YouTube affiche la traduction aux spectateurs anglophones, hispanophones et hindiphones.">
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
        <ConfirmDialog
          trigger={
            <Button disabled={busy || !filled.length || !d.channel.canPublish} loading={busy}>
              {busy ? "Publication…" : "Publier sur YouTube"}
            </Button>
          }
          title="Publier les traductions sur YouTube ?"
          description={`Titres et descriptions en ${filled.map((l) => DUB_LABEL[l].toLowerCase()).join(", ")}. Le titre et la description d'origine ne changent pas.`}
          confirmLabel="Publier les traductions"
          errorMessage={failureMessage("La publication des traductions a échoué.")}
          onConfirm={publish}
        />
        {d.channel.canPublish && !filled.length && <span className="text-xs text-muted-foreground">Renseignez au moins un titre traduit pour publier.</span>}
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
