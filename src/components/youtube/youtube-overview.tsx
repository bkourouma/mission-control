"use client";

import { Lightbulb, MonitorPlay, Plus, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { EmptyPanel } from "@/components/dashboard/panel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { ChannelAvatar, Notice, Section } from "@/components/youtube/parts";
import { IdeaRow } from "@/components/youtube/ideas-view";
import { api } from "@/lib/api-client";
import { ago, shortDate } from "@/lib/format";
import { formatBig } from "@/lib/youtube/core";
import type { ChannelCardDto } from "@/lib/youtube/dto";
import { useInvalidateYoutube, useYoutubeOverview } from "@/lib/youtube-hooks";
import { cn } from "@/lib/utils";

const signed = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : n < 0 ? "−" : ""}${formatBig(Math.abs(n))}`);

export function YoutubeOverview({ connected, error }: { connected?: string; error?: string }) {
  const { data, isPending, error: loadError } = useYoutubeOverview();

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <MonitorPlay className="size-5 text-high" aria-hidden /> YouTube
          </h1>
          <p className="text-sm text-muted-foreground">Tes chaînes, ta veille concurrents et les idées de vidéos qui en sortent.</p>
        </div>
        {data?.oauthReady && (
          <Button render={<a href="/api/oauth/youtube/start" />} nativeButton={false}>
            <Plus aria-hidden /> Relier une chaîne
          </Button>
        )}
      </header>

      {connected && <Notice tone="ok">Chaîne « {connected} » reliée. Les premiers chiffres arrivent dans une minute (l&apos;historique complet peut prendre quelques minutes).</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {isPending ? (
        <div className="grid gap-3 md:grid-cols-2" role="status" aria-label="Chargement des chaînes">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      ) : loadError ? (
        <Notice tone="error">{loadError.message}</Notice>
      ) : (
        data && (
          <>
            {!data.oauthReady && (
              <section className="rounded-xl border border-border bg-card">
                <EmptyPanel title="La connexion Google n'est pas encore configurée." code={`# .env du dashboard (le même client OAuth que Gmail convient)\nGOOGLE_CLIENT_ID=…\nGOOGLE_CLIENT_SECRET=…\n# Facultatif : lire les concurrents sans passer par ta chaîne\nYOUTUBE_API_KEY=…`}>
                  Il faut un client OAuth Google, l&apos;adresse de retour <code className="font-mono">/api/oauth/youtube/callback</code> et trois API activées (YouTube Data, YouTube Analytics, YouTube Reporting). Pas à pas : <code className="font-mono">docs/YOUTUBE.md</code>.
                </EmptyPanel>
              </section>
            )}

            <OwnedChannels channels={data.owned} oauthReady={data.oauthReady} />
            <Competitors competitors={data.competitors} owned={data.owned} canAdd={data.owned.some((c) => !c.isDemo) || data.apiKey} />

            <Section
              title="Idées de vidéos à creuser"
              hint="Ce qui marche chez tes concurrents, les recherches qui t'amènent déjà des vues, les questions de tes commentaires."
              action={
                <Link href="/youtube/ideas" className="rounded-sm text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline pointer-coarse:py-2.5 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  Toutes les idées
                </Link>
              }
            >
              {data.ideas.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Lightbulb className="size-4" aria-hidden /> Les idées apparaîtront après la première synchronisation (et dès qu&apos;un concurrent publie une vidéo qui marche très fort).
                </p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {data.ideas.map((i) => (
                    <IdeaRow key={i.id} idea={i} compact />
                  ))}
                </ul>
              )}
            </Section>
          </>
        )
      )}
    </div>
  );
}

