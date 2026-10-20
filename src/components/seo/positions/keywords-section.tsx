"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, KeyRound, RefreshCw, Target } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { KpiCard, Tabs, tabPanelProps, useTabIds } from "@/components/seo/ui";
import { pointsUnit } from "@/components/seo/ui/format";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api-client";
import { ago } from "@/lib/format";
import { keywordsKey, useInvalidateSeo } from "@/lib/seo-hooks";
import { normalizeQuery, type KeywordsDto, type KeywordStatus } from "@/lib/serp";
import { CompetitorsTable } from "./competitors-table";
import { applyAdded, applyDecision, averageLabel, decisionMessage, keywordCount, percentLabel, summarize } from "./logic";
import { Notice } from "./notice";
import { ProposedList, RejectedList } from "./proposals";
import { TrackedTable, type Decide } from "./tracked-table";
import { VisibilityChart } from "./visibility-chart";

type TabKey = "tracked" | "proposed" | "rejected";

function Panel({ title, description, children, actions }: { title: string; description?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
      <SectionHeader as="h2" title={title} description={description} actions={actions} />
      {children}
    </section>
  );
}

/**
 * Onglet « Positions » : les mots-clés objectifs du site, leur 1re page Google relevée chaque semaine, la part de
 * visibilité du site face à ses concurrents. `initialData` vient du serveur (premier affichage sans appel réseau) ;
 * les actions passent par les routes `/api/analytics/<UUID Umami>/keywords…`.
 */
