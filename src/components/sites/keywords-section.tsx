"use client";

import { Check, ChevronRight, Loader2, Plus, RotateCcw, Target, X } from "lucide-react";
import { Fragment, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { EmptyPanel } from "@/components/dashboard/panel";
import { StatTile } from "@/components/sites/parts";
import { VisibilityChart } from "@/components/sites/visibility-chart";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { pagePath } from "@/lib/search";
import { useInvalidateSeo, useKeywords } from "@/lib/seo-hooks";
import { checkTrend, isOwnDomain, type CompetitorStat, type KeywordStatus, type KeywordsDto, type KeywordTargetDto } from "@/lib/serp";
import { cn } from "@/lib/utils";

const pct = (v: number) => `${v.toFixed(1).replace(".", ",")} %`;
const rank = (p: number | null | undefined) => (p ? `${p}${p === 1 ? "er" : "e"}` : "—");

/**
 * Les 10 mots-clés sur lesquels le site veut être en tête : leur 1re page Google (Côte d'Ivoire) est relevée chaque
 * semaine — où est le site, qui est devant, qui monte. Claude en propose lors d'une analyse ; on les valide ici.
 */
export function KeywordsSection({ id }: { id: string }) {
  const { data, error, isPending } = useKeywords(id);
  const invalidate = useInvalidateSeo();
  const [busy, setBusy] = useState<string | null>(null);

  const decide = async (kw: { id: string; query: string }, status: KeywordStatus) => {
    setBusy(kw.id);
    try {
      await api(`/api/analytics/${id}/keywords/${kw.id}`, { method: "PATCH", body: { status } });
      invalidate(id);
      toast.success(status === "TRACKED" ? `« ${kw.query} » est maintenant un objectif` : status === "REJECTED" ? `« ${kw.query} » est écarté` : `« ${kw.query} » est de nouveau proposé`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="keywords-title" className="space-y-4">
      <header>
        <h2 id="keywords-title" className="flex items-center gap-2 text-base font-semibold tracking-tight">
          <Target className="size-4 text-muted-foreground" aria-hidden /> Mots-clés objectifs et concurrents
        </h2>
        <p className="text-sm text-muted-foreground">
          Les {data?.maxTracked ?? 10} recherches sur lesquelles le site veut être en tête. Leur 1re page Google ({data?.countryLabel ?? "Côte d'Ivoire"}) est relevée chaque semaine : où est le site, qui est devant, qui monte.
        </p>
      </header>

      {isPending ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
          <Skeleton className="h-56" />
        </div>
      ) : error ? (
        <p role="alert" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {error.message}
        </p>
      ) : (
        <Body id={id} data={data} busy={busy} decide={decide} />
      )}
    </section>
  );
}

type Decide = (kw: { id: string; query: string }, status: KeywordStatus) => void;

function Body({ id, data, busy, decide }: { id: string; data: KeywordsDto; busy: string | null; decide: Decide }) {
  const { tracked, competitors } = data;
  const mine = competitors.find((c) => c.self);
  const leader = competitors.find((c) => !c.self);
  const checked = tracked.filter((t) => t.latest);
  const onFirstPage = checked.filter((t) => t.latest?.ownPosition).length;
  const top3 = checked.filter((t) => (t.latest?.ownPosition ?? 99) <= 3).length;

  return (
    <div className="space-y-4">
      {!data.configured && (
        <div className="rounded-xl border border-border bg-card">
          <EmptyPanel title="Le relevé de Google n'est pas encore branché." code={"# .env du dashboard (serveur)\nSERPER_API_KEY=<clé d'API de serper.dev>"}>
            Crée un compte sur serper.dev (2 500 recherches offertes, puis environ 1 $ les 1 000 ; 10 mots-clés par semaine ≈ 40 recherches par mois) et colle sa clé dans le .env du serveur. En attendant, tu peux déjà choisir tes objectifs ci-dessous.
          </EmptyPanel>
        </div>
      )}

      {tracked.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Objectifs en 1re page" value={checked.length ? `${onFirstPage} / ${tracked.length}` : "—"} hint={checked.length ? `${data.maxTracked} visés au total` : "pas encore relevé"} />
          <StatTile label="Dans le top 3" value={checked.length ? String(top3) : "—"} hint="là où se font les clics" />
          <StatTile label="Part de visibilité du site" value={mine && checked.length ? pct(mine.visibility) : "—"}>
            {mine ? <Change value={mine.change} /> : <span className="text-xs text-muted-foreground">100 % = 1er partout</span>}
          </StatTile>
          <StatTile label="Concurrent le plus visible" value={leader ? pct(leader.visibility) : "—"} hint={leader?.domain ?? "pas encore relevé"} className="min-w-0 [&_span]:break-all" />
        </div>
      )}

      <TrackedTable id={id} data={data} busy={busy} decide={decide} />

      {competitors.length > 0 && <CompetitorsTable competitors={competitors} total={checked.length} />}

      {data.series.length > 0 && (
        <div className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div>
            <h3 className="text-sm font-semibold">Part de visibilité, semaine par semaine</h3>
            <p className="text-xs text-muted-foreground">Le site et ses principaux concurrents sur les mots-clés objectifs. 100 % = 1er sur tous ; être 1er rapporte bien plus de clics qu&apos;être 8e, et le calcul en tient compte.</p>
          </div>
          {data.series.length < 2 && <p className="text-xs text-muted-foreground">Un seul relevé pour l&apos;instant : la courbe se dessinera à partir du relevé de la semaine prochaine.</p>}
          <VisibilityChart series={data.series} domains={data.seriesDomains} self={data.seriesDomains[0] ?? ""} />
        </div>
      )}

      <Proposals data={data} busy={busy} decide={decide} />

      <p className="text-xs text-muted-foreground">
        Résultats naturels de Google ({data.countryLabel}, en français), sans les annonces ni les cartes · relevé tous les {data.checkEveryDays} jours
        {data.lastCheckAt ? `, dernier ${ago(data.lastCheckAt)}` : ""}. Les positions de la section « Recherche Google » sont des moyennes de Search Console : elles peuvent différer d&apos;un relevé ponctuel.
      </p>
    </div>
  );
}

/** « +4,2 pts » en vert, « −1,5 pt » en orange ; rien sans relevé précédent. */
function Change({ value, quiet }: { value: number | null; quiet?: boolean }) {
  if (value === null) return quiet ? null : <span className="text-xs text-muted-foreground">1er relevé</span>;
  if (Math.abs(value) < 0.1) return <span className="text-xs text-muted-foreground">stable</span>;
  const up = value > 0;
  return (
    <span className={cn("text-xs font-medium tabular-nums", up ? "text-ok" : "text-high")}>
      <span aria-hidden>{up ? "▲" : "▼"}</span> {up ? "+" : "−"}
      {Math.abs(value).toFixed(1).replace(".", ",")} pt{Math.abs(value) >= 2 ? "s" : ""}
      <span className="sr-only"> depuis le relevé précédent</span>
    </span>
  );
}

/** Évolution de la place du site entre deux relevés. */
function Trend({ k }: { k: KeywordTargetDto }) {
  const trend = checkTrend(k.latest?.ownPosition, k.previous?.ownPosition);
  if (!k.latest || !k.previous || trend === null) return null;
  const label = { up: `▲ ${(k.previous.ownPosition ?? 0) - (k.latest.ownPosition ?? 0)}`, down: `▼ ${(k.latest.ownPosition ?? 0) - (k.previous.ownPosition ?? 0)}`, same: "=", entered: "entré", left: "sorti" }[trend];
  const sr = { up: "places gagnées", down: "places perdues", same: "même place", entered: "entré en 1re page", left: "sorti de la 1re page" }[trend];
  return (
    <span className={cn("text-xs font-medium tabular-nums", trend === "up" || trend === "entered" ? "text-ok" : trend === "same" ? "text-muted-foreground" : "text-high")}>
      <span aria-hidden>{label}</span>
      <span className="sr-only">{sr}</span>
    </span>
  );
}

function TrackedTable({ id, data, busy, decide }: { id: string; data: KeywordsDto; busy: string | null; decide: Decide }) {
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const invalidate = useInvalidateSeo();
  const full = data.tracked.length >= data.maxTracked;

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setAdding(true);
    try {
      await api(`/api/analytics/${id}/keywords`, { method: "POST", body: { query } });
      invalidate(id);
      setQuery("");
      toast.success(data.configured ? "Objectif ajouté et relevé dans Google" : "Objectif ajouté");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h3 className="text-sm font-semibold">Positions dans Google</h3>
        <span className="text-xs text-muted-foreground tabular-nums">
          {data.tracked.length} / {data.maxTracked} objectifs
        </span>
      </div>

      {data.tracked.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">Aucun objectif pour l&apos;instant. Lance une analyse SEO : Claude proposera les mots-clés les plus utiles pour l&apos;activité (y compris ceux où le site n&apos;apparaît pas encore). Tu peux aussi en ajouter un ci-dessous.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2 text-left font-medium">
                  Mot-clé
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Ce site
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  <span className="sr-only">Évolution depuis le relevé précédent</span>
                  <span aria-hidden>Évol.</span>
                </th>
                <th scope="col" className="hidden px-3 py-2 text-left font-medium sm:table-cell">
                  1er aujourd&apos;hui
                </th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {data.tracked.map((k) => {
                const isOpen = open === k.id;
                const first = k.latest?.results[0];
                return (
                  <Fragment key={k.id}>
                    <tr className={cn(isOpen && "bg-accent/30")}>
                      <td className="min-w-40 px-4 py-2">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => setOpen(isOpen ? null : k.id)}
                          className="flex w-full items-start gap-1.5 rounded text-left hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          title={`Voir la 1re page Google de « ${k.query} »`}
                        >
                          <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-90")} aria-hidden />
                          <span className="break-words">{k.query}</span>
                        </button>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{!k.latest ? <span className="text-xs text-muted-foreground">à relever</span> : k.latest.ownPosition ? <span className="font-medium">{rank(k.latest.ownPosition)}</span> : <span className="text-xs text-muted-foreground">après la 1re page</span>}</td>
                      <td className="px-3 py-2 text-right">
                        <Trend k={k} />
                      </td>
                      <td className="hidden max-w-56 truncate px-3 py-2 text-muted-foreground sm:table-cell" title={first?.url}>
                        {first ? (isOwnDomain(first.domain, data.domain) ? <span className="font-medium text-ok">ce site</span> : first.domain) : "—"}
                      </td>
                      <td className="px-3 py-2 text-right">
                        <Button size="icon-sm" variant="ghost" disabled={busy === k.id} onClick={() => decide(k, "REJECTED")} title={`Retirer « ${k.query} » des objectifs`} aria-label={`Retirer « ${k.query} » des objectifs`}>
                          {busy === k.id ? <Loader2 className="animate-spin" /> : <X />}
                        </Button>
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-accent/30">
                        <td colSpan={5} className="px-4 pb-4">
                          <SerpDetail k={k} domain={data.domain} />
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

      <form onSubmit={add} className="flex flex-wrap items-center gap-2 border-t border-border px-4 py-3">
        <label htmlFor={`kw-add-${id}`} className="sr-only">
          Ajouter un mot-clé objectif
        </label>
        <Input id={`kw-add-${id}`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={full ? `${data.maxTracked} objectifs : retires-en un pour en ajouter` : "Ajouter un mot-clé, ex. logiciel gestion clinique"} maxLength={120} disabled={full || adding} className="min-w-0 flex-1 basis-56" />
        <Button type="submit" variant="outline" disabled={full || adding || query.trim().length < 2}>
          {adding ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Plus data-icon="inline-start" />} Suivre
        </Button>
      </form>
    </div>
  );
}

/** La 1re page Google relevée pour un mot-clé (le site surligné) et l'historique de sa place. */
function SerpDetail({ k, domain }: { k: KeywordTargetDto; domain: string }) {
  if (!k.latest) return <p className="py-2 text-sm text-muted-foreground">Pas encore relevé : ce sera fait au prochain passage (dans le quart d&apos;heure si le relevé est branché).</p>;
  const history = k.history.map((h) => (h.ownPosition ? rank(h.ownPosition) : "absent"));
  return (
    <div className="space-y-2 pt-2">
      <p className="text-xs text-muted-foreground">
        1re page Google relevée {ago(k.latest.checkedAt)}
        {k.history.length > 1 && <> · place du site, relevé après relevé : {history.join(" → ")}</>}
        {k.reason && <> · {k.reason}</>}
      </p>
      <ol className="space-y-1">
        {k.latest.results.map((r) => {
          const own = isOwnDomain(r.domain, domain);
          return (
            <li key={`${r.position}-${r.url}`} className={cn("flex items-baseline gap-2 rounded-md px-2 py-1 text-xs", own ? "bg-ok/10 ring-1 ring-ok/30" : "")}>
              <span className="w-5 shrink-0 text-right font-medium tabular-nums text-muted-foreground">{r.position}</span>
              <span className={cn("shrink-0 font-medium", own ? "text-ok" : "text-foreground")}>{own ? `${r.domain} (ce site)` : r.domain}</span>
              <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="min-w-0 truncate text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                {r.title || pagePath(r.url)}
              </a>
            </li>
          );
        })}
      </ol>
      {k.latest.results.length === 0 && <p className="text-xs text-muted-foreground">Google n&apos;a rendu aucun résultat naturel pour cette recherche.</p>}
    </div>
  );
}

function CompetitorsTable({ competitors, total }: { competitors: CompetitorStat[]; total: number }) {
  const max = Math.max(1, ...competitors.map((c) => c.visibility));
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="border-b border-border px-4 py-3">
        <h3 className="text-sm font-semibold">Qui occupe la 1re page</h3>
        <p className="text-xs text-muted-foreground">Les domaines présents sur les 1res pages des {total} objectif{total > 1 ? "s" : ""} relevé{total > 1 ? "s" : ""}, du plus visible au moins visible.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2 text-left font-medium">
                Domaine
              </th>
              <th scope="col" className="px-3 py-2 text-left font-medium">
                Part de visibilité
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <span className="sr-only">Mots-clés en 1re page</span>
                <span aria-hidden>1re page</span>
              </th>
              <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">
                Top 3
              </th>
              <th scope="col" className="hidden px-3 py-2 text-right font-medium md:table-cell">
                Pos. moy.
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <span className="sr-only">Évolution de la visibilité</span>
                <span aria-hidden>Évol.</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {competitors.map((c) => (
              <tr key={c.domain} className={cn(c.self && "bg-primary/5")}>
                <td className="max-w-48 px-4 py-2">
                  {c.bestUrl && !c.self ? (
                    <a href={c.bestUrl} target="_blank" rel="noopener noreferrer nofollow" className="block truncate underline-offset-2 hover:underline" title={`Meilleure page : ${c.bestUrl}`}>
                      {c.domain}
                    </a>
                  ) : (
                    <span className={cn("block truncate", c.self && "font-medium")}>{c.self ? `${c.domain} (ce site)` : c.domain}</span>
                  )}
                </td>
                <td className="min-w-36 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <div className={cn("h-full rounded-full", c.self ? "bg-primary" : "bg-muted-foreground/60")} style={{ width: `${(c.visibility / max) * 100}%` }} />
                    </div>
                    <span className="w-14 text-right text-xs tabular-nums">{pct(c.visibility)}</span>
                  </div>
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {c.keywords}
                  <span className="text-muted-foreground"> / {total}</span>
                </td>
                <td className="hidden px-3 py-2 text-right tabular-nums sm:table-cell">{c.top3}</td>
                <td className="hidden px-3 py-2 text-right tabular-nums text-muted-foreground md:table-cell">{c.avgPosition?.toFixed(1).replace(".", ",") ?? "—"}</td>
                <td className="px-3 py-2 text-right">
                  <Change value={c.change} quiet />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Proposals({ data, busy, decide }: { data: KeywordsDto; busy: string | null; decide: Decide }) {
  const [showRejected, setShowRejected] = useState(false);
  const full = data.tracked.length >= data.maxTracked;
  if (!data.proposed.length && !data.rejected.length) return null;

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      {data.proposed.length > 0 && (
        <>
          <div>
            <h3 className="text-sm font-semibold">Proposés par Claude</h3>
            <p className="text-xs text-muted-foreground">Choisis ceux qui deviennent des objectifs : ils seront relevés chaque semaine{full ? ` (retire d'abord un objectif : ${data.maxTracked} au plus)` : ""}.</p>
          </div>
          <ul className="space-y-2">
            {data.proposed.map((k) => (
              <li key={k.id} className="flex flex-wrap items-start gap-3 rounded-lg border border-border bg-background/60 p-3">
                <div className="min-w-0 flex-1 basis-60 space-y-1">
                  <p className="text-sm font-medium break-words">{k.query}</p>
                  {k.reason && <p className="text-xs leading-relaxed text-muted-foreground">{k.reason}</p>}
                  <p className="text-xs text-muted-foreground">{k.page ? <>Page : <span className="font-mono">{pagePath(k.page)}</span></> : "Page à créer"}</p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" disabled={full || busy === k.id} onClick={() => decide(k, "TRACKED")}>
                    {busy === k.id ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Check data-icon="inline-start" />} Suivre
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy === k.id} onClick={() => decide(k, "REJECTED")}>
                    Écarter
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {data.rejected.length > 0 && (
        <div className={cn(data.proposed.length > 0 && "border-t border-border/60 pt-3")}>
          <button type="button" onClick={() => setShowRejected((v) => !v)} aria-expanded={showRejected} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
            {showRejected ? "Masquer" : "Voir"} les {data.rejected.length} mot{data.rejected.length > 1 ? "s" : ""}-clé{data.rejected.length > 1 ? "s" : ""} écarté{data.rejected.length > 1 ? "s" : ""} (Claude ne les repropose plus)
          </button>
          {showRejected && (
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {data.rejected.map((k) => (
                <li key={k.id} className="inline-flex items-center gap-1 rounded-md bg-muted py-0.5 pr-0.5 pl-2 text-xs">
                  {k.query}
                  <Button size="icon-xs" variant="ghost" disabled={busy === k.id} onClick={() => decide(k, "PROPOSED")} title={`Remettre « ${k.query} » dans les propositions`} aria-label={`Remettre « ${k.query} » dans les propositions`}>
                    <RotateCcw />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
