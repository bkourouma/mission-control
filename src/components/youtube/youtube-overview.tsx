"use client";

import { failureMessage } from "@/components/ui/failure-message";
import { Lightbulb, MonitorPlay, Plus, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ChannelAvatar, Section } from "@/components/youtube/parts";
import { IdeaRow } from "@/components/youtube/ideas-view";
import { api } from "@/lib/api-client";
import { ago, shortDate } from "@/lib/format";
import { formatBig } from "@/lib/youtube/core";
import type { ChannelCardDto } from "@/lib/youtube/dto";
import { useInvalidateYoutube, useYoutubeOverview } from "@/lib/youtube-hooks";
import { cn } from "@/lib/utils";

const signed = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatBig(Math.abs(n))}`);
const trendColor = (n: number | null) => ((n ?? 0) > 0 ? "text-success" : (n ?? 0) < 0 ? "text-warning" : "");

export function YoutubeOverview({ connected, error }: { connected?: string; error?: string }) {
  const { data, isPending, error: loadError, refetch, isFetching } = useYoutubeOverview();

  return (
    <PageShell>
      <PageHeader
        title="YouTube"
        icon={<MonitorPlay />}
        description="Vos chaînes, votre veille concurrents et les idées de vidéos qui en sortent."
        actions={
          <>
            <Link href="/youtube/ideas" className={buttonVariants({ variant: "outline" })}>
              <Lightbulb aria-hidden /> Toutes les idées
            </Link>
            {data?.oauthReady && (
              <Button render={<a href="/api/oauth/youtube/start" />} nativeButton={false}>
                <Plus aria-hidden /> Relier une chaîne
              </Button>
            )}
          </>
        }
      />

      {connected && (
        <Alert variant="success">Chaîne « {connected} » reliée. Les premiers chiffres arrivent dans une minute (l&apos;historique complet peut prendre quelques minutes).</Alert>
      )}
      {error && <Alert variant="error">{error}</Alert>}

      {isPending ? (
        <OverviewSkeleton />
      ) : loadError ? (
        <ErrorState description={loadError.message} onRetry={() => refetch()} retrying={isFetching} />
      ) : (
        data && (
          <>
            {!data.oauthReady && <GoogleSetup />}

            <OwnedChannels channels={data.owned} oauthReady={data.oauthReady} />
            <Competitors competitors={data.competitors} owned={data.owned} canAdd={data.owned.some((c) => !c.isDemo) || data.apiKey} />

            <Section title="Idées de vidéos à creuser" hint="Ce qui marche chez vos concurrents, les recherches qui vous amènent déjà des vues, les questions de vos commentaires.">
              {data.ideas.length === 0 ? (
                <EmptyState
                  icon={<Lightbulb />}
                  title="Pas encore d'idée"
                  description="Les idées apparaîtront après la première synchronisation (et dès qu'un concurrent publie une vidéo qui marche très fort)."
                  className="py-4"
                />
              ) : (
                <ul className="-my-3 divide-y divide-border">
                  {data.ideas.map((i) => (
                    <IdeaRow key={i.id} idea={i} compact />
                  ))}
                </ul>
              )}
            </Section>
          </>
        )
      )}
    </PageShell>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Chargement des chaînes">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Skeleton className="h-44 rounded-xl" />
        <Skeleton className="h-44 rounded-xl" />
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

function GoogleSetup() {
  return (
    <Alert variant="warning" role="none" title="La connexion Google n'est pas encore configurée.">
      <p>Tant qu&apos;elle ne l&apos;est pas, aucune chaîne réelle ne peut être reliée. Demandez à la personne qui a installé le tableau de bord de la mettre en place.</p>
      <details className="mt-2">
        <summary className="cursor-pointer rounded-sm text-sm font-medium pointer-coarse:py-2.5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Détails techniques pour l&apos;installation</summary>
        <p className="mt-1">
          Il faut un client OAuth Google, l&apos;adresse de retour <code className="font-mono break-all">/api/oauth/youtube/callback</code> et trois API activées (YouTube Data, YouTube Analytics, YouTube Reporting). Pas à pas : <code className="font-mono">docs/YOUTUBE.md</code>.
        </p>
        <pre className="mt-2 rounded-lg bg-surface-sunken p-3 font-mono text-xs whitespace-pre-wrap break-all">{`# .env du dashboard (le même client OAuth que Gmail convient)\nGOOGLE_CLIENT_ID=…\nGOOGLE_CLIENT_SECRET=…\n# Facultatif : lire les concurrents sans passer par votre chaîne\nYOUTUBE_API_KEY=…`}</pre>
      </details>
    </Alert>
  );
}