export function KeywordsSection({ umamiId, initialData, archived }: { umamiId: string; initialData: KeywordsDto | null; archived: boolean }) {
  const qc = useQueryClient();
  const invalidate = useInvalidateSeo();
  const { data, error, isPending, isFetching, refetch } = useQuery({
    queryKey: keywordsKey(umamiId),
    queryFn: () => api<KeywordsDto>(`/api/analytics/${umamiId}/keywords`),
    initialData: initialData ?? undefined,
    // Lues par le serveur à l'instant : fraîches pendant `staleTime`, sans nouvel appel (donc sans Umami) au premier affichage.
    initialDataUpdatedAt: initialData ? Date.now : undefined,
    staleTime: 60_000,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const decide: Decide = async (kw, status: KeywordStatus) => {
    setBusy(kw.id);
    try {
      await api(`/api/analytics/${umamiId}/keywords/${kw.id}`, { method: "PATCH", body: { status } });
      // Écran juste tout de suite, même si le rafraîchissement qui suit échoue (Umami injoignable, par exemple).
      qc.setQueryData<KeywordsDto>(keywordsKey(umamiId), (d) => (d ? applyDecision(d, kw.id, status) : d));
      invalidate(umamiId);
      toast.success(decisionMessage(status, kw.query));
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const add = async (query: string): Promise<boolean> => {
    setAdding(true);
    try {
      const created = await api<{ id: string }>(`/api/analytics/${umamiId}/keywords`, { method: "POST", body: { query } });
      if (created?.id) qc.setQueryData<KeywordsDto>(keywordsKey(umamiId), (d) => (d ? applyAdded(d, created.id, normalizeQuery(query)) : d));
      invalidate(umamiId);
      toast.success(data?.configured ? "Objectif ajouté et relevé dans Google" : "Objectif ajouté");
      return true;
    } catch (err) {
      toast.error((err as Error).message);
      return false;
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="space-y-6">
      {isPending ? (
        <Loading />
      ) : !data ? (
        <Notice icon={Target} title="Les positions ne sont pas disponibles pour l'instant">
          <p>{error?.message ?? "Réessayez dans un instant."}</p>
          <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw data-icon="inline-start" className={isFetching ? "animate-spin" : undefined} /> Réessayer
          </Button>
        </Notice>
      ) : (
        <>
          {error && (
            <p role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span>Le rafraîchissement a échoué ({error.message}) : les chiffres affichés peuvent dater.</span>
              <Button size="xs" variant="outline" onClick={() => void refetch()} disabled={isFetching}>
                Réessayer
              </Button>
            </p>
          )}
          <Body umamiId={umamiId} data={data} busy={busy} decide={decide} add={add} adding={adding} readOnly={archived} />
        </>
      )}
    </div>
  );
}

function Loading() {
  return (
    <div className="space-y-4" aria-busy="true" role="status" aria-label="Chargement des positions">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
      <Skeleton className="h-64" />
      <Skeleton className="h-56" />
    </div>
  );
}

function Body({
  umamiId,
  data,
  busy,
  decide,
  add,
  adding,
  readOnly,
}: {
  umamiId: string;
  data: KeywordsDto;
  busy: string | null;
  decide: Decide;
  add: (query: string) => Promise<boolean>;
  adding: boolean;
  readOnly: boolean;
}) {
  const s = summarize(data);
  const base = useTabIds();
  const [tab, setTab] = useState<TabKey>("tracked");
  const self = data.seriesDomains[0] ?? data.domain;

  return (
    <>
      {readOnly && (
        <p className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
          <Archive className="size-4 shrink-0" aria-hidden /> Ce site est archivé : les positions sont en lecture seule (aucun ajout, aucune décision).
        </p>
      )}

      {!data.configured && (
        <Notice icon={KeyRound} title="Le relevé de Google n'est pas encore branché">
          <p>
            Pour relever les positions, créez un compte sur serper.dev (2 500 recherches offertes, puis environ 1 $ les 1 000 ; 10 mots-clés par semaine représentent environ 40 recherches par mois), puis renseignez sa clé d&apos;API dans la variable{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">SERPER_API_KEY</code> du serveur du tableau de bord. Ne la collez jamais dans une page ni dans un message.
          </p>
          <p>En attendant, vous pouvez déjà choisir vos objectifs ci-dessous.</p>
        </Notice>
      )}

      <section aria-label="Indicateurs clés" className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        <KpiCard
          label="Part de visibilité"
          value={s.visibility === null ? "—" : percentLabel(s.visibility)}
          change={s.visibility === null ? undefined : s.visibilityChange}
          deltaMode="absolute"
          deltaAbsolute={s.visibility === null ? undefined : s.visibilityChange}
          deltaUnit={pointsUnit(s.visibilityChange)}
          comparisonLabel="depuis le relevé précédent"
          hint="100 % = 1er sur tous les mots-clés"
          sparkline={s.visibilityTrail.length > 1 ? s.visibilityTrail : undefined}
          className="col-span-2 lg:col-span-1"
        />
        <KpiCard label="Mots-clés suivis" value={`${s.tracked} / ${s.max}`} hint={s.checked < s.tracked ? `${s.tracked - s.checked} pas encore relevé${s.tracked - s.checked > 1 ? "s" : ""}` : `${s.max} objectifs au plus`} />
        <KpiCard label="Top 3" value={s.checked ? String(s.top3) : "—"} hint="là où se font les clics" />
        <KpiCard label="Top 10 (1re page)" value={s.checked ? `${s.onFirstPage} / ${s.tracked}` : "—"} hint={s.checked ? undefined : "pas encore relevé"} />
        <KpiCard label="Position moyenne" value={averageLabel(s.avgPosition)} hint="Plus petit = mieux classé" />
        <KpiCard
          label="Concurrent le plus visible"
          value={s.leader ? percentLabel(s.leader.visibility) : "—"}
          hint={s.leader?.domain ?? "pas encore relevé"}
          className="min-w-0 [&_p]:break-all"
        />
      </section>

      <Panel
        title="Part de visibilité, semaine par semaine"
        description="Le site et ses principaux concurrents sur les mots-clés objectifs. 100 % = 1er sur tous ; être 1er rapporte bien plus de clics qu'être 8e, et le calcul en tient compte."
      >
        {data.series.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
            Aucun relevé pour l&apos;instant : la courbe apparaîtra après le premier relevé{data.configured ? " (dans le quart d'heure qui suit l'ajout d'un objectif)" : ", dès que le relevé de Google sera branché"}.
          </p>
        ) : (
          <>
            {data.series.length < 2 && <p className="text-xs text-muted-foreground">Un seul relevé pour l&apos;instant : la courbe se dessinera à partir du relevé de la semaine prochaine.</p>}
            <VisibilityChart series={data.series} domains={data.seriesDomains} self={self} />
          </>
        )}
      </Panel>

      {data.competitors.length > 0 && (
        <Panel title="Qui occupe la 1re page" description={`Les domaines présents sur les 1res pages des ${keywordCount(s.checked)} relevé${s.checked > 1 ? "s" : ""}, du plus visible au moins visible.`}>
          <CompetitorsTable competitors={data.competitors} total={s.checked} />
        </Panel>
      )}

      <Panel
        title="Mots-clés objectifs"
        description={`Les ${data.maxTracked} recherches sur lesquelles le site veut être en tête. Leur 1re page Google (${data.countryLabel}) est relevée chaque semaine : où est le site, qui est devant, qui monte.`}
        actions={<span className="text-xs text-muted-foreground tabular-nums">{data.tracked.length} / {data.maxTracked} objectifs</span>}
      >
        <Tabs
          base={base}
          label="Mots-clés par statut"
          value={tab}
          onChange={setTab}
          items={[
            { value: "tracked", label: "Suivis", badge: String(data.tracked.length) },
            { value: "proposed", label: "Proposés par Claude", badge: String(data.proposed.length) },
            { value: "rejected", label: "Écartés", badge: String(data.rejected.length) },
          ]}
        />
        <div {...tabPanelProps(base, tab)} className="outline-none">
          {tab === "tracked" && <TrackedTable siteKey={umamiId} data={data} busy={busy} decide={decide} readOnly={readOnly} adding={adding} onAdd={add} />}
          {tab === "proposed" && <ProposedList data={data} busy={busy} decide={decide} readOnly={readOnly} />}
          {tab === "rejected" && <RejectedList data={data} busy={busy} decide={decide} readOnly={readOnly} />}
        </div>
      </Panel>

      <p className="text-xs text-muted-foreground">
        Résultats naturels de Google ({data.countryLabel}, en français), sans les annonces ni les cartes · relevé tous les {data.checkEveryDays} jours
        {data.lastCheckAt ? `, dernier ${ago(data.lastCheckAt)}` : ""}. Les positions de l&apos;onglet « Search Console » sont des moyennes de Google : elles peuvent différer d&apos;un relevé ponctuel.
      </p>
    </>
  );
}