function OwnedChannels({ channels, oauthReady }: { channels: ChannelCardDto[]; oauthReady: boolean }) {
  if (!channels.length) {
    return (
      <section className="rounded-xl border border-dashed border-border bg-card p-6">
        <h2 className="font-semibold">Relie ta première chaîne</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Une fois reliée (lecture seule, tu choisis la chaîne sur l&apos;écran Google), tu verras ici tes abonnés gagnés et perdus, tes heures de visionnage, le taux de clic de tes miniatures, la rétention de chaque vidéo, d&apos;où viennent tes vues, ta progression vers la monétisation, et
          tu recevras une alerte WhatsApp quand une vidéo décolle ou cale.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {oauthReady && (
            <Button render={<a href="/api/oauth/youtube/start" />} nativeButton={false}>
              <MonitorPlay aria-hidden /> Relier une chaîne YouTube
            </Button>
          )}
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Pour voir la page avec de fausses données : <code className="font-mono">npm run db:seed-youtube</code>
        </p>
      </section>
    );
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {channels.map((c) => (
        <Link key={c.id} href={`/youtube/${c.id}`} className="group rounded-xl border border-border bg-card p-4 transition-colors hover:border-ring/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <div className="flex items-center gap-3">
            <ChannelAvatar src={c.thumbnailUrl} title={c.title} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold group-hover:underline">{c.title}</p>
              <p className="truncate text-xs text-muted-foreground">
                {c.handle ?? c.channelId}
                {c.isDemo && " · démonstration"}
              </p>
            </div>
            <ChannelStatus c={c} />
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3">
            <div>
              <dt className="text-xs text-muted-foreground">Abonnés</dt>
              <dd className="text-2xl font-semibold tabular-nums tracking-tight">{formatBig(c.subscriberCount)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">30 derniers jours</dt>
              <dd className={cn("text-lg font-semibold tabular-nums", (c.subs30 ?? 0) > 0 ? "text-ok" : (c.subs30 ?? 0) < 0 ? "text-high" : "")}>{signed(c.subs30)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Vidéos (30 j)</dt>
              <dd className="text-lg font-semibold tabular-nums">{c.uploads30}</dd>
            </div>
          </dl>
          {c.lastVideo && (
            <p className="mt-3 truncate text-xs text-muted-foreground">
              Dernière vidéo {ago(c.lastVideo.publishedAt)} : {c.lastVideo.title}
            </p>
          )}
        </Link>
      ))}
    </div>
  );
}

export function ChannelStatus({ c }: { c: Pick<ChannelCardDto, "status" | "lastError" | "lastSyncAt" | "isDemo" | "kind"> }) {
  if (c.isDemo) return <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground" title="Données fictives de démonstration">démo</span>;
  if (c.status === "NEEDS_REAUTH") {
    return (
      <span className="rounded-md bg-high/15 px-1.5 py-0.5 text-xs font-medium text-high" title={c.lastError ?? undefined}>
        à reconnecter
      </span>
    );
  }
  if (c.status === "ERROR") {
    return (
      <span className="rounded-md bg-high/10 px-1.5 py-0.5 text-xs text-high" title={c.lastError ?? undefined}>
        erreur
      </span>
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
    if (!window.confirm(`Retirer « ${c.title} » de la veille ? Ses relevés seront effacés du dashboard (rien n'est modifié sur YouTube).`)) return;
    try {
      await api(`/api/youtube/channels/${c.id}`, { method: "DELETE" });
      toast.success(`« ${c.title} » retirée de la veille.`);
      invalidate();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  return (
    <Section title="Veille concurrents" hint="Chiffres publics uniquement (YouTube arrondit les abonnés des autres chaînes). Une vidéo qui fait ×3 leur normale devient une idée pour toi.">
      <form onSubmit={add} className="mb-4 flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1 space-y-1">
          <Label htmlFor="yt-competitor" className="text-xs font-normal text-muted-foreground">
            @pseudo ou adresse de la chaîne
          </Label>
          <Input id="yt-competitor" aria-describedby={!canAdd ? "yt-competitor-help" : undefined} value={input} onChange={(e) => setInput(e.target.value)} placeholder="@exemple ou https://www.youtube.com/@exemple" disabled={!canAdd || busy} />
        </div>
        {owned.length > 1 && (
          <div className="w-56 space-y-1">
            <Label htmlFor="yt-competitor-of" className="text-xs font-normal text-muted-foreground">
              Comparée à
            </Label>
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
        <Button type="submit" disabled={!canAdd || busy || input.trim().length < 2}>
          {busy ? <RefreshCw className="animate-spin" aria-hidden /> : <Plus aria-hidden />} {busy ? "Ajout…" : "Suivre"}
        </Button>
      </form>
      {!canAdd && <p id="yt-competitor-help" className="mb-3 text-xs text-muted-foreground">Relie d&apos;abord une de tes chaînes (ou ajoute YOUTUBE_API_KEY) : il faut un accès à l&apos;API YouTube pour lire les concurrents.</p>}

      {competitors.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aucune chaîne suivie. Ajoute 5 à 15 chaînes de ton thème, de taille proche ou un peu plus grandes que la tienne : ce sont elles qui t&apos;apprennent le plus.</p>
      ) : (
        <div className="relative -mx-4 overflow-x-auto" role="region" aria-label="Chaînes concurrentes (défilement horizontal)" tabIndex={0}>
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="px-4 py-2 font-normal">Chaîne</th>
                <th scope="col" className="px-2 py-2 text-right font-normal">Abonnés</th>
                <th scope="col" className="px-2 py-2 text-right font-normal">30 j</th>
                <th scope="col" className="px-2 py-2 text-right font-normal">Vidéos / 30 j</th>
                <th scope="col" className="px-2 py-2 text-right font-normal">Vues médianes</th>
                <th scope="col" className="px-2 py-2 font-normal">Dernière vidéo</th>
                <th scope="col" className="px-4 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {competitors.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-2">
                    <Link href={`/youtube/${c.id}`} className="flex items-center gap-2 rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                      <ChannelAvatar src={c.thumbnailUrl} title={c.title} size="sm" />
                      <span className="min-w-0">
                        <span className="block max-w-56 truncate font-medium">{c.title}</span>
                        <span className="block text-xs text-muted-foreground">{c.handle}</span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatBig(c.subscriberCount)}</td>
                  <td className={cn("px-2 py-2 text-right tabular-nums", (c.subs30 ?? 0) > 0 && "text-ok")}>{signed(c.subs30)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{c.uploads30}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{c.medianViews === null ? "—" : formatBig(Math.round(c.medianViews))}</td>
                  <td className="max-w-56 truncate px-2 py-2 text-xs text-muted-foreground">{c.lastVideo ? `${shortDate(c.lastVideo.publishedAt)} · ${c.lastVideo.title}` : <ChannelStatus c={c} />}</td>
                  <td className="px-4 py-2 text-right">
                    <Button variant="ghost" size="icon-sm" className="pointer-coarse:size-10" onClick={() => remove(c)} aria-label={`Retirer ${c.title} de la veille`}>
                      <Trash2 aria-hidden />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