function OwnedChannels({ channels, oauthReady }: { channels: ChannelCardDto[]; oauthReady: boolean }) {
  if (!channels.length) {
    return (
      <EmptyState
        bordered
        headingLevel={2}
        icon={<MonitorPlay />}
        title="Reliez votre première chaîne"
        description="Une fois reliée (lecture seule, vous choisissez la chaîne sur l'écran Google), vous verrez ici vos abonnés gagnés et perdus, vos heures de visionnage, le taux de clic de vos miniatures, la rétention de chaque vidéo, d'où viennent vos vues, votre progression vers la monétisation, et vous recevrez une alerte WhatsApp quand une vidéo décolle ou cale."
        action={
          oauthReady && (
            <Button render={<a href="/api/oauth/youtube/start" />} nativeButton={false} variant="outline">
              <MonitorPlay aria-hidden /> Relier une chaîne YouTube
            </Button>
          )
        }
      >
        {/* Commande de démonstration : réservée au poste de développement, jamais montrée en production. */}
        {process.env.NODE_ENV === "development" && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer rounded-sm pointer-coarse:py-2.5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Voir la page avec de fausses données</summary>
            <code className="font-mono">npm run db:seed-youtube</code>
          </details>
        )}
      </EmptyState>
    );
  }
  return (
    <section aria-label="Mes chaînes" className={cn("grid grid-cols-1 gap-4", channels.length > 1 && "md:grid-cols-2")}>
      {channels.map((c) => (
        <Link
          key={c.id}
          href={`/youtube/${c.id}`}
          className="group min-w-0 rounded-xl border border-border bg-card p-4 shadow-xs transition-colors hover:border-border-strong hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:p-5"
        >
          <div className="flex items-center gap-3">
            <ChannelAvatar src={c.thumbnailUrl} title={c.title} />
            <div className="min-w-0 flex-1">
              <h2 className="type-card-title truncate group-hover:underline">{c.title}</h2>
              <p className="truncate text-xs text-muted-foreground">
                {c.handle ?? c.channelId}
                {c.isDemo && " · démonstration"}
              </p>
            </div>
            <ChannelStatus c={c} />
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3">
            <div className="min-w-0">
              <dt className="type-caption text-muted-foreground">Abonnés</dt>
              <dd className="type-metric">{formatBig(c.subscriberCount)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="type-caption text-muted-foreground">30 derniers jours</dt>
              <dd className={cn("type-metric", trendColor(c.subs30))}>{signed(c.subs30)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="type-caption text-muted-foreground">Vidéos (30 j)</dt>
              <dd className="type-metric">{c.uploads30}</dd>
            </div>
          </dl>
          {c.lastVideo && (
            <p className="mt-3 line-clamp-2 border-t border-border pt-3 text-xs text-muted-foreground">
              Dernière vidéo {ago(c.lastVideo.publishedAt)} : <span className="text-foreground">{c.lastVideo.title}</span>
            </p>
          )}
        </Link>
      ))}
    </section>
  );
}

export function ChannelStatus({ c }: { c: Pick<ChannelCardDto, "status" | "lastError" | "lastSyncAt" | "isDemo" | "kind"> }) {
  if (c.isDemo) {
    return (
      <Badge variant="secondary" title="Données fictives de démonstration">
        démo
      </Badge>
    );
  }
  if (c.status === "NEEDS_REAUTH") {
    return (
      <Badge variant="urgent" title={c.lastError ?? undefined}>
        à reconnecter
      </Badge>
    );
  }
  if (c.status === "ERROR") {
    return (
      <Badge variant="warning" title={c.lastError ?? undefined}>
        erreur
      </Badge>
    );
  }
  return <span className="text-xs text-muted-foreground">{c.lastSyncAt ? `relue ${ago(c.lastSyncAt)}` : "en attente"}</span>;
}

function Competitors({ competitors, owned, canAdd }: { competitors: ChannelCardDto[]; owned: ChannelCardDto[]; canAdd: boolean }) {
  const invalidate = useInvalidateYoutube();
  const [input, setInput] = useState("");
  const [target, setTarget] = useState(owned[0]?.id ?? "");
  const [busy, setBusy] = useState(false);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api<{ title: string }>("/api/youtube/competitors", { method: "POST", body: { input, competitorOfId: target || null } });
      toast.success(`« ${r.title} » ajoutée à la veille — ses vidéos arrivent en arrière-plan.`);
      setInput("");
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (c: ChannelCardDto) => {
    await api(`/api/youtube/channels/${c.id}`, { method: "DELETE" });
    toast.success(`« ${c.title} » retirée de la veille.`);
    invalidate();
  };

  return (
    <Section title="Veille concurrents" hint="Chiffres publics uniquement (YouTube arrondit les abonnés des autres chaînes). Une vidéo qui fait ×3 leur normale devient une idée pour vous.">
      <form onSubmit={add} className="mb-4 flex flex-wrap items-end gap-2">
        <div className="min-w-[min(100%,14rem)] flex-1 space-y-1">
          <Label htmlFor="yt-competitor">@pseudo ou adresse de la chaîne</Label>
          <Input id="yt-competitor" aria-describedby={!canAdd ? "yt-competitor-help" : undefined} value={input} onChange={(e) => setInput(e.target.value)} placeholder="@exemple" disabled={!canAdd || busy} />
        </div>
        {owned.length > 1 && (
          <div className="w-full space-y-1 sm:w-56">
            <Label htmlFor="yt-competitor-of">Comparée à</Label>
            <NativeSelect id="yt-competitor-of" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">Toutes mes chaînes</option>
              {owned.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.title}
                </option>
              ))}
            </NativeSelect>
          </div>
        )}
        <Button type="submit" variant="outline" loading={busy} disabled={!canAdd || input.trim().length < 2}>
          {!busy && <Plus aria-hidden />} {busy ? "Ajout…" : "Suivre"}
        </Button>
      </form>
      {!canAdd && (
        <p id="yt-competitor-help" className="mb-4 text-sm text-muted-foreground">
          Reliez d&apos;abord une de vos chaînes, ou demandez à la personne qui a installé le tableau de bord d&apos;ajouter une clé d&apos;accès YouTube : il faut un accès à YouTube pour lire les concurrents.
        </p>
      )}

      {competitors.length === 0 ? (
        <EmptyState
          bordered
          icon={<Users />}
          title="Aucune chaîne suivie"
          description="Ajoutez 5 à 15 chaînes de votre thème, de taille proche ou un peu plus grandes que la vôtre : ce sont elles qui vous apprennent le plus."
        />
      ) : (
        <Table mobileCards scrollLabel="Chaînes concurrentes">
          <TableHeader>
            <TableRow>
              <TableHead>Chaîne</TableHead>
              <TableHead numeric>Abonnés</TableHead>
              <TableHead numeric>30 j</TableHead>
              <TableHead numeric>Vidéos / 30 j</TableHead>
              <TableHead numeric>Vues médianes</TableHead>
              <TableHead>Dernière vidéo</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {competitors.map((c) => (
              <TableRow key={c.id} className="max-md:grid! max-md:grid-cols-2">
                <TableCell className="max-md:col-span-2">
                  <Link href={`/youtube/${c.id}`} className="flex min-w-0 items-center gap-2 rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:min-h-11">
                    <ChannelAvatar src={c.thumbnailUrl} title={c.title} size="sm" />
                    <span className="min-w-0">
                      <span className="block max-w-56 truncate font-medium">{c.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{c.handle}</span>
                    </span>
                  </Link>
                </TableCell>
                <TableCell numeric label="Abonnés">
                  {formatBig(c.subscriberCount)}
                </TableCell>
                <TableCell numeric label="30 j" className={trendColor(c.subs30)}>
                  {signed(c.subs30)}
                </TableCell>
                <TableCell numeric label="Vidéos / 30 j">
                  {c.uploads30}
                </TableCell>
                <TableCell numeric label="Vues médianes">
                  {c.medianViews === null ? "—" : formatBig(Math.round(c.medianViews))}
                </TableCell>
                <TableCell label="Dernière vidéo" className="text-xs text-muted-foreground max-md:col-span-2">
                  {c.lastVideo ? (
                    <span className="line-clamp-2 md:max-w-56">
                      {shortDate(c.lastVideo.publishedAt)} · {c.lastVideo.title}
                    </span>
                  ) : (
                    <ChannelStatus c={c} />
                  )}
                </TableCell>
                <TableCell numeric className="max-md:col-span-2 max-md:justify-end">
                  <ConfirmDialog
                    destructive
                    trigger={
                      <Button variant="ghost" size="sm" aria-label={`Retirer ${c.title} de la veille`} title="Retirer de la veille">
                        <Trash2 aria-hidden /> <span className="md:hidden">Retirer de la veille</span>
                      </Button>
                    }
                    title={`Retirer « ${c.title} » de la veille ?`}
                    description="Ses relevés seront effacés du tableau de bord (rien n'est modifié sur YouTube)."
                    confirmLabel="Retirer la chaîne"
                    errorMessage={failureMessage("Le retrait de la chaîne a échoué.")}
                    onConfirm={() => remove(c)}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Section>
  );
}
